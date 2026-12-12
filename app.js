(() => {
  'use strict';

  const STORAGE_KEY = 'workshop-task-list:v1';
  const SETTINGS_KEY = 'workshop-task-list:settings:v1';
  const FONT_SIZES = ['normal', 'large', 'xl'];
  const FONT_LABELS = {
    normal: 'Normální',
    large: 'Velké',
    xl: 'Extra',
  };

  const form = document.getElementById('task-form');
  const input = document.getElementById('task-input');
  const listEl = document.getElementById('task-list');
  const emptyStateEl = document.getElementById('empty-state');
  const footerEl = document.getElementById('task-footer');
  const progressEl = document.getElementById('task-progress');
  const clearDoneBtn = document.getElementById('clear-done-btn');

  const shareBtn = document.getElementById('share-btn');
  const wakeLockBtn = document.getElementById('wakelock-btn');
  const fontBtn = document.getElementById('font-btn');
  const fontBtnLabel = document.getElementById('font-btn-label');
  const themeBtn = document.getElementById('theme-btn');
  const themeIconSun = document.getElementById('theme-icon-sun');
  const themeIconMoon = document.getElementById('theme-icon-moon');

  const shareDialog = document.getElementById('share-dialog');
  const qrContainer = document.getElementById('qr-container');
  const qrFallback = document.getElementById('qr-fallback');
  const copyLinkBtn = document.getElementById('copy-link-btn');
  const closeShareBtn = document.getElementById('close-share-btn');

  const importDialog = document.getElementById('import-dialog');
  const importDialogDesc = document.getElementById('import-dialog-desc');
  const importReplaceBtn = document.getElementById('import-replace-btn');
  const importAppendBtn = document.getElementById('import-append-btn');
  const importCancelBtn = document.getElementById('import-cancel-btn');

  let tasks = loadTasks();
  let settings = loadSettings();
  let editingId = null;
  let draggedId = null;
  let wakeLockSentinel = null;
  let wakeLockDesired = false;
  let pendingImportTasks = null;
  let currentShareUrl = '';

  function createId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function loadTasks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(
          (item) =>
            item &&
            typeof item.id === 'string' &&
            typeof item.text === 'string' &&
            typeof item.done === 'boolean'
        )
        .map((item) => ({
          id: item.id,
          text: item.text.trim(),
          done: item.done,
        }))
        .filter((item) => item.text.length > 0);
    } catch {
      return [];
    }
  }

  function saveTasks() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    } catch {
      // Ignore storage errors in private mode
    }
  }

  function getSystemTheme() {
    return window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }

  function loadSettings() {
    const defaults = {
      fontSize: 'large',
      theme: null,
    };
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        fontSize: FONT_SIZES.includes(parsed?.fontSize) ? parsed.fontSize : 'large',
        theme: parsed?.theme === 'light' || parsed?.theme === 'dark' ? parsed.theme : null,
      };
    } catch {
      return defaults;
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
  }

  function applySettings() {
    document.documentElement.dataset.fontSize = settings.fontSize;
    fontBtnLabel.textContent = FONT_LABELS[settings.fontSize];

    const effectiveTheme = settings.theme || getSystemTheme();
    if (settings.theme) {
      document.documentElement.dataset.theme = settings.theme;
    } else {
      delete document.documentElement.dataset.theme;
    }

    const isDark = effectiveTheme === 'dark';
    themeIconSun.toggleAttribute('hidden', !isDark);
    themeIconMoon.toggleAttribute('hidden', isDark);
    themeBtn.setAttribute(
      'aria-label',
      isDark ? 'Přepnout na světlý režim' : 'Přepnout na tmavý režim'
    );

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0b1120' : '#f8fafc');
    }
  }

  function cycleFontSize() {
    const idx = FONT_SIZES.indexOf(settings.fontSize);
    settings.fontSize = FONT_SIZES[(idx + 1) % FONT_SIZES.length];
    saveSettings();
    applySettings();
  }

  function toggleTheme() {
    const current = settings.theme || getSystemTheme();
    settings.theme = current === 'dark' ? 'light' : 'dark';
    saveSettings();
    applySettings();
  }

  // Screen Wake Lock API
  function initWakeLockUi() {
    if (!('wakeLock' in navigator)) {
      wakeLockBtn.hidden = true;
      return;
    }
    wakeLockBtn.addEventListener('click', toggleWakeLock);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && wakeLockDesired) {
        acquireWakeLock();
      }
    });
  }

  async function acquireWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockBtn.setAttribute('aria-pressed', 'true');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
        if (!wakeLockDesired || document.visibilityState === 'visible') {
          wakeLockBtn.setAttribute('aria-pressed', 'false');
        }
      });
    } catch {
      wakeLockDesired = false;
      wakeLockBtn.setAttribute('aria-pressed', 'false');
    }
  }

  async function toggleWakeLock() {
    if (wakeLockDesired) {
      wakeLockDesired = false;
      if (wakeLockSentinel) {
        try {
          await wakeLockSentinel.release();
        } catch {
          // Ignore release errors
        }
        wakeLockSentinel = null;
      }
      wakeLockBtn.setAttribute('aria-pressed', 'false');
    } else {
      wakeLockDesired = true;
      await acquireWakeLock();
    }
  }

  // Task operations
  function cleanLineText(line) {
    return line
      .trim()
      .replace(/^([-*•]|\d+[.)]|\[[ xX]?\])\s+/, '')
      .trim()
      .slice(0, 200);
  }

  function addSingleTask(rawText) {
    const text = rawText.trim().slice(0, 200);
    if (!text) return;
    tasks.push({ id: createId(), text, done: false });
    saveTasks();
    render();
  }

  function addMultipleLines(rawText) {
    const lines = rawText
      .split(/\r?\n/)
      .map(cleanLineText)
      .filter((line) => line.length > 0);
    if (lines.length === 0) return;

    for (const text of lines) {
      tasks.push({ id: createId(), text, done: false });
    }
    saveTasks();
    render();
  }

  function toggleTask(id) {
    if (editingId === id) return;
    const task = tasks.find((item) => item.id === id);
    if (!task) return;
    task.done = !task.done;
    saveTasks();
    render();
  }

  function deleteTask(id) {
    tasks = tasks.filter((item) => item.id !== id);
    if (editingId === id) editingId = null;
    saveTasks();
    render();
  }

  function moveTask(index, delta) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= tasks.length) return;
    const [moved] = tasks.splice(index, 1);
    tasks.splice(targetIndex, 0, moved);
    saveTasks();
    render();
  }

  function reorderTasks(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const fromIdx = tasks.findIndex((t) => t.id === sourceId);
    const toIdx = tasks.findIndex((t) => t.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = tasks.splice(fromIdx, 1);
    tasks.splice(toIdx, 0, moved);
    saveTasks();
    render();
  }

  function startEditing(id) {
    editingId = id;
    render();
    const editInput = listEl.querySelector('.task-edit-input');
    if (editInput) {
      editInput.focus();
      editInput.setSelectionRange(editInput.value.length, editInput.value.length);
    }
  }

  function commitEdit(id, newText) {
    if (editingId !== id) return;
    const trimmed = newText.trim().slice(0, 200);
    editingId = null;
    if (trimmed) {
      const task = tasks.find((t) => t.id === id);
      if (task) task.text = trimmed;
      saveTasks();
    }
    render();
  }

  function cancelEdit() {
    editingId = null;
    render();
  }

  function clearDoneTasks() {
    tasks = tasks.filter((item) => !item.done);
    saveTasks();
    render();
  }

  // Sharing via URL hash + QR
  function toBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(encoded) {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  function buildShareUrl() {
    const payload = tasks.map((t) => (t.done ? [t.text, 1] : [t.text]));
    const encoded = toBase64Url(JSON.stringify(payload));
    const url = new URL(window.location.href);
    url.hash = `list=${encoded}`;
    return url.toString();
  }

  function openShareDialog() {
    currentShareUrl = buildShareUrl();
    qrContainer.textContent = '';

    const qrSvg =
      window.WorkshopQR && window.WorkshopQR.createSvgElement(currentShareUrl);
    if (qrSvg) {
      qrContainer.appendChild(qrSvg);
      qrContainer.hidden = false;
      qrFallback.hidden = true;
    } else {
      qrContainer.hidden = true;
      qrFallback.hidden = false;
    }

    copyLinkBtn.textContent = 'Zkopírovat odkaz';
    shareDialog.showModal();
  }

  async function copyShareLink() {
    if (!currentShareUrl) return;
    try {
      await navigator.clipboard.writeText(currentShareUrl);
      copyLinkBtn.textContent = 'Zkopírováno!';
    } catch {
      window.prompt('Zkopíruj odkaz:', currentShareUrl);
    }
  }

  function parseSharedHash() {
    const hash = window.location.hash;
    if (!hash.startsWith('#list=')) return;

    const encoded = hash.slice(6);
    // Clean URL hash immediately so reload won't re-trigger import
    if (window.history && window.history.replaceState) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    }

    if (!encoded) return;
    try {
      const json = fromBase64Url(encoded);
      const parsed = JSON.parse(json);
      if (!Array.isArray(parsed)) return;

      const imported = parsed
        .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string')
        .map((entry) => ({
          id: createId(),
          text: entry[0].trim().slice(0, 200),
          done: entry[1] === 1 || entry[1] === true,
        }))
        .filter((item) => item.text.length > 0);

      if (imported.length === 0) return;

      if (tasks.length === 0) {
        tasks = imported;
        saveTasks();
        render();
      } else {
        pendingImportTasks = imported;
        importDialogDesc.textContent = `Odkaz obsahuje ${imported.length} úkolů. Chceš jimi nahradit aktuální seznam, nebo je přidat na konec?`;
        importDialog.showModal();
      }
    } catch {
      // Ignore malformed share hash
    }
  }

  // Rendering
  function createCheckmarkSvg() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M5 13l4 4L19 7');
    svg.appendChild(path);
    return svg;
  }

  function createActionButton({ label, title, text, className = '', disabled = false, onClick }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `task-action-btn ${className}`.trim();
    btn.setAttribute('aria-label', label);
    btn.title = title;
    btn.textContent = text;
    btn.disabled = disabled;
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });
    return btn;
  }

  function render() {
    listEl.textContent = '';

    const nextIndex = tasks.findIndex((t) => !t.done);
    const fragment = document.createDocumentFragment();

    tasks.forEach((task, index) => {
      const li = document.createElement('li');
      const isEditing = editingId === task.id;
      const isNext = index === nextIndex;
      li.className = [
        'task-item',
        task.done ? 'is-done' : '',
        isNext ? 'is-next' : '',
        isEditing ? 'is-editing' : '',
      ]
        .filter(Boolean)
        .join(' ');
      li.dataset.id = task.id;

      if (isEditing) {
        const editWrap = document.createElement('div');
        editWrap.className = 'task-edit-wrap';

        const editInput = document.createElement('input');
        editInput.type = 'text';
        editInput.className = 'task-edit-input';
        editInput.value = task.text;
        editInput.maxLength = 200;
        editInput.setAttribute('aria-label', 'Upravit text úkolu');

        editInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitEdit(task.id, editInput.value);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelEdit();
          }
        });
        editInput.addEventListener('blur', () => {
          commitEdit(task.id, editInput.value);
        });

        editWrap.appendChild(editInput);
        li.appendChild(editWrap);
      } else {
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'task-toggle';
        toggleBtn.setAttribute('aria-pressed', String(task.done));
        toggleBtn.addEventListener('click', () => toggleTask(task.id));

        const checkSpan = document.createElement('span');
        checkSpan.className = 'task-check';
        checkSpan.appendChild(createCheckmarkSvg());

        const textSpan = document.createElement('span');
        textSpan.className = 'task-text';
        textSpan.textContent = task.text;

        toggleBtn.append(checkSpan, textSpan);
        li.appendChild(toggleBtn);
      }

      // Desktop hover-only action buttons
      const actions = document.createElement('div');
      actions.className = 'task-actions';

      const dragHandle = document.createElement('span');
      dragHandle.className = 'task-action-btn task-drag-handle';
      dragHandle.title = 'Přetáhnout pro změnu pořadí';
      dragHandle.setAttribute('aria-hidden', 'true');
      dragHandle.textContent = '⋮⋮';
      dragHandle.addEventListener('mousedown', () => {
        li.draggable = true;
      });
      dragHandle.addEventListener('mouseup', () => {
        li.draggable = false;
      });

      li.addEventListener('dragstart', (e) => {
        draggedId = task.id;
        li.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', task.id);
        }
      });
      li.addEventListener('dragend', () => {
        li.draggable = false;
        draggedId = null;
        li.classList.remove('is-dragging');
        listEl.querySelectorAll('.is-drag-over').forEach((el) => {
          el.classList.remove('is-drag-over');
        });
      });
      li.addEventListener('dragover', (e) => {
        if (!draggedId || draggedId === task.id) return;
        e.preventDefault();
        li.classList.add('is-drag-over');
      });
      li.addEventListener('dragleave', () => {
        li.classList.remove('is-drag-over');
      });
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        li.classList.remove('is-drag-over');
        reorderTasks(draggedId, task.id);
      });

      const upBtn = createActionButton({
        label: `Posunout nahoru: ${task.text}`,
        title: 'Posunout nahoru',
        text: '↑',
        disabled: index === 0,
        onClick: () => moveTask(index, -1),
      });

      const downBtn = createActionButton({
        label: `Posunout dolů: ${task.text}`,
        title: 'Posunout dolů',
        text: '↓',
        disabled: index === tasks.length - 1,
        onClick: () => moveTask(index, 1),
      });

      const editBtn = createActionButton({
        label: `Upravit: ${task.text}`,
        title: 'Upravit text',
        text: '✎',
        onClick: () => startEditing(task.id),
      });

      const deleteBtn = createActionButton({
        label: `Smazat: ${task.text}`,
        title: 'Smazat úkol',
        text: '×',
        className: 'is-danger',
        onClick: () => deleteTask(task.id),
      });

      actions.append(dragHandle, upBtn, downBtn, editBtn, deleteBtn);
      li.appendChild(actions);
      fragment.appendChild(li);
    });

    listEl.appendChild(fragment);

    const total = tasks.length;
    const doneCount = tasks.filter((t) => t.done).length;

    emptyStateEl.hidden = total > 0;
    footerEl.hidden = total === 0;
    clearDoneBtn.hidden = doneCount === 0;
    shareBtn.disabled = total === 0;
    progressEl.textContent = `${doneCount} / ${total} hotovo`;
  }

  // Event wiring
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!input.value.trim()) return;
    addSingleTask(input.value);
    input.value = '';
    input.focus();
  });

  input.addEventListener('paste', (event) => {
    const pasted = event.clipboardData?.getData('text');
    if (!pasted || !/\r?\n/.test(pasted)) return;

    event.preventDefault();
    const combined = input.value.trim() ? `${input.value}\n${pasted}` : pasted;
    addMultipleLines(combined);
    input.value = '';
  });

  clearDoneBtn.addEventListener('click', clearDoneTasks);
  fontBtn.addEventListener('click', cycleFontSize);
  themeBtn.addEventListener('click', toggleTheme);
  shareBtn.addEventListener('click', openShareDialog);
  copyLinkBtn.addEventListener('click', copyShareLink);
  closeShareBtn.addEventListener('click', () => shareDialog.close());
  shareDialog.addEventListener('click', (e) => {
    if (e.target === shareDialog) shareDialog.close();
  });

  importReplaceBtn.addEventListener('click', () => {
    if (pendingImportTasks) {
      tasks = pendingImportTasks;
      pendingImportTasks = null;
      saveTasks();
      render();
    }
    importDialog.close();
  });

  importAppendBtn.addEventListener('click', () => {
    if (pendingImportTasks) {
      tasks = tasks.concat(pendingImportTasks);
      pendingImportTasks = null;
      saveTasks();
      render();
    }
    importDialog.close();
  });

  importCancelBtn.addEventListener('click', () => {
    pendingImportTasks = null;
    importDialog.close();
  });

  if (window.matchMedia) {
    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => {
        if (!settings.theme) applySettings();
      });
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore registration errors on unsupported origins
      });
    });
  }

  applySettings();
  initWakeLockUi();
  render();
  parseSharedHash();
  window.addEventListener('hashchange', parseSharedHash);
})();
