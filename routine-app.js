/* =========================================================
   RITUAL · DAILY ROUTINE TRACKER
   Vanilla JS. Data lives in localStorage; no build step needed.
   ========================================================= */
(function () {
  'use strict';

  /* ---------------------------------------------------------
     Constants & runtime state
     --------------------------------------------------------- */

  const STORAGE_KEY = 'ritual.routineTracker.v1';
  const NOTIFIED_KEY = 'ritual.routineTracker.notified.v1';
  const APP_VERSION = 1;
  const GOAL_PERCENT = 80;
  const MAX_TASKS = 500;
  const MAX_BLOCKS = 30;
  const RING_RADIUS = 56;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const TICK_INTERVAL_MS = 15000;
  const REMINDER_GRACE_MINUTES = 15;

  const DEFAULT_CATEGORIES = [
    { id: 'morning', name: 'Morning', icon: '🌅', accent: 'sunrise' },
    { id: 'afternoon', name: 'Afternoon', icon: '☀️', accent: 'midday' },
    { id: 'evening', name: 'Evening', icon: '🌙', accent: 'dusk' }
  ];
  const DEFAULT_CATEGORY_IDS = new Set(DEFAULT_CATEGORIES.map((c) => c.id));
  const ACCENTS = ['sunrise', 'midday', 'dusk', 'sage', 'berry', 'ocean'];
  const CUSTOM_ACCENTS = ['sage', 'berry', 'ocean'];

  const ICON_CHOICES = [
    '💧', '🧘', '📚', '🏃', '🥗', '💼', '🧹', '🛏️', '💊', '✍️',
    '🎯', '🌿', '☀️', '🌙', '⏰', '✨', '🍎', '🎨', '🚶', '📝'
  ];
  const BLOCK_ICON_CHOICES = [
    '📌', '🌅', '☀️', '🌙', '🌿', '☕', '🏋️', '🎨', '💡', '🍽️',
    '📚', '🧘', '🌞', '🌜', '✨', '⏰'
  ];

  const STARTER_ROUTINES = [
    { category: 'morning', time: '07:00', title: 'Drink a glass of water', icon: '💧', notes: 'Start hydrated before coffee.', notify: true },
    { category: 'morning', time: '07:20', title: '10-minute stretch', icon: '🧘', notes: 'Loosen up before the day begins.', notify: false },
    { category: 'morning', time: '08:00', title: 'Plan top 3 priorities', icon: '🎯', notes: 'What would make today a win?', notify: true },
    { category: 'afternoon', time: '12:30', title: '20-minute walk', icon: '🏃', notes: 'Get outside and reset your focus.', notify: true },
    { category: 'afternoon', time: '14:00', title: 'Deep work block', icon: '💼', notes: 'Phone on silent. One task at a time.', notify: true },
    { category: 'evening', time: '20:30', title: 'Tidy the desk', icon: '🧹', notes: 'A clear desk for a clear mind.', notify: false },
    { category: 'evening', time: '21:30', title: 'Read 10 pages', icon: '📚', notes: 'Swap scrolling for a few pages.', notify: true },
    { category: 'evening', time: '22:30', title: 'Lights out by 22:30', icon: '🌙', notes: 'Wind down and recharge.', notify: false }
  ];

  let state = {
    categories: [],
    tasks: [],
    history: {},
    settings: { remindersEnabled: false }
  };

  let currentDate = '';
  let selectedDay = '';
  let editingTaskId = null;
  let taskIconTouched = false;
  let dragState = null;
  let confirmResolver = null;
  let storageBroken = false;
  let storageWarned = false;
  let lastPermission = 'unsupported';
  let lastGreetingPeriod = -1;
  let notifiedFallback = new Set();
  let els = {};

  /* ---------------------------------------------------------
     Formatters
     --------------------------------------------------------- */

  let timeFormatter = null;
  let longDateFormatter = null;
  let weekdayFormatter = null;
  try {
    timeFormatter = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
    longDateFormatter = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    weekdayFormatter = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
  } catch (err) {
    timeFormatter = null;
    longDateFormatter = null;
    weekdayFormatter = null;
  }

  /* ---------------------------------------------------------
     Small utilities
     --------------------------------------------------------- */

  const $ = (id) => document.getElementById(id);

  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
  }

  function pad2(number) {
    return String(number).padStart(2, '0');
  }

  function clamp(number, min, max) {
    return Math.min(max, Math.max(min, number));
  }

  function uid(prefix) {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}_${crypto.randomUUID()}`;
      }
    } catch (err) { /* fall through */ }
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`;
  }

  function safeId(raw, prefix) {
    if (typeof raw === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw)) return raw;
    return uid(prefix);
  }

  function normalizeText(value, maxLength) {
    if (value == null) return '';
    return String(value).replace(/\s+/g, ' ').trim().slice(0, maxLength);
  }

  function cleanIcon(value, fallback) {
    if (typeof value !== 'string') return fallback;
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    return Array.from(trimmed).slice(0, 4).join('').slice(0, 16);
  }

  function normalizeTime(value) {
    if (typeof value !== 'string') return null;
    const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return `${pad2(hours)}:${pad2(minutes)}`;
  }

  function dateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function parseDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const [year, month, day] = key.split('-').map(Number);
    const date = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }

  function isValidDateKey(key) {
    return parseDateKey(key) !== null;
  }

  function addDays(date, amount) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount, 12, 0, 0, 0);
  }

  function daysBetween(earlierKey, laterKey) {
    const earlier = parseDateKey(earlierKey);
    const later = parseDateKey(laterKey);
    if (!earlier || !later) return NaN;
    return Math.round((later.getTime() - earlier.getTime()) / 86400000);
  }

  function formatLongDate(date) {
    if (longDateFormatter) return longDateFormatter.format(date);
    return date.toDateString();
  }

  function formatWeekday(date) {
    if (weekdayFormatter) return weekdayFormatter.format(date);
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
  }

  function formatTime(hhmm) {
    const parts = String(hhmm).split(':').map(Number);
    if (parts.length < 2 || parts.some(Number.isNaN)) return hhmm;
    if (!timeFormatter) return hhmm;
    const date = new Date(2000, 0, 1, parts[0], parts[1], 0, 0);
    try {
      return timeFormatter.format(date);
    } catch (err) {
      return hhmm;
    }
  }

  function greetingForHour(hour) {
    if (hour < 12) return 'Good morning.';
    if (hour < 17) return 'Good afternoon.';
    return 'Good evening.';
  }

  function greetingPeriod(hour) {
    if (hour < 12) return 0;
    if (hour < 17) return 1;
    return 2;
  }

  /* ---------------------------------------------------------
     Storage & data normalization
     --------------------------------------------------------- */

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function writeStorage(key, value) {
    if (storageBroken) return false;
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (err) {
      storageBroken = true;
      return false;
    }
  }

  function buildStarterTasks(categories) {
    const available = new Set(categories.map((c) => c.id));
    const fallback = categories[0] ? categories[0].id : 'morning';
    return STARTER_ROUTINES.map((template) => ({
      id: uid('task'),
      title: template.title,
      category: available.has(template.category) ? template.category : fallback,
      time: template.time,
      notes: template.notes,
      icon: template.icon,
      notify: template.notify
    }));
  }

  function createFreshState() {
    const categories = DEFAULT_CATEGORIES.map((category) => ({ ...category }));
    return {
      categories,
      tasks: buildStarterTasks(categories),
      history: {},
      settings: { remindersEnabled: false }
    };
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!Array.isArray(raw.categories) || !Array.isArray(raw.tasks)) return null;
    if (!raw.history || typeof raw.history !== 'object' || Array.isArray(raw.history)) return null;

    // --- Categories ---
    const parsedCategories = [];
    const seenCategoryIds = new Set();
    raw.categories.forEach((item, index) => {
      if (!item || typeof item !== 'object' || parsedCategories.length >= MAX_BLOCKS) return;
      let id = safeId(item.id, 'block');
      while (seenCategoryIds.has(id)) id = uid('block');
      const name = normalizeText(item.name, 24);
      if (!name) return;
      const icon = cleanIcon(item.icon, '📌');
      const accent = ACCENTS.includes(item.accent) ? item.accent : CUSTOM_ACCENTS[index % CUSTOM_ACCENTS.length];
      parsedCategories.push({ id, name, icon, accent });
      seenCategoryIds.add(id);
    });

    const byId = new Map(parsedCategories.map((category) => [category.id, category]));
    const categories = [];

    // Default blocks always exist, in a stable order, with their signature accents.
    DEFAULT_CATEGORIES.forEach((definition) => {
      const existing = byId.get(definition.id);
      if (existing) {
        existing.accent = definition.accent;
        categories.push(existing);
        byId.delete(definition.id);
      }
    });
    DEFAULT_CATEGORIES.forEach((definition) => {
      if (!categories.some((category) => category.id === definition.id)) {
        categories.push({ ...definition });
      }
    });
    parsedCategories.forEach((category) => {
      if (byId.has(category.id)) {
        categories.push(category);
        byId.delete(category.id);
      }
    });

    // --- Tasks ---
    const tasks = [];
    const seenTaskIds = new Set();
    raw.tasks.forEach((item) => {
      if (!item || typeof item !== 'object' || tasks.length >= MAX_TASKS) return;
      const title = normalizeText(item.title, 70);
      if (!title) return;
      let id = safeId(item.id, 'task');
      while (seenTaskIds.has(id)) id = uid('task');
      const categoryId = (typeof item.category === 'string' && categories.some((c) => c.id === item.category))
        ? item.category
        : categories[0].id;
      const category = categories.find((c) => c.id === categoryId) || categories[0];
      const time = normalizeTime(item.time) || '09:00';
      const notes = normalizeText(item.notes, 140);
      const icon = cleanIcon(item.icon, category.icon);
      const notify = typeof item.notify === 'boolean' ? item.notify : true;
      tasks.push({ id, title, category: categoryId, time, notes, icon, notify });
      seenTaskIds.add(id);
    });

    // --- History ---
    const history = {};
    let historyKeys = 0;
    Object.keys(raw.history).forEach((key) => {
      if (historyKeys >= 10000) return;
      const log = raw.history[key];
      if (!isValidDateKey(key) || !log || typeof log !== 'object' || Array.isArray(log)) return;
      const totalRaw = Number(log.total);
      if (!Number.isFinite(totalRaw)) return;
      const total = clamp(Math.floor(totalRaw), 0, 100000);
      if (total <= 0) return;
      const completed = [];
      if (Array.isArray(log.completed)) {
        const seen = new Set();
        for (const value of log.completed) {
          if (typeof value === 'string' && value.length > 0 && value.length <= 80 && !seen.has(value)) {
            seen.add(value);
            completed.push(value);
            if (completed.length >= total) break;
          }
        }
      }
      const percent = clamp(Math.round((completed.length / total) * 100), 0, 100);
      history[key] = { completed, total, percent };
      historyKeys += 1;
    });

    return {
      categories,
      tasks,
      history,
      settings: { remindersEnabled: Boolean(raw.settings && raw.settings.remindersEnabled === true) }
    };
  }

  function loadState() {
    const rawText = readStorage(STORAGE_KEY);
    if (!rawText) {
      return { state: createFreshState(), isNew: true, recovered: false };
    }
    try {
      const parsed = JSON.parse(rawText);
      const source = parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object'
        ? parsed.data
        : parsed;
      const normalized = normalizeState(source);
      if (normalized) return { state: normalized, isNew: false, recovered: false };
    } catch (err) { /* corrupted; handled below */ }

    try {
      writeStorage(`${STORAGE_KEY}.corrupt.${Date.now()}`, rawText);
    } catch (err) { /* ignore */ }
    return { state: createFreshState(), isNew: true, recovered: true };
  }

  function saveState() {
    const payload = {
      version: APP_VERSION,
      categories: state.categories,
      tasks: state.tasks,
      history: state.history,
      settings: state.settings
    };
    const ok = writeStorage(STORAGE_KEY, JSON.stringify(payload));
    if (!ok && !storageWarned) {
      storageWarned = true;
      showToast({
        type: 'error',
        title: 'Local storage unavailable',
        message: 'Your changes will only last until you close this tab. Try exporting a backup to keep them.',
        duration: 6500
      });
    }
    return ok;
  }

  /* ---------------------------------------------------------
     Date rollover, today's log, streaks & analytics
     --------------------------------------------------------- */

  function syncTodayLog() {
    const existingIds = new Set(state.tasks.map((task) => task.id));
    const existingLog = state.history[currentDate];
    const completed = existingLog && Array.isArray(existingLog.completed)
      ? existingLog.completed.filter((id) => existingIds.has(id))
      : [];

    if (state.tasks.length === 0) {
      delete state.history[currentDate];
      return;
    }

    state.history[currentDate] = {
      completed,
      total: state.tasks.length,
      percent: clamp(Math.round((completed.length / state.tasks.length) * 100), 0, 100)
    };
  }

  /**
   * Detects a local-midnight rollover. Returns true when the day changed.
   * The previous day's log stays untouched in history.
   */
  function checkDateRollover() {
    const today = dateKey(new Date());
    if (today === currentDate) return false;
    currentDate = today;
    selectedDay = today;
    syncTodayLog();
    saveState();
    return true;
  }

  function getCategory(id) {
    return state.categories.find((category) => category.id === id) || state.categories[0];
  }

  function getTodayStats() {
    const log = state.history[currentDate];
    const completedSet = new Set(log && Array.isArray(log.completed) ? log.completed : []);
    const total = state.tasks.length;
    let done = 0;
    state.tasks.forEach((task) => {
      if (completedSet.has(task.id)) done += 1;
    });
    const percent = total > 0 ? Math.round((done / total) * 100) : 0;
    return { done, total, percent, completedSet };
  }

  function meetsGoal(log) {
    return Boolean(log && log.total > 0 && log.percent >= GOAL_PERCENT);
  }

  function getCurrentStreak() {
    let cursor = parseDateKey(currentDate);
    if (!cursor) return 0;
    if (!meetsGoal(state.history[currentDate])) {
      cursor = addDays(cursor, -1);
    }
    let streak = 0;
    while (streak < 100000) {
      const key = dateKey(cursor);
      if (!meetsGoal(state.history[key])) break;
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    return streak;
  }

  function getBestStreak() {
    const qualifyingDays = Object.keys(state.history)
      .filter((key) => key <= currentDate && meetsGoal(state.history[key]))
      .sort();
    let best = 0;
    let run = 0;
    let previousKey = null;
    qualifyingDays.forEach((key) => {
      if (previousKey && daysBetween(previousKey, key) === 1) {
        run += 1;
      } else {
        run = 1;
      }
      if (run > best) best = run;
      previousKey = key;
    });
    return best;
  }

  function getLastSevenDays() {
    const today = parseDateKey(currentDate) || new Date();
    const days = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const date = addDays(today, -offset);
      const key = dateKey(date);
      const log = state.history[key];
      const hasLog = Boolean(log && log.total > 0);
      days.push({
        key,
        date,
        isToday: offset === 0,
        hasLog,
        total: hasLog ? log.total : 0,
        done: hasLog ? log.completed.length : 0,
        percent: hasLog ? log.percent : 0
      });
    }
    return days;
  }

  function sortTasksByTime(tasks) {
    return tasks
      .map((task, index) => ({ task, index }))
      .sort((a, b) => a.task.time.localeCompare(b.task.time) || a.index - b.index)
      .map((entry) => entry.task);
  }

  function findNextIncompleteTask() {
    const { completedSet } = getTodayStats();
    const pending = state.tasks.filter((task) => !completedSet.has(task.id));
    return sortTasksByTime(pending)[0] || null;
  }

  function findNextReminder(now) {
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const { completedSet } = getTodayStats();
    const pending = state.tasks.filter((task) => {
      if (!task.notify || completedSet.has(task.id)) return false;
      const [hours, minutes] = task.time.split(':').map(Number);
      return hours * 60 + minutes > nowMinutes;
    });
    return sortTasksByTime(pending)[0] || null;
  }

  /* ---------------------------------------------------------
     Focus helpers
     --------------------------------------------------------- */

  function captureFocusKey() {
    const active = document.activeElement;
    return active && active.dataset && active.dataset.focusKey ? active.dataset.focusKey : null;
  }

  function findFocusTarget(key) {
    if (!key) return null;
    const nodes = document.querySelectorAll('[data-focus-key]');
    for (let i = 0; i < nodes.length; i += 1) {
      if (nodes[i].dataset.focusKey === key) return nodes[i];
    }
    return null;
  }

  function focusElementByKey(key, preventScroll) {
    const target = findFocusTarget(key);
    if (target && !target.disabled) {
      target.focus({ preventScroll: Boolean(preventScroll) });
      return true;
    }
    return false;
  }

  function restoreFocusKey(key) {
    if (key) focusElementByKey(key, true);
  }

  /* ---------------------------------------------------------
     Rendering
     --------------------------------------------------------- */

  function renderAll() {
    const focusKey = captureFocusKey();
    renderHero();
    renderRoutines();
    renderWeek();
    renderReminders();
    restoreFocusKey(focusKey);
  }

  function renderHero() {
    const now = new Date();
    const todayDate = parseDateKey(currentDate) || now;
    const stats = getTodayStats();
    const streak = getCurrentStreak();
    const best = getBestStreak();

    els.todayDate.textContent = formatLongDate(todayDate);
    lastGreetingPeriod = greetingPeriod(now.getHours());
    els.greeting.textContent = greetingForHour(now.getHours());

    let sub = 'A fresh day. Pick one small thing to start.';
    if (stats.total === 0) {
      sub = 'Your day is a blank page. Add your first routine and begin.';
    } else if (stats.percent === 0) {
      sub = 'A fresh day. Pick one small thing to start.';
    } else if (stats.percent < 50) {
      sub = 'You’re building momentum. Keep stacking small wins.';
    } else if (stats.percent < GOAL_PERCENT) {
      const remaining = stats.total - stats.done;
      sub = `Almost at your daily goal — ${remaining} to go.`;
    } else if (stats.percent < 100) {
      sub = 'Daily goal reached. Keep going for a clean sweep.';
    } else {
      sub = 'Perfect day! Every routine is checked off.';
    }
    els.heroSub.textContent = sub;

    // Ring
    els.ringFill.style.strokeDasharray = `${RING_CIRCUMFERENCE.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`;
    els.ringFill.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - stats.percent / 100));
    // A round line cap leaves a tiny dot at 0%; hide the stroke until there is progress.
    els.ringFill.style.opacity = stats.percent === 0 ? '0' : '1';
    els.ringPercent.textContent = `${stats.percent}%`;
    els.ringCaption.textContent = `${stats.done} of ${stats.total} done`;
    els.progressRing.setAttribute(
      'aria-label',
      `Today's progress: ${stats.percent} percent, ${stats.done} of ${stats.total} routines complete`
    );

    // Streaks
    els.streakCount.textContent = String(streak);
    els.streakUnit.textContent = streak === 1 ? 'day' : 'days';
    els.bestStreak.textContent = String(best);

    // Up next chip
    const next = findNextIncompleteTask();
    if (!next) {
      if (stats.total === 0) {
        els.nextUpChip.hidden = true;
      } else {
        els.nextUpChip.hidden = false;
        els.nextUpChip.classList.add('is-done');
        els.nextUpText.textContent = 'Clean sweep — everything is done for today';
      }
    } else {
      els.nextUpChip.hidden = false;
      els.nextUpChip.classList.remove('is-done');
      els.nextUpText.textContent = `Up next · ${formatTime(next.time)} · ${next.title}`;
    }
  }

  function renderTaskItem(task, index, count, done, category) {
    const idEsc = escapeHtml(task.id);
    const titleEsc = escapeHtml(task.title);
    const iconEsc = escapeHtml(task.icon || category.icon);
    const timeEsc = escapeHtml(formatTime(task.time));
    const notesHtml = task.notes ? `<p class="task-notes">${escapeHtml(task.notes)}</p>` : '';
    const bellHtml = task.notify
      ? '<span class="task-bell" role="img" aria-label="Reminder on" title="Reminder on"><svg class="icon" aria-hidden="true"><use href="#icon-bell"></use></svg></span>'
      : '';

    return `<li class="task-item${done ? ' is-done' : ''}" data-task-id="${idEsc}">
      <span class="drag-handle" draggable="true" data-drag-handle aria-hidden="true" title="Drag to reorder"><svg class="icon"><use href="#icon-grip"></use></svg></span>
      <label class="task-check-wrap">
        <input class="task-check" type="checkbox" data-id="${idEsc}" data-focus-key="toggle:${idEsc}"${done ? ' checked' : ''} aria-label="Mark ${titleEsc} as ${done ? 'not done' : 'done'}">
        <span class="task-check-ui" aria-hidden="true"><svg class="icon"><use href="#icon-check"></use></svg></span>
      </label>
      <span class="task-emoji" aria-hidden="true">${iconEsc}</span>
      <div class="task-copy">
        <p class="task-title">${titleEsc}</p>
        ${notesHtml}
        <div class="task-meta">
          <span class="task-time"><svg class="icon" aria-hidden="true"><use href="#icon-clock"></use></svg>${timeEsc}</span>
          ${bellHtml}
        </div>
      </div>
      <div class="task-actions">
        <button class="icon-btn" type="button" data-action="move-up" data-id="${idEsc}" data-focus-key="move-up:${idEsc}" aria-label="Move ${titleEsc} up" title="Move up"${index === 0 ? ' disabled' : ''}><svg class="icon" aria-hidden="true"><use href="#icon-chevron-up"></use></svg></button>
        <button class="icon-btn" type="button" data-action="move-down" data-id="${idEsc}" data-focus-key="move-down:${idEsc}" aria-label="Move ${titleEsc} down" title="Move down"${index === count - 1 ? ' disabled' : ''}><svg class="icon" aria-hidden="true"><use href="#icon-chevron-down"></use></svg></button>
        <button class="icon-btn" type="button" data-action="edit-task" data-id="${idEsc}" data-focus-key="edit:${idEsc}" aria-label="Edit ${titleEsc}" title="Edit routine"><svg class="icon" aria-hidden="true"><use href="#icon-edit"></use></svg></button>
        <button class="icon-btn" type="button" data-action="delete-task" data-id="${idEsc}" data-focus-key="delete:${idEsc}" aria-label="Delete ${titleEsc}" title="Delete routine"><svg class="icon" aria-hidden="true"><use href="#icon-trash"></use></svg></button>
      </div>
    </li>`;
  }

  function renderRoutines() {
    if (state.tasks.length === 0) {
      els.categoryList.innerHTML = `<div class="empty-state">
        <div class="empty-art" aria-hidden="true">🌱</div>
        <h3>Your day is a blank page</h3>
        <p>Add your first routine, or start with eight gentle habits you can make your own.</p>
        <div class="empty-actions">
          <button class="btn btn-primary" type="button" data-action="add-first" data-focus-key="empty-add-first">
            <svg class="icon" aria-hidden="true"><use href="#icon-plus"></use></svg>
            <span>Add a routine</span>
          </button>
          <button class="btn btn-ghost" type="button" data-action="load-starters" data-focus-key="empty-load-starters">Load starter routines</button>
        </div>
      </div>`;
      return;
    }

    const { completedSet } = getTodayStats();
    const html = state.categories.map((category) => {
      const tasks = state.tasks.filter((task) => task.category === category.id);
      const doneCount = tasks.filter((task) => completedSet.has(task.id)).length;
      const percent = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
      const isCustom = !DEFAULT_CATEGORY_IDS.has(category.id);
      const idEsc = escapeHtml(category.id);
      const nameEsc = escapeHtml(category.name);
      const accentEsc = escapeHtml(category.accent);
      const allDone = tasks.length > 0 && doneCount === tasks.length;

      const tasksHtml = tasks.length > 0
        ? `<ul class="task-list" data-category="${idEsc}">${tasks.map((task, index) => renderTaskItem(task, index, tasks.length, completedSet.has(task.id), category)).join('')}</ul>`
        : `<div class="block-empty">
            <span>No routines in this block yet.</span>
            <button class="link-btn" type="button" data-action="add-to-block" data-category="${idEsc}" data-focus-key="empty-add:${idEsc}">Add a routine</button>
          </div>`;

      return `<article class="block" data-accent="${accentEsc}" aria-labelledby="block-title-${idEsc}">
        <header class="block-head">
          <div class="block-title-wrap">
            <span class="block-icon" aria-hidden="true">${escapeHtml(category.icon)}</span>
            <h3 id="block-title-${idEsc}">${nameEsc}</h3>
          </div>
          <div class="block-tools">
            <span class="block-count${allDone ? ' is-complete' : ''}" aria-label="${doneCount} of ${tasks.length} routines complete">${doneCount}/${tasks.length}</span>
            <button class="block-add" type="button" data-action="add-to-block" data-category="${idEsc}" data-focus-key="add:${idEsc}" aria-label="Add a routine to ${nameEsc}" title="Add a routine to ${nameEsc}">
              <svg class="icon" aria-hidden="true"><use href="#icon-plus"></use></svg><span>Add</span>
            </button>
            ${isCustom ? `<button class="icon-btn block-remove" type="button" data-action="remove-block" data-category="${idEsc}" data-focus-key="remove-block:${idEsc}" aria-label="Remove ${nameEsc} time block" title="Remove time block"><svg class="icon" aria-hidden="true"><use href="#icon-trash"></use></svg></button>` : ''}
          </div>
        </header>
        <div class="block-meter" aria-hidden="true"><span style="width: ${percent}%"></span></div>
        ${tasksHtml}
      </article>`;
    }).join('');

    els.categoryList.innerHTML = html;
  }

  function renderWeek() {
    const days = getLastSevenDays();
    const keys = days.map((day) => day.key);
    if (!keys.includes(selectedDay)) selectedDay = currentDate;

    const loggedDays = days.filter((day) => day.hasLog);
    const average = loggedDays.length > 0
      ? Math.round(loggedDays.reduce((sum, day) => sum + day.percent, 0) / loggedDays.length)
      : null;
    els.weekAvg.textContent = average === null ? 'No data yet' : `${average}% avg`;

    els.weekChart.innerHTML = days.map((day) => {
      const selected = day.key === selectedDay;
      const atGoal = day.hasLog && day.percent >= GOAL_PERCENT;
      const longDate = formatLongDate(day.date);
      const label = day.hasLog
        ? `${longDate}: ${day.percent} percent, ${day.done} of ${day.total} routines complete${day.isToday ? ' (today)' : ''}`
        : `${longDate}: no routines logged${day.isToday ? ' (today)' : ''}`;
      const fillHeight = day.hasLog && day.percent > 0 ? Math.max(day.percent, 4) : 0;
      const classes = ['day-col'];
      if (selected) classes.push('is-selected');
      if (day.isToday) classes.push('is-today');
      if (atGoal) classes.push('is-goal');

      return `<button class="${classes.join(' ')}" type="button" data-action="select-day" data-date="${day.key}" data-focus-key="day:${day.key}" aria-label="${escapeHtml(label)}" aria-pressed="${selected ? 'true' : 'false'}">
        <span class="day-pct">${day.hasLog ? `${day.percent}%` : '—'}</span>
        <span class="day-track" aria-hidden="true"><span class="day-fill${atGoal ? ' is-goal' : ''}" style="height: ${fillHeight}%"></span></span>
        <span class="day-name">${escapeHtml(formatWeekday(day.date))}</span>
        <span class="day-num">${day.date.getDate()}</span>
      </button>`;
    }).join('');

    const selectedDate = parseDateKey(selectedDay) || new Date();
    const selectedLog = state.history[selectedDay];
    const isToday = selectedDay === currentDate;
    let detailHtml = '';
    if (!selectedLog || selectedLog.total <= 0) {
      detailHtml = isToday
        ? 'No routines scheduled for today yet. Add one to start tracking.'
        : `<strong>${escapeHtml(formatLongDate(selectedDate))}</strong> — no routines logged.`;
    } else {
      const count = selectedLog.completed.length;
      const noun = selectedLog.total === 1 ? 'routine' : 'routines';
      const lead = isToday ? '<strong>Today</strong>' : `<strong>${escapeHtml(formatLongDate(selectedDate))}</strong>`;
      const goalNote = selectedLog.percent >= GOAL_PERCENT ? ' Daily goal reached.' : '';
      detailHtml = `${lead} — ${count} of ${selectedLog.total} ${noun} complete (${selectedLog.percent}%).${goalNote}`;
    }
    els.weekDetail.innerHTML = detailHtml;
  }

  function getNotificationPermission() {
    try {
      if (!('Notification' in window)) return 'unsupported';
      return window.Notification.permission || 'default';
    } catch (err) {
      return 'unsupported';
    }
  }

  function renderReminders() {
    const enabled = Boolean(state.settings.remindersEnabled);
    const permission = getNotificationPermission();

    // Top bar toggle
    els.remindersBtn.classList.toggle('is-on', enabled);
    els.remindersBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    els.remindersBtnLabel.textContent = enabled ? 'Reminders on' : 'Reminders off';
    els.remindersBtnIcon.setAttribute('href', enabled ? '#icon-bell' : '#icon-bell-off');
    els.remindersBtn.title = enabled ? 'Turn reminders off' : 'Turn reminders on';

    // Sidebar card
    els.reminderPill.textContent = enabled ? 'On' : 'Off';
    els.reminderPill.classList.toggle('is-on', enabled);
    els.reminderNext.classList.remove('is-muted');

    if (!enabled) {
      els.reminderNext.textContent = 'Reminders are off';
      els.reminderNext.classList.add('is-muted');
      els.reminderHint.textContent = 'Turn them on to get a gentle nudge when a routine is due.';
      els.reminderCardBtn.textContent = 'Turn on reminders';
      return;
    }

    const stats = getTodayStats();
    const next = findNextReminder(new Date());
    if (next) {
      els.reminderNext.textContent = `${formatTime(next.time)} · ${next.title}`;
    } else if (stats.total > 0 && stats.done === stats.total) {
      els.reminderNext.textContent = 'All routines done for today';
      els.reminderNext.classList.add('is-muted');
    } else if (stats.total === 0) {
      els.reminderNext.textContent = 'Nothing scheduled yet';
      els.reminderNext.classList.add('is-muted');
    } else {
      els.reminderNext.textContent = 'No more reminders today';
      els.reminderNext.classList.add('is-muted');
    }

    if (permission === 'granted') {
      els.reminderHint.textContent = 'Browser alerts are on for routines with a reminder. Keep this tab open in the background so Ritual can check the time.';
      els.reminderCardBtn.textContent = 'Turn off reminders';
    } else if (permission === 'denied') {
      els.reminderHint.textContent = 'Browser alerts are blocked, so nudges appear here only while this tab is open. You can allow notifications in your browser’s site settings.';
      els.reminderCardBtn.textContent = 'Turn off reminders';
    } else if (permission === 'default') {
      els.reminderHint.textContent = 'In-app nudges are on while this tab is open. Allow browser notifications for alerts when you’re in another tab.';
      els.reminderCardBtn.textContent = 'Allow browser notifications';
    } else {
      els.reminderHint.textContent = 'In-app nudges are on while this tab is open. This browser doesn’t support system notifications.';
      els.reminderCardBtn.textContent = 'Turn off reminders';
    }
  }

  /* ---------------------------------------------------------
     Emoji pickers
     --------------------------------------------------------- */

  function buildPicker(grid, choices) {
    grid.innerHTML = choices.map((emoji) => `<button class="emoji-option" type="button" data-emoji="${escapeHtml(emoji)}" aria-label="Choose icon ${escapeHtml(emoji)}" aria-pressed="false">${escapeHtml(emoji)}</button>`).join('');
  }

  function setPickerValue(grid, value) {
    if (!value) return;
    let options = Array.from(grid.querySelectorAll('.emoji-option'));
    let target = options.find((option) => option.dataset.emoji === value);
    if (!target) {
      target = document.createElement('button');
      target.type = 'button';
      target.className = 'emoji-option';
      target.dataset.emoji = value;
      target.setAttribute('aria-label', `Choose icon ${value}`);
      target.textContent = value;
      grid.appendChild(target);
      options = Array.from(grid.querySelectorAll('.emoji-option'));
    }
    options.forEach((option) => {
      option.setAttribute('aria-pressed', option === target ? 'true' : 'false');
    });
  }

  function getSelectedEmoji(grid) {
    const selected = grid.querySelector('.emoji-option[aria-pressed="true"]');
    return selected ? selected.dataset.emoji : '';
  }

  /* ---------------------------------------------------------
     Toasts & confirmation dialog
     --------------------------------------------------------- */

  function showToast(options) {
    const opts = options || {};
    const type = opts.type || 'info';
    const title = opts.title || '';
    const message = opts.message || '';
    const duration = typeof opts.duration === 'number' ? opts.duration : 4200;

    while (els.toastRegion.children.length >= 4) {
      els.toastRegion.firstElementChild.remove();
    }

    const iconMap = { success: 'icon-check', error: 'icon-alert', reminder: 'icon-bell', info: 'icon-info' };
    const iconId = iconMap[type] || iconMap.info;

    const toast = document.createElement('div');
    toast.className = `toast is-${type}`;
    toast.setAttribute('role', type === 'error' || type === 'reminder' ? 'alert' : 'status');
    toast.innerHTML = `<span class="toast-icon" aria-hidden="true"><svg class="icon"><use href="#${iconId}"></use></svg></span>
      <div class="toast-content">
        <p class="toast-title"></p>
        ${message ? '<p class="toast-message"></p>' : ''}
      </div>
      <button class="toast-close" type="button" aria-label="Dismiss notification"><svg class="icon" aria-hidden="true"><use href="#icon-x"></use></svg></button>`;

    toast.querySelector('.toast-title').textContent = title;
    if (message) toast.querySelector('.toast-message').textContent = message;

    let timer = null;
    const close = () => {
      if (toast.classList.contains('is-leaving')) return;
      if (timer) window.clearTimeout(timer);
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 220);
    };
    const arm = (delay) => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(close, delay);
    };

    toast.querySelector('.toast-close').addEventListener('click', close);
    toast.addEventListener('mouseenter', () => { if (timer) window.clearTimeout(timer); });
    toast.addEventListener('mouseleave', () => { if (duration > 0) arm(1600); });
    toast.addEventListener('focusin', () => { if (timer) window.clearTimeout(timer); });
    toast.addEventListener('focusout', () => { if (duration > 0) arm(1600); });

    els.toastRegion.appendChild(toast);
    if (duration > 0) arm(duration);
    return toast;
  }

  function finishConfirm(result) {
    if (!confirmResolver) return;
    const resolve = confirmResolver;
    confirmResolver = null;
    if (els.confirmDialog.open) els.confirmDialog.close();
    resolve(result);
  }

  function confirmAction(options) {
    const opts = options || {};
    if (confirmResolver) finishConfirm(false);

    els.confirmTitle.textContent = opts.title || 'Are you sure?';
    els.confirmMessage.textContent = opts.message || '';
    els.confirmOkBtn.textContent = opts.confirmLabel || 'Confirm';
    els.confirmCancelBtn.textContent = opts.cancelLabel || 'Cancel';
    const isDanger = opts.danger !== false;
    els.confirmOkBtn.className = `btn ${isDanger ? 'btn-danger' : 'btn-primary'}`;
    els.confirmIcon.classList.toggle('is-neutral', !isDanger);
    const use = els.confirmIcon.querySelector('use');
    if (use) use.setAttribute('href', isDanger ? '#icon-trash' : '#icon-info');

    els.confirmDialog.showModal();
    window.requestAnimationFrame(() => els.confirmCancelBtn.focus());

    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  /* ---------------------------------------------------------
     Task & block operations
     --------------------------------------------------------- */

  function defaultCategoryId() {
    const hour = new Date().getHours();
    let wanted = 'evening';
    if (hour < 12) wanted = 'morning';
    else if (hour < 17) wanted = 'afternoon';
    if (state.categories.some((category) => category.id === wanted)) return wanted;
    return state.categories[0].id;
  }

  function defaultTimeForCategory(categoryId) {
    const presets = { morning: '07:00', afternoon: '13:00', evening: '21:00' };
    if (presets[categoryId]) return presets[categoryId];
    const now = new Date();
    let minutes = now.getHours() * 60 + now.getMinutes() + 15;
    minutes = Math.ceil(minutes / 15) * 15;
    minutes %= 24 * 60;
    return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
  }

  function populateCategorySelect(selectedId) {
    els.taskCategory.innerHTML = state.categories.map((category) => {
      const label = `${category.icon} ${category.name}`;
      return `<option value="${escapeHtml(category.id)}">${escapeHtml(label)}</option>`;
    }).join('');
    if (selectedId && state.categories.some((category) => category.id === selectedId)) {
      els.taskCategory.value = selectedId;
    } else {
      els.taskCategory.value = state.categories[0].id;
    }
  }

  function clearTaskError() {
    els.taskError.hidden = true;
    els.taskError.textContent = '';
    els.taskTitle.classList.remove('is-invalid');
    els.taskTime.classList.remove('is-invalid');
    els.taskNotes.classList.remove('is-invalid');
  }

  function showTaskError(message, field) {
    els.taskError.textContent = message;
    els.taskError.hidden = false;
    if (field) {
      if (field.classList.contains('is-invalid') === false) field.classList.add('is-invalid');
      field.focus();
    }
  }

  function clearBlockError() {
    els.blockError.hidden = true;
    els.blockError.textContent = '';
    els.blockName.classList.remove('is-invalid');
  }

  function openTaskDialog(options) {
    const opts = options || {};
    const task = opts.taskId ? state.tasks.find((item) => item.id === opts.taskId) : null;
    if (opts.taskId && !task) return;

    editingTaskId = task ? task.id : null;
    taskIconTouched = false;
    els.taskForm.reset();
    clearTaskError();

    if (task) {
      populateCategorySelect(task.category);
      els.taskDialogKicker.textContent = 'Edit routine';
      els.taskDialogTitle.textContent = 'Edit routine';
      els.taskSubmitBtn.textContent = 'Save changes';
      els.taskTitle.value = task.title;
      els.taskTime.value = task.time;
      els.taskNotes.value = task.notes || '';
      els.taskNotify.checked = Boolean(task.notify);
      setPickerValue(els.taskIconPicker, task.icon || getCategory(task.category).icon);
    } else {
      const categoryId = opts.categoryId && state.categories.some((c) => c.id === opts.categoryId)
        ? opts.categoryId
        : defaultCategoryId();
      const category = getCategory(categoryId);
      populateCategorySelect(categoryId);
      els.taskDialogKicker.textContent = 'New routine';
      els.taskDialogTitle.textContent = 'Add a routine';
      els.taskSubmitBtn.textContent = 'Add routine';
      els.taskTitle.value = '';
      els.taskTime.value = defaultTimeForCategory(categoryId);
      els.taskNotes.value = '';
      els.taskNotify.checked = true;
      setPickerValue(els.taskIconPicker, category.icon);
    }

    if (!els.taskDialog.open) els.taskDialog.showModal();
    window.requestAnimationFrame(() => {
      els.taskTitle.focus();
      if (task) els.taskTitle.select();
    });
  }

  function openBlockDialog() {
    els.blockForm.reset();
    clearBlockError();
    setPickerValue(els.blockIconPicker, '🌿');
    if (!els.blockDialog.open) els.blockDialog.showModal();
    window.requestAnimationFrame(() => els.blockName.focus());
  }

  function insertTaskByTime(task) {
    const siblingIndices = [];
    state.tasks.forEach((item, index) => {
      if (item.category === task.category) siblingIndices.push(index);
    });
    let insertAt = -1;
    for (const index of siblingIndices) {
      if (state.tasks[index].time > task.time) {
        insertAt = index;
        break;
      }
    }
    if (insertAt === -1) {
      insertAt = siblingIndices.length > 0 ? siblingIndices[siblingIndices.length - 1] + 1 : state.tasks.length;
    }
    state.tasks.splice(insertAt, 0, task);
  }

  function handleTaskSubmit(event) {
    event.preventDefault();
    checkDateRollover();
    clearTaskError();

    const title = normalizeText(els.taskTitle.value, 70);
    const categoryId = els.taskCategory.value;
    const time = normalizeTime(els.taskTime.value);
    const notes = normalizeText(els.taskNotes.value, 140);
    const category = state.categories.find((item) => item.id === categoryId);
    const icon = getSelectedEmoji(els.taskIconPicker) || (category ? category.icon : '✨');
    const notify = els.taskNotify.checked;

    if (!title) {
      showTaskError('Give your routine a short name.', els.taskTitle);
      return;
    }
    if (!category) {
      showTaskError('Pick a time block for this routine.', els.taskCategory);
      return;
    }
    if (!time) {
      showTaskError('Add a time for this routine.', els.taskTime);
      return;
    }

    if (editingTaskId) {
      const task = state.tasks.find((item) => item.id === editingTaskId);
      if (!task) {
        els.taskDialog.close();
        editingTaskId = null;
        renderAll();
        showToast({ type: 'error', title: 'Routine not found', message: 'It may have been deleted already.', duration: 4000 });
        return;
      }
      const categoryChanged = task.category !== category.id;
      if (categoryChanged) {
        state.tasks = state.tasks.filter((item) => item.id !== task.id);
      }
      task.title = title;
      task.category = category.id;
      task.time = time;
      task.notes = notes;
      task.icon = icon;
      task.notify = notify;
      if (categoryChanged) insertTaskByTime(task);

      syncTodayLog();
      saveState();
      selectedDay = currentDate;
      els.taskDialog.close();
      renderAll();
      focusElementByKey(`edit:${task.id}`);
      showToast({ type: 'success', title: 'Routine updated', message: `“${title}” was saved.`, duration: 3200 });
    } else {
      if (state.tasks.length >= MAX_TASKS) {
        showTaskError('You’ve reached the routine limit. Delete a routine before adding another.', null);
        return;
      }
      const task = { id: uid('task'), title, category: category.id, time, notes, icon, notify };
      insertTaskByTime(task);
      syncTodayLog();
      saveState();
      selectedDay = currentDate;
      els.taskDialog.close();
      renderAll();
      focusElementByKey(`toggle:${task.id}`);
      showToast({
        type: 'success',
        title: 'Routine added',
        message: `“${title}” is now part of your ${category.name} block.`,
        duration: 3200
      });
      checkReminders();
    }
  }

  function handleBlockSubmit(event) {
    event.preventDefault();
    checkDateRollover();
    clearBlockError();

    const name = normalizeText(els.blockName.value, 24);
    if (!name) {
      els.blockError.textContent = 'Give your time block a name.';
      els.blockError.hidden = false;
      els.blockName.classList.add('is-invalid');
      els.blockName.focus();
      return;
    }
    if (state.categories.some((category) => category.name.toLowerCase() === name.toLowerCase())) {
      els.blockError.textContent = 'You already have a time block with that name.';
      els.blockError.hidden = false;
      els.blockName.classList.add('is-invalid');
      els.blockName.focus();
      els.blockName.select();
      return;
    }
    if (state.categories.length >= MAX_BLOCKS) {
      els.blockError.textContent = 'You’ve reached the time block limit.';
      els.blockError.hidden = false;
      return;
    }

    const customCount = state.categories.filter((category) => !DEFAULT_CATEGORY_IDS.has(category.id)).length;
    const category = {
      id: uid('block'),
      name,
      icon: getSelectedEmoji(els.blockIconPicker) || '📌',
      accent: CUSTOM_ACCENTS[customCount % CUSTOM_ACCENTS.length]
    };
    state.categories.push(category);
    saveState();
    els.blockDialog.close();
    renderAll();
    focusElementByKey(`empty-add:${category.id}`);
    showToast({ type: 'success', title: 'Time block added', message: `“${name}” is ready for routines.`, duration: 3200 });
  }

  function toggleTask(id) {
    checkDateRollover();
    const task = state.tasks.find((item) => item.id === id);
    if (!task) return;

    const stats = getTodayStats();
    const completed = new Set(stats.completedSet);
    const willComplete = !completed.has(id);
    if (willComplete) completed.add(id);
    else completed.delete(id);

    const validIds = new Set(state.tasks.map((item) => item.id));
    const completedList = Array.from(completed).filter((taskId) => validIds.has(taskId));
    const total = state.tasks.length;
    const newPercent = total > 0 ? Math.round((completedList.length / total) * 100) : 0;
    state.history[currentDate] = {
      completed: completedList,
      total,
      percent: newPercent
    };

    saveState();
    selectedDay = currentDate;
    renderAll();

    if (willComplete) {
      if (completedList.length === total && total > 0) {
        showToast({
          type: 'success',
          title: 'Clean sweep!',
          message: 'Every routine is done today. Enjoy the rest of your day.',
          duration: 4200
        });
      } else if (newPercent >= GOAL_PERCENT && stats.percent < GOAL_PERCENT) {
        showToast({
          type: 'success',
          title: 'Daily goal reached',
          message: `${newPercent}% of today’s routines complete. Today counts toward your streak.`,
          duration: 3800
        });
      }
    }
  }

  function moveTask(id, direction) {
    const task = state.tasks.find((item) => item.id === id);
    if (!task) return;
    const siblings = state.tasks
      .map((item, index) => ({ item, index }))
      .filter((entry) => entry.item.category === task.category);
    const position = siblings.findIndex((entry) => entry.item.id === id);
    const swapWith = position + direction;
    if (swapWith < 0 || swapWith >= siblings.length) return;

    const firstIndex = siblings[position].index;
    const secondIndex = siblings[swapWith].index;
    const temp = state.tasks[firstIndex];
    state.tasks[firstIndex] = state.tasks[secondIndex];
    state.tasks[secondIndex] = temp;

    saveState();
    renderAll();

    // Keep keyboard focus on a usable reorder button after the swap.
    const preferred = direction < 0 ? `move-up:${id}` : `move-down:${id}`;
    const fallback = direction < 0 ? `move-down:${id}` : `move-up:${id}`;
    if (!focusElementByKey(preferred)) focusElementByKey(fallback);
  }

  async function deleteTask(id) {
    checkDateRollover();
    const task = state.tasks.find((item) => item.id === id);
    if (!task) return;
    const category = getCategory(task.category);
    const confirmed = await confirmAction({
      title: `Delete “${task.title}”?`,
      message: `This removes the routine from your ${category.name} block. Past completions stay in your history.`,
      confirmLabel: 'Delete routine',
      cancelLabel: 'Keep it',
      danger: true
    });
    if (!confirmed) return;

    state.tasks = state.tasks.filter((item) => item.id !== id);
    syncTodayLog();
    saveState();
    selectedDay = currentDate;
    renderAll();
    if (!focusElementByKey(`add:${category.id}`, true) && !focusElementByKey(`empty-add:${category.id}`, true)) {
      focusElementByKey('empty-add-first', true);
    }
    showToast({ type: 'info', title: 'Routine deleted', message: `“${task.title}” was removed from your plan.`, duration: 3200 });
  }

  async function removeBlock(categoryId) {
    const category = state.categories.find((item) => item.id === categoryId);
    if (!category || DEFAULT_CATEGORY_IDS.has(categoryId)) return;
    const tasksInBlock = state.tasks.filter((task) => task.category === categoryId);
    const fallback = state.categories.find((item) => item.id === 'morning') || state.categories[0];
    const count = tasksInBlock.length;
    const message = count > 0
      ? `This removes the “${category.name}” time block and moves its ${count} routine${count === 1 ? '' : 's'} to ${fallback.name}.`
      : `This removes the “${category.name}” time block. You can add another one anytime.`;

    const confirmed = await confirmAction({
      title: `Remove “${category.name}”?`,
      message,
      confirmLabel: 'Remove block',
      cancelLabel: 'Keep it',
      danger: true
    });
    if (!confirmed) return;

    checkDateRollover();
    state.tasks.forEach((task) => {
      if (task.category === categoryId) task.category = fallback.id;
    });
    state.categories = state.categories.filter((item) => item.id !== categoryId);
    syncTodayLog();
    saveState();
    selectedDay = currentDate;
    renderAll();
    showToast({
      type: 'info',
      title: 'Time block removed',
      message: count > 0 ? `Its routines now live in ${fallback.name}.` : `“${category.name}” was removed.`,
      duration: 3600
    });
  }

  function loadStarters() {
    checkDateRollover();
    const starters = buildStarterTasks(state.categories);
    starters.forEach((task) => insertTaskByTime(task));
    syncTodayLog();
    saveState();
    selectedDay = currentDate;
    renderAll();
    if (starters[0]) focusElementByKey(`toggle:${starters[0].id}`, true);
    showToast({
      type: 'success',
      title: 'Starter routines added',
      message: 'Eight gentle habits are ready. Edit or delete them to make them yours.',
      duration: 4200
    });
  }

  function selectDay(key) {
    const valid = getLastSevenDays().some((day) => day.key === key);
    if (!valid) return;
    const focusKey = captureFocusKey();
    selectedDay = key;
    renderWeek();
    restoreFocusKey(focusKey);
  }

  /* ---------------------------------------------------------
     Drag & drop reordering (within one time block)
     --------------------------------------------------------- */

  function clearDragIndicators() {
    els.categoryList.querySelectorAll('.is-dragging, .drag-over-top, .drag-over-bottom').forEach((node) => {
      node.classList.remove('is-dragging', 'drag-over-top', 'drag-over-bottom');
    });
  }

  function handleDragStart(event) {
    const handle = event.target.closest ? event.target.closest('[data-drag-handle]') : null;
    if (!handle) {
      event.preventDefault();
      return;
    }
    const item = handle.closest('.task-item');
    const list = handle.closest('.task-list');
    if (!item || !list) {
      event.preventDefault();
      return;
    }
    dragState = { id: item.dataset.taskId, category: list.dataset.category, targetId: null, placeBefore: true };
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try {
        event.dataTransfer.setData('text/plain', dragState.id);
      } catch (err) { /* ignore */ }
    }
    window.setTimeout(() => {
      if (dragState && dragState.id === item.dataset.taskId && item.isConnected) {
        item.classList.add('is-dragging');
      }
    }, 0);
  }

  function handleDragOver(event) {
    if (!dragState) return;
    const list = event.target.closest ? event.target.closest('.task-list') : null;
    if (!list || list.dataset.category !== dragState.category) return;
    const target = event.target.closest('.task-item');
    if (!target || target.dataset.taskId === dragState.id) {
      els.categoryList.querySelectorAll('.drag-over-top, .drag-over-bottom').forEach((node) => {
        node.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = target.getBoundingClientRect();
    const placeBefore = event.clientY < rect.top + rect.height / 2;
    els.categoryList.querySelectorAll('.drag-over-top, .drag-over-bottom').forEach((node) => {
      if (node !== target) node.classList.remove('drag-over-top', 'drag-over-bottom');
    });
    target.classList.toggle('drag-over-top', placeBefore);
    target.classList.toggle('drag-over-bottom', !placeBefore);
    dragState.targetId = target.dataset.taskId;
    dragState.placeBefore = placeBefore;
  }

  function handleDrop(event) {
    if (!dragState || !dragState.targetId) return;
    const list = event.target.closest ? event.target.closest('.task-list') : null;
    if (!list || list.dataset.category !== dragState.category) return;
    event.preventDefault();

    const snapshot = { ...dragState };
    dragState = null;
    clearDragIndicators();

    const fromIndex = state.tasks.findIndex((task) => task.id === snapshot.id);
    if (fromIndex < 0) return;
    const targetTask = state.tasks.find((task) => task.id === snapshot.targetId);
    if (!targetTask || targetTask.category !== snapshot.category) return;

    const [moved] = state.tasks.splice(fromIndex, 1);
    const targetIndex = state.tasks.findIndex((task) => task.id === snapshot.targetId);
    if (targetIndex < 0) {
      state.tasks.splice(fromIndex, 0, moved);
      return;
    }
    const insertAt = snapshot.placeBefore ? targetIndex : targetIndex + 1;
    state.tasks.splice(insertAt, 0, moved);
    saveState();
    renderAll();
    focusElementByKey(`edit:${snapshot.id}`);
  }

  function handleDragEnd() {
    dragState = null;
    clearDragIndicators();
  }

  /* ---------------------------------------------------------
     Reminders & browser notifications
     --------------------------------------------------------- */

  function loadNotifiedToday() {
    const prefix = `${currentDate}|`;
    let stored = [];
    const raw = readStorage(NOTIFIED_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) stored = parsed;
      } catch (err) { stored = []; }
    }
    const set = new Set();
    stored.forEach((key) => {
      if (typeof key === 'string' && key.startsWith(prefix)) set.add(key);
    });
    notifiedFallback.forEach((key) => {
      if (typeof key === 'string' && key.startsWith(prefix)) set.add(key);
    });
    return set;
  }

  function saveNotifiedToday(set) {
    const prefix = `${currentDate}|`;
    const entries = Array.from(set).filter((key) => key.startsWith(prefix)).slice(-500);
    notifiedFallback = new Set(entries);
    writeStorage(NOTIFIED_KEY, JSON.stringify(entries));
  }

  function fireReminder(task) {
    const category = getCategory(task.category);
    const timeLabel = formatTime(task.time);

    // Always show an in-app nudge while the tab is open.
    showToast({
      type: 'reminder',
      title: `Time for: ${task.title}`,
      message: `${timeLabel} · ${category.name} block`,
      duration: 15000
    });

    if (getNotificationPermission() === 'granted') {
      try {
        const notification = new window.Notification('Ritual · Time for a routine', {
          body: `${task.title} — ${timeLabel} · ${category.name}`,
          tag: `ritual-${currentDate}-${task.id}-${task.time.replace(':', '')}`
        });
        notification.onclick = () => {
          try { window.focus(); } catch (err) { /* ignore */ }
          notification.close();
        };
      } catch (err) { /* in-app nudge already shown */ }
    }
  }

  function checkReminders() {
    if (!state.settings.remindersEnabled || state.tasks.length === 0) return;
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const { completedSet } = getTodayStats();
    const notified = loadNotifiedToday();
    let changed = false;

    // Fire a task's reminder if its time has arrived within the last
    // REMINDER_GRACE_MINUTES. The small window means a throttled background
    // timer (or a tab that just woke up) does not silently miss a nudge.
    state.tasks.forEach((task) => {
      if (!task.notify || completedSet.has(task.id)) return;
      const [hours, minutes] = task.time.split(':').map(Number);
      const lateBy = nowMinutes - (hours * 60 + minutes);
      if (lateBy < 0 || lateBy > REMINDER_GRACE_MINUTES) return;
      const key = `${currentDate}|${task.id}|${task.time}`;
      if (notified.has(key)) return;
      notified.add(key);
      changed = true;
      fireReminder(task);
    });

    if (changed) saveNotifiedToday(notified);
  }

  function requestNotificationPermission() {
    const permission = getNotificationPermission();
    if (permission !== 'default') return Promise.resolve(permission);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value || getNotificationPermission());
      };
      try {
        const maybePromise = window.Notification.requestPermission(finish);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(finish).catch(() => finish(getNotificationPermission()));
        }
      } catch (err) {
        finish(getNotificationPermission());
      }
    });
  }

  /**
   * Asks the browser for notification permission without blocking the UI.
   * Reminders switch on immediately (in-app nudges always work); system
   * alerts are layered on if and when the person allows them.
   */
  function askForNotificationPermission() {
    requestNotificationPermission().then((permission) => {
      lastPermission = permission;
      if (!state.settings.remindersEnabled) {
        renderReminders();
        return;
      }
      renderReminders();
      if (permission === 'granted') {
        showToast({
          type: 'success',
          title: 'Browser alerts enabled',
          message: 'You’ll get a system notification when a routine with a reminder is due.',
          duration: 3800
        });
        checkReminders();
      } else if (permission === 'denied') {
        showToast({
          type: 'info',
          title: 'Browser alerts blocked',
          message: 'No problem — nudges will still appear in-app while this tab is open.',
          duration: 4200
        });
      }
    });
  }

  function setRemindersEnabled(enable) {
    checkDateRollover();
    state.settings.remindersEnabled = Boolean(enable);
    saveState();
    renderAll();

    if (enable) {
      const permission = getNotificationPermission();
      if (permission === 'granted') {
        showToast({
          type: 'success',
          title: 'Reminders on',
          message: 'Browser alerts are enabled for routines with a reminder.',
          duration: 3600
        });
      } else if (permission === 'denied') {
        showToast({
          type: 'info',
          title: 'Reminders on',
          message: 'Browser alerts are blocked, so nudges will show in-app while this tab is open.',
          duration: 4200
        });
      } else if (permission === 'default') {
        showToast({
          type: 'info',
          title: 'Reminders on',
          message: 'In-app nudges are on. Allow browser notifications for alerts when you’re in another tab.',
          duration: 4200
        });
        askForNotificationPermission();
      } else {
        showToast({
          type: 'info',
          title: 'Reminders on',
          message: 'Nudges will appear in-app while this tab is open.',
          duration: 3600
        });
      }
      checkReminders();
    } else {
      showToast({ type: 'info', title: 'Reminders off', message: 'You won’t get any nudges until you turn them back on.', duration: 3200 });
    }
  }

  function handleReminderCardClick() {
    if (state.settings.remindersEnabled && getNotificationPermission() === 'default') {
      showToast({
        type: 'info',
        title: 'Allow browser alerts',
        message: 'Use your browser’s prompt to allow notifications for Ritual. In-app nudges keep working either way.',
        duration: 3600
      });
      askForNotificationPermission();
      return;
    }
    setRemindersEnabled(!state.settings.remindersEnabled);
  }

  function tick() {
    if (checkDateRollover()) {
      renderAll();
      showToast({
        type: 'info',
        title: 'A new day begins',
        message: 'Today’s routines are fresh and ready to check off.',
        duration: 5000
      });
    } else if (greetingPeriod(new Date().getHours()) !== lastGreetingPeriod) {
      renderHero();
    }

    const permission = getNotificationPermission();
    if (permission !== lastPermission) {
      lastPermission = permission;
      renderReminders();
    }
    checkReminders();
  }

  /* ---------------------------------------------------------
     Backup: export & import
     --------------------------------------------------------- */

  function handleExport() {
    checkDateRollover();
    const payload = {
      app: 'Ritual',
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      categories: state.categories,
      tasks: state.tasks,
      history: state.history,
      settings: state.settings
    };
    const filename = `ritual-backup-${currentDate}.json`;
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast({ type: 'success', title: 'Backup exported', message: `Saved as ${filename}.`, duration: 3800 });
    } catch (err) {
      showToast({ type: 'error', title: 'Export failed', message: 'This browser could not create the backup file.', duration: 4500 });
    }
  }

  function handleImportClick() {
    els.importFile.click();
  }

  async function handleImportFile(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      showToast({ type: 'error', title: 'Backup is too large', message: 'Choose a Ritual JSON export under 2 MB.', duration: 4500 });
      return;
    }

    let payload = null;
    try {
      const text = await file.text();
      payload = JSON.parse(text);
    } catch (err) {
      showToast({ type: 'error', title: 'Couldn’t read that backup', message: 'The file isn’t valid JSON. Choose a Ritual export file.', duration: 4600 });
      return;
    }

    const source = payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object'
      ? payload.data
      : payload;
    const imported = normalizeState(source);
    if (!imported) {
      showToast({ type: 'error', title: 'That isn’t a Ritual backup', message: 'Choose a JSON file exported from Ritual.', duration: 4600 });
      return;
    }

    const routineCount = imported.tasks.length;
    const dayCount = Object.keys(imported.history).length;
    const confirmed = await confirmAction({
      title: 'Replace your current routines?',
      message: `Importing this backup replaces all routines and history in this browser (${routineCount} routine${routineCount === 1 ? '' : 's'}, ${dayCount} day${dayCount === 1 ? '' : 's'} of history). Export your current data first if you want to keep it.`,
      confirmLabel: 'Import backup',
      cancelLabel: 'Cancel',
      danger: false
    });
    if (!confirmed) return;

    checkDateRollover();
    state = imported;
    syncTodayLog();
    selectedDay = currentDate;
    saveState();
    renderAll();

    const remindersNote = state.settings.remindersEnabled && getNotificationPermission() !== 'granted'
      ? ' Reminders are on for in-app nudges.'
      : '';
    showToast({
      type: 'success',
      title: 'Backup imported',
      message: `${routineCount} routine${routineCount === 1 ? '' : 's'} and ${dayCount} day${dayCount === 1 ? '' : 's'} of history restored.${remindersNote}`,
      duration: 5000
    });
    checkReminders();
  }

  /* ---------------------------------------------------------
     Event wiring
     --------------------------------------------------------- */

  function cacheDom() {
    els = {
      todayDate: $('todayDate'),
      greeting: $('greeting'),
      heroSub: $('heroSub'),
      nextUpChip: $('nextUpChip'),
      nextUpText: $('nextUpText'),
      progressRing: $('progressRing'),
      ringFill: $('ringFill'),
      ringPercent: $('ringPercent'),
      ringCaption: $('ringCaption'),
      streakCount: $('streakCount'),
      streakUnit: $('streakUnit'),
      bestStreak: $('bestStreak'),

      categoryList: $('categoryList'),
      addBlockBtn: $('addBlockBtn'),
      weekAvg: $('weekAvg'),
      weekChart: $('weekChart'),
      weekDetail: $('weekDetail'),

      remindersBtn: $('remindersBtn'),
      remindersBtnIcon: $('remindersBtnIcon'),
      remindersBtnLabel: $('remindersBtnLabel'),
      addTaskTopBtn: $('addTaskTopBtn'),

      reminderPill: $('reminderPill'),
      reminderNext: $('reminderNext'),
      reminderHint: $('reminderHint'),
      reminderCardBtn: $('reminderCardBtn'),

      exportBtn: $('exportBtn'),
      importBtn: $('importBtn'),
      importFile: $('importFile'),

      taskDialog: $('taskDialog'),
      taskForm: $('taskForm'),
      taskDialogKicker: $('taskDialogKicker'),
      taskDialogTitle: $('taskDialogTitle'),
      taskSubmitBtn: $('taskSubmitBtn'),
      taskTitle: $('taskTitle'),
      taskCategory: $('taskCategory'),
      taskTime: $('taskTime'),
      taskNotes: $('taskNotes'),
      taskNotify: $('taskNotify'),
      taskIconPicker: $('taskIconPicker'),
      taskError: $('taskError'),

      blockDialog: $('blockDialog'),
      blockForm: $('blockForm'),
      blockSubmitBtn: $('blockSubmitBtn'),
      blockName: $('blockName'),
      blockIconPicker: $('blockIconPicker'),
      blockError: $('blockError'),

      confirmDialog: $('confirmDialog'),
      confirmTitle: $('confirmTitle'),
      confirmMessage: $('confirmMessage'),
      confirmIcon: $('confirmIcon'),
      confirmOkBtn: $('confirmOkBtn'),
      confirmCancelBtn: $('confirmCancelBtn'),

      toastRegion: $('toastRegion')
    };
  }

  function handleActionClick(event) {
    const closer = event.target.closest ? event.target.closest('[data-close-dialog]') : null;
    if (closer) {
      const dialog = closer.closest('dialog');
      if (dialog) dialog.close();
      return;
    }

    const target = event.target.closest ? event.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.dataset.action;
    if (!action) return;

    switch (action) {
      case 'add-to-block':
        openTaskDialog({ categoryId: target.dataset.category });
        break;
      case 'add-first':
        openTaskDialog();
        break;
      case 'load-starters':
        loadStarters();
        break;
      case 'remove-block':
        removeBlock(target.dataset.category);
        break;
      case 'move-up':
        moveTask(target.dataset.id, -1);
        break;
      case 'move-down':
        moveTask(target.dataset.id, 1);
        break;
      case 'edit-task':
        openTaskDialog({ taskId: target.dataset.id });
        break;
      case 'delete-task':
        deleteTask(target.dataset.id);
        break;
      case 'select-day':
        selectDay(target.dataset.date);
        break;
      default:
        break;
    }
  }

  function bindEvents() {
    els.addTaskTopBtn.addEventListener('click', () => openTaskDialog());
    els.addBlockBtn.addEventListener('click', openBlockDialog);
    els.remindersBtn.addEventListener('click', () => { setRemindersEnabled(!state.settings.remindersEnabled); });
    els.reminderCardBtn.addEventListener('click', handleReminderCardClick);
    els.exportBtn.addEventListener('click', handleExport);
    els.importBtn.addEventListener('click', handleImportClick);
    els.importFile.addEventListener('change', handleImportFile);

    document.addEventListener('click', handleActionClick);

    document.addEventListener('change', (event) => {
      const target = event.target;
      if (target && target.classList && target.classList.contains('task-check')) {
        toggleTask(target.dataset.id);
      }
    });

    // Dialogs: explicit click handlers (works even inside sandboxed previews
    // where native form submission is blocked) plus Enter-key support.
    els.taskSubmitBtn.addEventListener('click', handleTaskSubmit);
    els.blockSubmitBtn.addEventListener('click', handleBlockSubmit);
    els.taskForm.addEventListener('submit', handleTaskSubmit);
    els.blockForm.addEventListener('submit', handleBlockSubmit);
    [els.taskForm, els.blockForm].forEach((form) => {
      form.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        const target = event.target;
        if (target && target.tagName === 'INPUT' && target.type !== 'checkbox') {
          event.preventDefault();
          if (form === els.taskForm) handleTaskSubmit(event);
          else handleBlockSubmit(event);
        }
      });
    });

    // Clear inline errors as the user edits
    [els.taskTitle, els.taskTime, els.taskNotes].forEach((field) => {
      field.addEventListener('input', () => {
        field.classList.remove('is-invalid');
        if (els.taskError.hidden === false) {
          els.taskError.hidden = true;
          els.taskError.textContent = '';
        }
      });
    });
    els.taskCategory.addEventListener('change', () => {
      if (!editingTaskId && !taskIconTouched) {
        const category = state.categories.find((item) => item.id === els.taskCategory.value);
        if (category) setPickerValue(els.taskIconPicker, category.icon);
      }
    });
    els.blockName.addEventListener('input', clearBlockError);

    // Pickers
    els.taskIconPicker.addEventListener('click', (event) => {
      const option = event.target.closest ? event.target.closest('.emoji-option') : null;
      if (!option) return;
      taskIconTouched = true;
      setPickerValue(els.taskIconPicker, option.dataset.emoji);
    });
    els.blockIconPicker.addEventListener('click', (event) => {
      const option = event.target.closest ? event.target.closest('.emoji-option') : null;
      if (!option) return;
      setPickerValue(els.blockIconPicker, option.dataset.emoji);
    });

    // Dialog backdrop / close behaviour
    [els.taskDialog, els.blockDialog].forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });
    els.taskDialog.addEventListener('close', () => {
      editingTaskId = null;
      taskIconTouched = false;
    });

    // Confirm dialog
    els.confirmOkBtn.addEventListener('click', () => finishConfirm(true));
    els.confirmCancelBtn.addEventListener('click', () => finishConfirm(false));
    els.confirmDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finishConfirm(false);
    });
    els.confirmDialog.addEventListener('close', () => {
      if (confirmResolver) {
        const resolve = confirmResolver;
        confirmResolver = null;
        resolve(false);
      }
    });

    // Drag & drop
    els.categoryList.addEventListener('dragstart', handleDragStart);
    els.categoryList.addEventListener('dragover', handleDragOver);
    els.categoryList.addEventListener('drop', handleDrop);
    els.categoryList.addEventListener('dragend', handleDragEnd);
    els.categoryList.addEventListener('dragleave', (event) => {
      const list = event.target.closest ? event.target.closest('.task-list') : null;
      if (list && !list.contains(event.relatedTarget)) {
        list.querySelectorAll('.drag-over-top, .drag-over-bottom').forEach((node) => {
          node.classList.remove('drag-over-top', 'drag-over-bottom');
        });
        if (dragState) dragState.targetId = null;
      }
    });

    // Refresh when returning to the tab or changing system notification permission
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) tick();
    });
    window.addEventListener('focus', () => tick());
  }

  /* ---------------------------------------------------------
     Init
     --------------------------------------------------------- */

  function init() {
    cacheDom();

    // Some browsers restore an open <dialog> across reloads; always start closed.
    [els.taskDialog, els.blockDialog, els.confirmDialog].forEach((dialog) => {
      if (dialog.open) dialog.close();
    });

    const loaded = loadState();
    state = loaded.state;
    currentDate = dateKey(new Date());
    selectedDay = currentDate;
    syncTodayLog();
    saveState();

    buildPicker(els.taskIconPicker, ICON_CHOICES);
    buildPicker(els.blockIconPicker, BLOCK_ICON_CHOICES);

    bindEvents();
    lastPermission = getNotificationPermission();
    renderAll();

    window.setInterval(tick, TICK_INTERVAL_MS);

    if (loaded.isNew) {
      window.setTimeout(() => {
        if (loaded.recovered) {
          showToast({
            type: 'error',
            title: 'Saved data was unreadable',
            message: 'Ritual started fresh with sample routines. The unreadable data was set aside in case you need it.',
            duration: 6500
          });
        } else {
          showToast({
            type: 'info',
            title: 'Welcome to Ritual',
            message: 'We added eight starter routines to show you around. Edit or delete them anytime.',
            duration: 6500
          });
        }
      }, 450);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
