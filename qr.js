(() => {
  'use strict';

  // Alignment pattern positions for QR versions 1..20
  const ALIGNMENT_POSITIONS = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
  ];

  // EC Level L block parameters for versions 1..20:
  // [totalDataBytes, ecBytesPerBlock, g1Blocks, g1DataBytes, g2Blocks, g2DataBytes]
  const EC_LEVEL_L = [
    null,
    [19, 7, 1, 19, 0, 0],
    [34, 10, 1, 34, 0, 0],
    [55, 15, 1, 55, 0, 0],
    [80, 20, 1, 80, 0, 0],
    [108, 26, 1, 108, 0, 0],
    [136, 18, 2, 68, 0, 0],
    [156, 20, 2, 78, 0, 0],
    [194, 24, 2, 97, 0, 0],
    [232, 30, 2, 116, 0, 0],
    [274, 18, 2, 68, 2, 69],
    [324, 20, 4, 81, 0, 0],
    [370, 24, 2, 92, 2, 93],
    [428, 26, 4, 107, 0, 0],
    [461, 30, 3, 115, 1, 116],
    [523, 22, 5, 87, 1, 88],
    [589, 24, 5, 98, 1, 99],
    [647, 28, 1, 107, 5, 108],
    [721, 30, 5, 120, 1, 121],
    [795, 28, 3, 113, 4, 114],
    [861, 28, 3, 107, 5, 108],
  ];

  // GF(256) with primitive polynomial 0x11d (285)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  }

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function buildGeneratorPoly(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      const next = new Uint8Array(poly.length + 1);
      const root = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function computeEcBytes(data, ecCount) {
    const gen = buildGeneratorPoly(ecCount);
    const buf = new Uint8Array(data.length + ecCount);
    buf.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = buf[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          buf[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return buf.slice(data.length);
  }

  function chooseVersion(byteLength) {
    for (let v = 1; v < EC_LEVEL_L.length; v++) {
      const charCountBits = v <= 9 ? 8 : 16;
      const headerBits = 4 + charCountBits;
      const neededBytes = Math.ceil((headerBits + byteLength * 8) / 8);
      if (neededBytes <= EC_LEVEL_L[v][0]) {
        return v;
      }
    }
    return -1;
  }

  function encodeDataBytes(utf8Bytes, version) {
    const totalDataBytes = EC_LEVEL_L[version][0];
    const bits = [];
    const pushBits = (value, count) => {
      for (let i = count - 1; i >= 0; i--) {
        bits.push((value >>> i) & 1);
      }
    };

    // Byte mode indicator (0100)
    pushBits(0b0100, 4);
    pushBits(utf8Bytes.length, version <= 9 ? 8 : 16);
    for (const byte of utf8Bytes) {
      pushBits(byte, 8);
    }

    const maxBits = totalDataBytes * 8;
    const terminatorLen = Math.min(4, maxBits - bits.length);
    pushBits(0, terminatorLen);

    while (bits.length % 8 !== 0) {
      bits.push(0);
    }

    const data = new Uint8Array(totalDataBytes);
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let b = 0; b < 8; b++) {
        byte = (byte << 1) | bits[i + b];
      }
      data[i / 8] = byte;
    }

    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    for (let i = bits.length / 8; i < totalDataBytes; i++) {
      data[i] = padBytes[padIdx % 2];
      padIdx++;
    }

    return data;
  }

  function interleaveCodewords(dataBytes, version) {
    const [, ecPerBlock, g1Blocks, g1Len, g2Blocks, g2Len] = EC_LEVEL_L[version];
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (let i = 0; i < g1Blocks; i++) {
      const block = dataBytes.slice(offset, offset + g1Len);
      offset += g1Len;
      dataBlocks.push(block);
      ecBlocks.push(computeEcBytes(block, ecPerBlock));
    }
    for (let i = 0; i < g2Blocks; i++) {
      const block = dataBytes.slice(offset, offset + g2Len);
      offset += g2Len;
      dataBlocks.push(block);
      ecBlocks.push(computeEcBytes(block, ecPerBlock));
    }

    const out = [];
    const maxDataLen = Math.max(g1Len, g2Len);
    for (let col = 0; col < maxDataLen; col++) {
      for (const block of dataBlocks) {
        if (col < block.length) out.push(block[col]);
      }
    }
    for (let col = 0; col < ecPerBlock; col++) {
      for (const block of ecBlocks) {
        out.push(block[col]);
      }
    }
    return new Uint8Array(out);
  }

  function createMatrix(version) {
    const size = 17 + 4 * version;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    const setModule = (r, c, dark, isReserved = true) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      modules[r][c] = dark ? 1 : 0;
      if (isReserved) reserved[r][c] = 1;
    };

    const placeFinder = (row, col) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const isSeparator = dr === -1 || dr === 7 || dc === -1 || dc === 7;
          const isOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const isInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setModule(r, c, !isSeparator && (isOuter || isInner));
        }
      }
    };

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const dark = i % 2 === 0;
      setModule(6, i, dark);
      setModule(i, 6, dark);
    }

    // Alignment patterns
    const centers = ALIGNMENT_POSITIONS[version];
    for (const rCenter of centers) {
      for (const cCenter of centers) {
        const inTopLeft = rCenter <= 8 && cCenter <= 8;
        const inTopRight = rCenter <= 8 && cCenter >= size - 9;
        const inBottomLeft = rCenter >= size - 9 && cCenter <= 8;
        if (inTopLeft || inTopRight || inBottomLeft) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark =
              Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setModule(rCenter + dr, cCenter + dc, dark);
          }
        }
      }
    }

    // Dark module + reserve format info areas
    setModule(size - 8, 8, true);
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        reserved[8][i] = 1;
        reserved[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1;
      reserved[size - 1 - i][8] = 1;
    }

    // Reserve version info areas (versions >= 7)
    if (version >= 7) {
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 3; j++) {
          reserved[i][size - 11 + j] = 1;
          reserved[size - 11 + j][i] = 1;
        }
      }
    }

    return { size, modules, reserved };
  }

  function placeData(matrix, codewords) {
    const { size, modules, reserved } = matrix;
    let bitIndex = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--; // Skip vertical timing pattern
      for (let i = 0; i < size; i++) {
        const r = upward ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (reserved[r][c]) continue;
          let bit = 0;
          if (bitIndex < totalBits) {
            const byte = codewords[bitIndex >>> 3];
            bit = (byte >>> (7 - (bitIndex & 7))) & 1;
            bitIndex++;
          }
          modules[r][c] = bit;
        }
      }
      upward = !upward;
    }
  }

  const MASK_FUNCTIONS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  function computeFormatBits(maskId) {
    // EC Level L = 01 (bits 4..3), maskId = 0..7 (bits 2..0)
    const data = (0b01 << 3) | maskId;
    let rem = data << 10;
    const poly = 0b10100110111;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) {
        rem ^= poly << (i - 10);
      }
    }
    return ((data << 10) | rem) ^ 0b101010000010010;
  }

  function computeVersionBits(version) {
    let rem = version << 12;
    const poly = 0b1111100100101;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) {
        rem ^= poly << (i - 12);
      }
    }
    return (version << 12) | rem;
  }

  function applyFormatAndVersion(modules, size, version, maskId) {
    const fmt = computeFormatBits(maskId);
    const getBit = (val, pos) => (val >>> pos) & 1;

    // Top-left horizontal & vertical
    const topLeftCoords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (let i = 0; i < 15; i++) {
      const bit = getBit(fmt, 14 - i);
      const [r, c] = topLeftCoords[i];
      modules[r][c] = bit;
    }

    // Bottom-left & top-right
    for (let i = 0; i < 7; i++) {
      modules[size - 1 - i][8] = getBit(fmt, 14 - i);
    }
    for (let i = 0; i < 8; i++) {
      modules[8][size - 8 + i] = getBit(fmt, 7 - i);
    }

    if (version >= 7) {
      const verBits = computeVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = getBit(verBits, i);
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        modules[r][c] = bit;
        modules[c][r] = bit;
      }
    }
  }

  function scorePenalty(modules, size) {
    let penalty = 0;

    // Rule 1: 5+ consecutive same-color modules in row/col
    for (let r = 0; r < size; r++) {
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (modules[r][c] === modules[r][c - 1]) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (modules[r][c] === modules[r - 1][c]) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // Rule 2: 2x2 same-color blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (
          v === modules[r][c + 1] &&
          v === modules[r + 1][c] &&
          v === modules[r + 1][c + 1]
        ) {
          penalty += 3;
        }
      }
    }

    // Rule 3: Finder-like 1:1:3:1:1 patterns
    const checkPattern = (arr) => {
      let count = 0;
      for (let i = 0; i <= arr.length - 11; i++) {
        const p1 =
          arr[i] === 1 && arr[i + 1] === 0 && arr[i + 2] === 1 &&
          arr[i + 3] === 1 && arr[i + 4] === 1 && arr[i + 5] === 0 &&
          arr[i + 6] === 1 && arr[i + 7] === 0 && arr[i + 8] === 0 &&
          arr[i + 9] === 0 && arr[i + 10] === 0;
        const p2 =
          arr[i] === 0 && arr[i + 1] === 0 && arr[i + 2] === 0 &&
          arr[i + 3] === 0 && arr[i + 4] === 1 && arr[i + 5] === 0 &&
          arr[i + 6] === 1 && arr[i + 7] === 1 && arr[i + 8] === 1 &&
          arr[i + 9] === 0 && arr[i + 10] === 1;
        if (p1 || p2) count++;
      }
      return count;
    };
    const colBuf = new Uint8Array(size);
    for (let r = 0; r < size; r++) {
      penalty += checkPattern(modules[r]) * 40;
    }
    for (let c = 0; c < size; c++) {
      for (let r = 0; r < size; r++) colBuf[r] = modules[r][c];
      penalty += checkPattern(colBuf) * 40;
    }

    // Rule 4: Dark module balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r][c]) dark++;
      }
    }
    const percent = (dark * 100) / (size * size);
    const prev5 = Math.floor(percent / 5) * 5;
    const next5 = prev5 + 5;
    penalty += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

    return penalty;
  }

  function createQrMatrix(text) {
    const utf8 = new TextEncoder().encode(text);
    const version = chooseVersion(utf8.length);
    if (version < 0) return null;

    const data = encodeDataBytes(utf8, version);
    const codewords = interleaveCodewords(data, version);
    const base = createMatrix(version);
    placeData(base, codewords);

    let bestModules = null;
    let bestScore = Infinity;

    for (let maskId = 0; maskId < 8; maskId++) {
      const candidate = base.modules.map((row) => new Uint8Array(row));
      const maskFn = MASK_FUNCTIONS[maskId];
      for (let r = 0; r < base.size; r++) {
        for (let c = 0; c < base.size; c++) {
          if (!base.reserved[r][c] && maskFn(r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      applyFormatAndVersion(candidate, base.size, version, maskId);
      const score = scorePenalty(candidate, base.size);
      if (score < bestScore) {
        bestScore = score;
        bestModules = candidate;
      }
    }

    return { size: base.size, modules: bestModules };
  }

  function createSvgElement(text) {
    const qr = createQrMatrix(text);
    if (!qr) return null;

    const quiet = 4;
    const dim = qr.size + quiet * 2;
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${dim} ${dim}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR kód se seznamem úkolů');
    svg.setAttribute('shape-rendering', 'crispEdges');

    const bg = document.createElementNS(svgNS, 'rect');
    bg.setAttribute('width', String(dim));
    bg.setAttribute('height', String(dim));
    bg.setAttribute('fill', '#ffffff');
    svg.appendChild(bg);

    let d = '';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          d += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#0f172a');
    svg.appendChild(path);

    return svg;
  }

  window.WorkshopQR = {
    createSvgElement,
  };
})();
