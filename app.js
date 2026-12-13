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
  let openSwipeId = null;
  let openSwipeSide = null; // 'left' | 'right'
  let suppressClickUntil = 0;
  let touchState = null;
  let wakeLockSentinel = null;
  let wakeLockDesired = false;
  let pendingImportTasks = null;
  let currentShareUrl = '';

  const LONG_PRESS_MS = 380;
  const MOVE_CANCEL_PX = 10;
  const SWIPE_ACTIVATE_PX = 14;
  const SWIPE_OPEN_WIDTH = 96;
  const SWIPE_SNAP_THRESHOLD = 46;
  const EDGE_GUARD_PX = 20;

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
    if (Date.now() < suppressClickUntil) return;
    if (editingId === id) return;
    if (openSwipeId) {
      closeSwipe();
      return;
    }
    const task = tasks.find((item) => item.id === id);
    if (!task) return;
    task.done = !task.done;
    saveTasks();
    render();
  }

  function deleteTask(id) {
    closeSwipe();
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
    closeSwipe();
    editingId = id;
    render();
    const editInput = listEl.querySelector('.task-edit-input');
    if (editInput) {
      editInput.focus();
      editInput.setSelectionRange(editInput.value.length, editInput.value.length);
      editInput.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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

  function createSwipeAction({ side, icon, label, onClick }) {
    const wrap = document.createElement('div');
    wrap.className = `task-swipe-action task-swipe-action-${side}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'task-swipe-btn';
    btn.setAttribute('aria-label', label);

    const iconSpan = document.createElement('span');
    iconSpan.className = 'task-swipe-btn-icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = icon;

    const labelSpan = document.createElement('span');
    labelSpan.textContent = label;

    btn.append(iconSpan, labelSpan);
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });

    wrap.appendChild(btn);
    return wrap;
  }

  function render() {
    openSwipeId = null;
    openSwipeSide = null;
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

      if (!isEditing) {
        const swipeEdit = createSwipeAction({
          side: 'edit',
          icon: '✎',
          label: 'Upravit',
          onClick: () => startEditing(task.id),
        });
        const swipeDelete = createSwipeAction({
          side: 'delete',
          icon: '×',
          label: 'Smazat',
          onClick: () => deleteTask(task.id),
        });
        li.append(swipeEdit, swipeDelete);
      }

      const card = document.createElement('div');
      card.className = 'task-card';

      if (isEditing) {
        const editWrap = document.createElement('div');
        editWrap.className = 'task-edit-wrap';

        const editInput = document.createElement('input');
        editInput.type = 'text';
        editInput.className = 'task-edit-input';
        editInput.value = task.text;
        editInput.maxLength = 200;
        editInput.setAttribute('enterkeyhint', 'done');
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

        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'task-edit-btn task-edit-confirm';
        confirmBtn.setAttribute('aria-label', 'Uložit změny');
        confirmBtn.textContent = '✓';
        confirmBtn.addEventListener('pointerdown', (e) => e.preventDefault());
        confirmBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          commitEdit(task.id, editInput.value);
        });

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'task-edit-btn task-edit-cancel';
        cancelBtn.setAttribute('aria-label', 'Zrušit úpravu');
        cancelBtn.textContent = '×';
        cancelBtn.addEventListener('pointerdown', (e) => e.preventDefault());
        cancelBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          cancelEdit();
        });

        editWrap.append(editInput, confirmBtn, cancelBtn);
        card.appendChild(editWrap);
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
        card.appendChild(toggleBtn);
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
      card.appendChild(actions);
      li.appendChild(card);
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

  // Mobile touch gestures: swipe left/right + long-press drag reorder
  function vibrate(pattern) {
    if (navigator.vibrate) {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore vibration errors
      }
    }
  }

  function closeSwipe(exceptId = null) {
    if (!openSwipeId || openSwipeId === exceptId) return;
    const prevId = openSwipeId;
    const prevEl = listEl.querySelector(`.task-item[data-id="${CSS.escape(prevId)}"]`);
    openSwipeId = null;
    openSwipeSide = null;
    if (!prevEl) return;

    const card = prevEl.querySelector('.task-card');
    prevEl.classList.remove('is-swiping');
    if (card) card.style.transform = '';

    window.setTimeout(() => {
      if (openSwipeId !== prevId) {
        prevEl.classList.remove(
          'is-swiped-left',
          'is-swiped-right',
          'is-swiping-left',
          'is-swiping-right'
        );
      }
    }, 220);
  }

  function openSwipe(li, id, side) {
    closeSwipe(id);
    openSwipeId = id;
    openSwipeSide = side;
    const card = li.querySelector('.task-card');
    li.classList.remove('is-swiping', 'is-swiped-left', 'is-swiped-right', 'is-swiping-left', 'is-swiping-right');
    li.classList.add(side === 'right' ? 'is-swiped-right' : 'is-swiped-left');
    if (card) {
      card.style.transform = `translateX(${side === 'right' ? SWIPE_OPEN_WIDTH : -SWIPE_OPEN_WIDTH}px)`;
    }
  }

  function applyRubberBand(value, limit) {
    if (value > limit) return limit + (value - limit) * 0.25;
    if (value < -limit) return -limit + (value + limit) * 0.25;
    return value;
  }

  function initTouchGestures() {
    document.addEventListener(
      'touchstart',
      (e) => {
        if (!openSwipeId) return;
        const targetItem = e.target.closest('.task-item');
        if (!targetItem || targetItem.dataset.id !== openSwipeId) {
          closeSwipe();
          if (targetItem) {
            suppressClickUntil = Date.now() + 400;
          }
        }
      },
      { passive: true }
    );

    listEl.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.task-edit-input')) return;
      if (touchState || window.matchMedia('(pointer: coarse)').matches) {
        e.preventDefault();
      }
    });

    listEl.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        if (e.target.closest('.task-swipe-btn') || e.target.closest('.task-edit-wrap')) {
          return;
        }
        const li = e.target.closest('.task-item');
        if (!li || li.classList.contains('is-editing')) return;

        const id = li.dataset.id;
        const card = li.querySelector('.task-card');
        if (!id || !card) return;

        const touch = e.touches[0];
        const isAlreadyOpen = openSwipeId === id;
        const initialOffset = isAlreadyOpen
          ? openSwipeSide === 'right'
            ? SWIPE_OPEN_WIDTH
            : -SWIPE_OPEN_WIDTH
          : 0;

        const nearEdge =
          !isAlreadyOpen &&
          (touch.clientX < EDGE_GUARD_PX || touch.clientX > window.innerWidth - EDGE_GUARD_PX);

        const state = {
          id,
          li,
          card,
          startX: touch.clientX,
          startY: touch.clientY,
          initialOffset,
          currentOffset: initialOffset,
          allowSwipe: !nearEdge,
          mode: 'pending',
          movedOrder: false,
          longPressTimer: null,
        };

        if (!isAlreadyOpen && tasks.length > 1) {
          state.longPressTimer = window.setTimeout(() => {
            if (!touchState || touchState !== state || state.mode !== 'pending') return;
            state.mode = 'drag';
            closeSwipe();
            vibrate(25);
            state.li.classList.add('is-touch-dragging');
            document.body.classList.add('is-reordering');
          }, LONG_PRESS_MS);
        }

        touchState = state;
      },
      { passive: true }
    );

    window.addEventListener(
      'touchmove',
      (e) => {
        if (!touchState || e.touches.length !== 1) return;
        const state = touchState;
        const touch = e.touches[0];
        const dx = touch.clientX - state.startX;
        const dy = touch.clientY - state.startY;

        if (state.mode === 'pending') {
          if (Math.abs(dx) > MOVE_CANCEL_PX || Math.abs(dy) > MOVE_CANCEL_PX) {
            window.clearTimeout(state.longPressTimer);
            state.longPressTimer = null;

            if (state.allowSwipe && Math.abs(dx) > SWIPE_ACTIVATE_PX && Math.abs(dx) > Math.abs(dy) * 1.15) {
              state.mode = 'swipe';
              closeSwipe(state.id);
              state.li.classList.add('is-swiping');
            } else if (Math.abs(dy) > Math.abs(dx)) {
              state.mode = 'scroll';
              return;
            }
          } else {
            return;
          }
        }

        if (state.mode === 'swipe') {
          e.preventDefault();
          const raw = state.initialOffset + dx;
          const clamped = applyRubberBand(raw, SWIPE_OPEN_WIDTH);
          state.currentOffset = clamped;
          state.card.style.transform = `translateX(${clamped}px)`;
          state.li.classList.toggle('is-swiping-right', clamped > 2);
          state.li.classList.toggle('is-swiping-left', clamped < -2);
          return;
        }

        if (state.mode === 'drag') {
          e.preventDefault();

          // Edge auto-scroll
          const edgeZone = 72;
          if (touch.clientY < edgeZone) {
            const beforeScroll = window.scrollY;
            window.scrollBy(0, -10);
            state.startY += window.scrollY - beforeScroll;
          } else if (touch.clientY > window.innerHeight - edgeZone) {
            const beforeScroll = window.scrollY;
            window.scrollBy(0, 10);
            state.startY += window.scrollY - beforeScroll;
          }

          let dragDeltaY = touch.clientY - state.startY;
          state.li.style.transform = `translateY(${dragDeltaY}px) scale(1.02)`;

          const draggedRect = state.li.getBoundingClientRect();
          const draggedMid = draggedRect.top + draggedRect.height / 2;

          const prev = state.li.previousElementSibling;
          if (prev) {
            const prevRect = prev.getBoundingClientRect();
            if (draggedMid < prevRect.top + prevRect.height / 2) {
              const beforeTop = state.li.offsetTop;
              listEl.insertBefore(state.li, prev);
              const afterTop = state.li.offsetTop;
              state.startY += afterTop - beforeTop;

              const idx = tasks.findIndex((t) => t.id === state.id);
              if (idx > 0) {
                const [item] = tasks.splice(idx, 1);
                tasks.splice(idx - 1, 0, item);
                state.movedOrder = true;
                vibrate(10);
              }
              dragDeltaY = touch.clientY - state.startY;
              state.li.style.transform = `translateY(${dragDeltaY}px) scale(1.02)`;
            }
          }

          const next = state.li.nextElementSibling;
          if (next) {
            const nextRect = next.getBoundingClientRect();
            if (draggedMid > nextRect.top + nextRect.height / 2) {
              const beforeTop = state.li.offsetTop;
              listEl.insertBefore(next, state.li);
              const afterTop = state.li.offsetTop;
              state.startY += afterTop - beforeTop;

              const idx = tasks.findIndex((t) => t.id === state.id);
              if (idx !== -1 && idx < tasks.length - 1) {
                const [item] = tasks.splice(idx, 1);
                tasks.splice(idx + 1, 0, item);
                state.movedOrder = true;
                vibrate(10);
              }
              dragDeltaY = touch.clientY - state.startY;
              state.li.style.transform = `translateY(${dragDeltaY}px) scale(1.02)`;
            }
          }
        }
      },
      { passive: false }
    );

    function finishTouch() {
      if (!touchState) return;
      const state = touchState;
      touchState = null;

      if (state.longPressTimer) {
        window.clearTimeout(state.longPressTimer);
        state.longPressTimer = null;
      }

      if (state.mode === 'swipe') {
        suppressClickUntil = Date.now() + 400;
        if (state.currentOffset >= SWIPE_SNAP_THRESHOLD) {
          openSwipe(state.li, state.id, 'right');
        } else if (state.currentOffset <= -SWIPE_SNAP_THRESHOLD) {
          openSwipe(state.li, state.id, 'left');
        } else {
          openSwipeId = state.id;
          closeSwipe();
        }
        return;
      }

      if (state.mode === 'drag') {
        suppressClickUntil = Date.now() + 400;
        state.li.classList.remove('is-touch-dragging');
        state.li.style.transform = '';
        document.body.classList.remove('is-reordering');
        if (state.movedOrder) {
          saveTasks();
          render();
        }
      }
    }

    window.addEventListener('touchend', finishTouch, { passive: true });
    window.addEventListener('touchcancel', finishTouch, { passive: true });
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
  initTouchGestures();
  render();
  parseSharedHash();
  window.addEventListener('hashchange', parseSharedHash);
})();
