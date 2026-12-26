import { playSoundFile } from './sounds';
// Bridge to the main process. Falls back to a mock so the UI can be designed in a browser.
const real = typeof window !== 'undefined' && window.loom;

function mock() {
  const listeners = new Map();
  const emit = (ch, p) => (listeners.get(ch) || []).forEach((cb) => cb(p));
  const now = Date.now();
  const settings = {
    edge: 'right', width: 368, hoverDelay: 120, triggerZone: 'full', closeDelay: 320, showHandle: true,
    theme: 'dark', accent: 'blue', glass: 'live', glassTint: 0.5, reduceMotion: false, hideFromCapture: true,
    launchAtLogin: true, dragOpens: true, pauseInFullscreen: true, clockSeconds: false, hour12: false, showMedia: true,
    clipboard: { enabled: true, limit: 300, pasteOnClick: true, skipSensitive: true },
    tabs: [{ id: 'clipboard', on: true }, { id: 'captures', on: true }, { id: 'shelf', on: true }, { id: 'notes', on: true }, { id: 'memos', on: true }, { id: 'timer', on: true }],
    timer: { focus: 25, shortBreak: 5, longBreak: 15, longEvery: 4, autoStart: false, centis: true, pinned: false, chimeMin: 0, sounds: { enabled: true, volume: 0.8, focusDone: 'chimes', breakDone: 'crystal', stopwatchDone: 'beep', chimeSound: 'beep', taskDone: 'check' } },
    tools: [
      { id: 'shot', name: 'Screenshot', icon: 'scan', tint: 'blue', action: { type: 'keys', keys: 'Win+Shift+D' } },
      { id: 'rec', name: 'Record', icon: 'record', tint: 'red', action: { type: 'keys', keys: 'Win+Shift+A' } },
      { id: 'studio', name: 'Studio', icon: 'clapper', tint: 'purple', action: { type: 'keys', keys: 'Win+Shift+E' } },
      { id: 'altq', name: 'QuickTodo', icon: 'todo', tint: 'orange', action: { type: 'keys', keys: 'Alt+Q' } },
    ],
    hotkeys: { toggle: 'Super+Shift+X', clipboard: 'Super+Alt+V', todo: 'Alt+Q' },
    captures: { source: 'sharpshot', folder: '', sharpshotExe: '' },
    dailyExport: { folder: '', auto: false, time: '23:00' },
  };
  const src = (name) => ({ name, exe: '' });
  const clip = [
    { id: 'a', type: 'text', at: now - 40e3, text: 'Ship the sidebar tonight — fluid, glassy, and gone when you don’t need it.', source: src('Codex') },
    { id: 'b', type: 'link', at: now - 4 * 60e3, text: 'https://developer.apple.com/design/human-interface-guidelines/materials', source: src('Google Chrome') },
    { id: 'c', type: 'color', at: now - 12 * 60e3, text: '#0A84FF', source: src('Figma') },
    { id: 'd', type: 'code', at: now - 50 * 60e3, text: "const spring = { type: 'spring', stiffness: 420, damping: 34 };\nanimate(width, 368, spring);", source: src('Visual Studio Code'), pinned: true },
    { id: 'e', type: 'text', at: now - 3 * 3600e3, text: 'Meeting moved to Thursday 14:30. Bring the prototype + the motion study.', source: src('Discord') },
    { id: 'f', type: 'email', at: now - 26 * 3600e3, text: 'hello@example.com', source: src('Mail') },
    { id: 'g', type: 'files', at: now - 30 * 3600e3, files: ['C:\\Users\\you\\Desktop\\keynote-final.pdf', 'C:\\Users\\you\\Desktop\\hero.png'], source: src('File Explorer') },
  ];
  const captures = {
    sharpshot: true, source: 'sharpshot',
    items: Array.from({ length: 14 }, (_, i) => ({ id: 'cap' + i, kind: i % 4 === 1 ? 'video' : 'image', name: `Screenshot ${i}.png`, path: 'C:\\x\\' + i, at: now - i * 3.7 * 3600e3, w: 1920, h: 1080 })),
  };
  const notes = [
    { id: 'n1', title: 'Welcome to Notes', body: 'Quick thoughts live here. Everything saves automatically and stays on this PC.', pinned: true, createdAt: now - 86400e3, updatedAt: now - 3600e3 },
    { id: 'n2', title: 'Design ideas', body: 'Try a softer empty state and keep the editor one tap away.', pinned: false, createdAt: now - 7200e3, updatedAt: now - 1800e3 },
  ];
  const emitNotes = () => setTimeout(() => emit('notes', notes.map((n) => ({ ...n }))));
  const recurring = { rules: [{ id: 'r1', text: 'Daily review', listName: 'Main', list: 0, recurring: { freq: 'daily', days: [], interval: 2, startDate: '2026-01-01', lastSpawnedDate: null }, createdAt: now }] };
  const emitRecurring = () => setTimeout(() => emit('recurring', { rules: recurring.rules.map((r) => ({ ...r, recurring: { ...r.recurring } })) }));
  const focus = { tasks: [{ id: 'r1', key: 'r1', text: 'Daily review', listName: 'Main', list: 0, recurringId: 'r1', createdAt: now }], sessions: [], activeTaskId: null };
  const emitFocus = () => setTimeout(() => emit('focus', { tasks: focus.tasks.map((t) => ({ ...t })), sessions: focus.sessions.map((x) => ({ ...x })), activeTaskId: focus.activeTaskId }));
  const calendar = { clientId: '', clientSecret: '', hasClient: false, connected: false, email: '', calendars: [], targetList: '', windowDays: 14, importedCount: 0, lastSync: 0, lastError: '', syncing: false, authPending: false };
  const emitCalendar = () => setTimeout(() => emit('calendar', { ...calendar }));
  const todo = { found: true, current: 0, lists: [{ name: 'Main', items: [{ text: 'Ship the sidebar', done: false }, { text: 'Review designs', done: false }, { text: 'Inbox zero', done: true }] }, { name: 'Ideas', items: [{ text: 'Shader animation', done: false }] }] };
  const emitTodo = () => setTimeout(() => emit('todo', { ...todo, lists: todo.lists.map((l) => ({ ...l, items: [...l.items] })) }));
  const syncRecurringTask = (rule) => {
    let t = focus.tasks.find((x) => x.id === rule.id);
    if (!t) { t = { id: rule.id, key: rule.id, text: rule.text, listName: rule.listName, list: rule.list, recurringId: rule.id, createdAt: Date.now() }; focus.tasks.push(t); }
    else Object.assign(t, { text: rule.text, listName: rule.listName, list: rule.list, recurringId: rule.id });
    return t;
  };
  const timerDuration = () => 25 * 60000;
  const shapeTimer = () => {
    const stop = timerState.mode === 'stopwatch';
    const dur = stop ? 0 : timerDuration();
    const elapsed = stop ? timerState.elapsed : Math.min(timerState.elapsed, dur);
    return {
      ...timerState, duration: dur, elapsed,
      remaining: stop ? 0 : Math.max(0, dur - elapsed),
      progress: stop ? (elapsed % 60000) / 60000 : (dur ? elapsed / dur : 0),
      status: timerState.running ? 'running' : timerState.finished ? 'finished' : 'stopped',
    };
  };
  let timerState = { mode: 'pomodoro', phase: 'focus', running: false, finished: false, status: 'stopped', taskId: null, elapsed: 0, rounds: 0, laps: [], doneAt: 0 };
  let lastTick = Date.now();
  const stepTimer = () => {
    if (!timerState.running) { lastTick = Date.now(); return; }
    const t = Date.now(); const dt = t - lastTick; lastTick = t;
    timerState = { ...timerState, elapsed: timerState.elapsed + dt };
    if (timerState.mode === 'pomodoro' && timerState.elapsed >= timerDuration()) {
      timerState = { ...timerState, elapsed: 0, finished: true, running: false, doneAt: Date.now(), phase: timerState.phase === 'focus' ? 'short' : 'focus' };
      const snd = (settings.timer && settings.timer.sounds) || {};
      if (snd.enabled !== false) playSoundFile(timerState.phase === 'short' ? (snd.focusDone || 'chimes') : (snd.breakDone || 'crystal'), snd.volume);
    }
  };
  setInterval(() => { if (timerState.running) { stepTimer(); setTimeout(() => emit('timer', shapeTimer())); } }, 200);
  const emitTimer = () => setTimeout(() => emit('timer', shapeTimer()));
  return {
    mock: true,
    invoke: async (ch, arg, arg2) => {
      if (ch === 'timer:cmd') {
        stepTimer();
        if (arg === 'start') timerState = { ...timerState, running: true, finished: false, doneAt: 0 };
        if (arg === 'toggle') timerState = timerState.running ? { ...timerState, running: false } : { ...timerState, running: true, finished: false, doneAt: 0 };
        if (arg === 'pause') timerState = { ...timerState, running: false };
        if (arg === 'reset') timerState = { ...timerState, running: false, elapsed: 0, finished: false, doneAt: 0, laps: [] };
        if (arg === 'skip') timerState = { ...timerState, running: false, elapsed: 0, finished: false, doneAt: 0, phase: timerState.phase === 'focus' ? 'short' : 'focus' };
        if (arg === 'finish' && timerState.mode === 'stopwatch') {
          const snd = (settings.timer && settings.timer.sounds) || {};
          timerState = { ...timerState, running: false, finished: timerState.elapsed > 0, doneAt: timerState.elapsed > 0 ? Date.now() : 0 };
          if (timerState.finished && snd.enabled !== false) playSoundFile(snd.stopwatchDone || 'beep', snd.volume);
        }
        if (arg === 'lap' && timerState.mode === 'stopwatch' && timerState.elapsed > 0) timerState = { ...timerState, laps: [...timerState.laps, timerState.elapsed] };
        if (arg === 'mode') timerState = { ...timerState, mode: arg2 && arg2.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro', running: false, elapsed: 0, finished: false, doneAt: 0, laps: [], phase: 'focus', rounds: 0 };
        if (arg === 'rounds') timerState = { ...timerState, rounds: Math.max(0, Math.floor(Number(arg2 && arg2.rounds) || 0)) };
        if (arg === 'resetCycle') timerState = { ...timerState, running: false, elapsed: 0, finished: false, doneAt: 0, phase: 'focus', rounds: 0 };
        if (arg === 'task') timerState = { ...timerState, taskId: arg2 && arg2.taskId ? arg2.taskId : null };
        emitTimer(); return shapeTimer();
      }
      if (ch === 'focus:state') return focus;
      if (ch === 'focus:select') {
        let t = arg && arg.id ? focus.tasks.find((x) => x.id === arg.id) : null;
        if (!t && arg && arg.text) {
          const rule = recurring.rules.find((r) => r.text === arg.text && r.listName === (arg.listName || 'Main')) || recurring.rules.find((r) => r.text === arg.text);
          if (rule) t = syncRecurringTask(rule);
          else {
            t = focus.tasks.find((x) => x.text === arg.text && x.listName === (arg.listName || 'Main') && !x.recurringId);
            if (!t) {
              t = { id: 't' + Math.random().toString(36).slice(2, 8), key: (arg.listName || 'Main') + '\n' + arg.text, text: arg.text, listName: arg.listName || 'Main', list: arg.list || 0, recurringId: null, createdAt: Date.now() };
              focus.tasks.push(t);
            }
          }
        }
        if (t) { focus.activeTaskId = t.id; timerState = { ...timerState, taskId: t.id }; emitFocus(); emitTimer(); }
        return t;
      }
      if (ch === 'focus:clearStats') { const n = focus.sessions.length; focus.sessions = arg ? focus.sessions.filter((s) => s.taskId !== arg) : []; emitFocus(); return n - focus.sessions.length; }
      if (ch === 'focus:clear') { focus.activeTaskId = null; timerState = { ...timerState, taskId: null }; emitFocus(); emitTimer(); return null; }
      if (ch === 'recurring:state') return recurring;
      if (ch === 'recurring:upsert') {
        const input = arg || {};
        const prev = input.id ? recurring.rules.find((r) => r.id === input.id) : null;
        const rule = prev || { id: 'r' + Math.random().toString(36).slice(2, 8), createdAt: Date.now() };
        Object.assign(rule, { text: input.text || rule.text, listName: input.listName || rule.listName || 'Main', list: input.list || 0, recurring: { startDate: new Date().toISOString().slice(0, 10), lastSpawnedDate: null, days: [], interval: 2, ...(input.recurring || rule.recurring) } });
        if (!prev) recurring.rules.push(rule);
        const task = syncRecurringTask(rule);
        emitRecurring(); emitFocus();
        if (timerState.taskId === rule.id) { emitTimer(); }
        return task;
      }
      if (ch === 'recurring:remove') {
        const i = recurring.rules.findIndex((r) => r.id === arg);
        if (i >= 0) recurring.rules.splice(i, 1);
        if (!focus.sessions.some((x) => x.taskId === arg)) {
          const j = focus.tasks.findIndex((x) => x.id === arg);
          if (j >= 0) focus.tasks.splice(j, 1);
          if (focus.activeTaskId === arg) { focus.activeTaskId = null; timerState = { ...timerState, taskId: null }; }
        }
        emitRecurring(); emitFocus(); emitTimer();
        return i >= 0;
      }
      if (ch === 'cal:state') return { ...calendar };
      if (ch === 'cal:config') { Object.assign(calendar, { clientId: (arg && arg.clientId) || '', clientSecret: (arg && arg.clientSecret) || '' }); calendar.hasClient = !!calendar.clientId.trim(); emitCalendar(); return { ...calendar }; }
      if (ch === 'cal:connect') {
        calendar.connected = true; calendar.email = 'you@example.com'; calendar.hasClient = true;
        calendar.calendars = [{ id: 'primary', summary: 'Personal', primary: true, backgroundColor: '#3b8cff', selected: true }];
        calendar.lastSync = Date.now();
        emitCalendar(); return { ok: true };
      }
      if (ch === 'cal:disconnect') { Object.assign(calendar, { connected: false, email: '', calendars: [], lastSync: 0 }); emitCalendar(); return { ...calendar }; }
      if (ch === 'cal:sync') { calendar.lastSync = Date.now(); calendar.importedCount = 3; emitCalendar(); return { ...calendar }; }
      if (ch === 'cal:set') { if (arg && arg.targetList != null) calendar.targetList = arg.targetList; if (arg && arg.windowDays != null) calendar.windowDays = arg.windowDays; if (arg && arg.selected) { for (const c of calendar.calendars) if (c.id in arg.selected) c.selected = !!arg.selected[c.id]; } emitCalendar(); return { ...calendar }; }
      if (ch === 'cal:calendars') { emitCalendar(); return { ...calendar }; }
      if (ch === 'todo:edit') {
        const o = arg || {};
        if (o.kind === 'rename-list') {
          const l = todo.lists.find((x) => x.name === o.listName);
          const name = String(o.newName || '').trim();
          if (!l || !name || todo.lists.some((x) => x !== l && x.name.toLowerCase() === name.toLowerCase())) return false;
          l.name = name;
          for (const r of recurring.rules) if (r.listName === o.listName) r.listName = name;
          for (const t of focus.tasks) if (t.listName === o.listName) t.listName = name;
          if (calendar.targetList === o.listName) calendar.targetList = name;
          emitRecurring(); emitFocus(); emitCalendar(); emitTodo();
          return true;
        }
        if (o.kind === 'reorder') {
          const l = todo.lists.find((x) => x.name === o.listName);
          if (!l || !l.items[o.fromIndex] || l.items[o.fromIndex].text !== o.text) return false;
          const [item] = l.items.splice(o.fromIndex, 1);
          l.items.splice(Math.max(0, Math.min(l.items.length, o.toIndex)), 0, item);
          emitTodo();
          return true;
        }
        if (o.kind === 'set-status') {
          const l = todo.lists.find((x) => x.name === o.listName);
          const it = l && l.items[o.itemIndex];
          if (!it || it.text !== o.text) return false;
          if (o.status === 'done') { it.done = true; delete it.wontDo; }
          else if (o.status === 'wontdo') { it.done = false; it.wontDo = true; }
          else { it.done = false; delete it.wontDo; }
          l.items = [...l.items.filter((x) => !x.done && !x.wontDo), ...l.items.filter((x) => x.done), ...l.items.filter((x) => !x.done && x.wontDo)];
          emitTodo();
          return true;
        }
        if (o.kind === 'move') {
          const src = todo.lists.find((x) => x.name === o.listName);
          const dst = todo.lists.find((x) => x.name === o.targetList);
          if (!src || !dst || src === dst || !src.items[o.itemIndex]) return false;
          const [item] = src.items.splice(o.itemIndex, 1);
          if (item.done || item.wontDo) dst.items.push(item); else dst.items.unshift(item);
          emitTodo();
          return true;
        }
        if (o.kind === 'set-order') {
          const l = todo.lists.find((x) => x.name === o.listName);
          if (!l || !Array.isArray(o.order)) return false;
          const open = o.order.map((i) => l.items[i]).filter(Boolean);
          const closed = l.items.filter((x) => x.done || x.wontDo);
          l.items = [...open, ...closed];
          emitTodo();
          return true;
        }
        if (o.kind === 'set-details') {
          const l = todo.lists.find((x) => x.name === o.listName);
          const it = l && l.items[o.itemIndex];
          if (!it || it.text !== o.text || it.done !== !!o.done) return false;
          if (Object.prototype.hasOwnProperty.call(o, 'note')) {
            const n = String(o.note || '').trim();
            if (n) it.note = n; else delete it.note;
          }
          if (Object.prototype.hasOwnProperty.call(o, 'subtasks')) {
            const subs = Array.isArray(o.subtasks) ? o.subtasks.filter((s) => s && String(s.text || '').trim()) : [];
            if (subs.length) it.subtasks = subs; else delete it.subtasks;
          }
          emitTodo();
          return true;
        }
        if (o.kind === 'set-due') {
          const l = todo.lists.find((x) => x.name === o.listName);
          const it = l && l.items[o.itemIndex];
          if (!it || it.text !== o.text || it.done !== !!o.done) return false;
          if (o.due) it.due = o.due; else delete it.due;
          emitTodo();
          return true;
        }
        if (o.kind === 'edit') {
          const l = todo.lists.find((x) => x.name === o.listName);
          const it = l && l.items[o.itemIndex];
          const text = String(o.newText || '').trim();
          if (!it || it.text !== o.text || it.done !== !!o.done || !text) return false;
          it.text = text;
          for (const t of focus.tasks) if (!t.recurringId && t.listName === o.listName && t.text === o.text) t.text = text;
          emitFocus(); emitTodo();
          return true;
        }
        return false;
      }
      if (ch === 'todo:exportDay') {
        const d = new Date();
        const pad2 = (n) => String(n).padStart(2, '0');
        const day = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
        emit('toast', { text: `Saved ${day}.md`, icon: 'check' });
        return { ok: true, day, fileName: `${day}.md`, folder: (settings.dailyExport && settings.dailyExport.folder) || 'Documents\\Loom Daily Logs', counts: { completed: 1, overdue: 0, openToday: 2, deleted: 0, focusMinutes: 25 } };
      }
      if (ch === 'todo:exportInfo') {
        return { defaultFolder: 'Documents\\Loom Daily Logs', targetFolder: (settings.dailyExport && settings.dailyExport.folder) || 'Documents\\Loom Daily Logs', lastExport: null };
      }
      if (ch === 'pick:folder') return 'C:\\Users\\demo\\Documents\\DailyJournal';
      if (ch === 'notes:create') {
        const t = Date.now();
        const n = { id: 'n' + t.toString(36), title: (arg && arg.title) || '', body: (arg && arg.body) || '', pinned: false, createdAt: t, updatedAt: t };
        notes.unshift(n); emitNotes(); return n;
      }
      if (ch === 'notes:update') {
        const n = notes.find((x) => x.id === arg);
        if (n) { Object.assign(n, arg2 || {}, { updatedAt: (arg2 && arg2.updatedAt) || Date.now() }); emitNotes(); }
        return n || null;
      }
      if (ch === 'notes:delete') { const i = notes.findIndex((x) => x.id === arg); if (i >= 0) notes.splice(i, 1); emitNotes(); return i >= 0; }
      if (ch === 'init') {
        const qs = new URLSearchParams(window.location.search);
        const tab = qs.get('tab') || 'memos';
        return {
          settings, clip, captures, shelf: [], notes, timer: shapeTimer(), focus, recurring, calendar, tab, todo, hotkeys: { toggle: 'ok', clipboard: 'ok', todo: 'ok' }, dark: true, version: 'dev', packaged: false,
          panel: qs.get('open') === '1' ? { open: true, tab } : undefined,
          media: { app: 'Spotify', title: 'Midnight City', artist: 'M83', album: 'Hurry Up, We’re Dreaming', playing: true, position: 74, duration: 243, updated: Date.now(), canPrev: true, canNext: true, hasArt: false },
          geo: { edge: 'right', win: { x: 0, y: 0, width: 430, height: window.innerHeight }, panel: { x: 52, y: 10, w: 368, h: window.innerHeight - 20 }, bounds: { x: 0, y: 0, width: 1536, height: 960 } },
        };
      }
      if (ch === 'settings:set') { Object.assign(settings, arg); setTimeout(() => emit('settings', { ...settings })); return settings; }
      return null;
    },
    send: (ch, ...a) => {
      if (ch === 'clip:copy' || ch === 'cap:copy') emit('toast', { text: 'Copied', icon: 'check' });
      if (ch === 'sound:play' && a[0]) playSoundFile(a[0].file, a[0].volume);
      if (ch === 'todo:op' && a[0]) {
        const o = a[0];
        if (o.kind === 'create-list' && !todo.lists.some((l) => l.name.toLocaleLowerCase() === o.listName.toLocaleLowerCase())) {
          todo.lists.push({ name: o.listName, items: [] }); todo.current = todo.lists.length - 1;
        } else {
          const l = todo.lists.find((x) => x.name === o.listName) || todo.lists[o.list];
          if (l && o.kind === 'add') l.items.unshift(o.due ? { text: o.text, done: false, due: o.due } : { text: o.text, done: false });
          if (l && o.kind === 'toggle') { const it = l.items.find((x) => x.text === o.text && x.done !== o.done); if (it) it.done = o.done; }
          if (l && o.kind === 'delete') { const i = l.items.findIndex((x) => x.text === o.text && x.done === o.done); if (i >= 0) l.items.splice(i, 1); }
        }
        emitTodo();
      }
      console.debug('[mock send]', ch, ...a);
    },
    on: (ch, cb) => { if (!listeners.has(ch)) listeners.set(ch, []); listeners.get(ch).push(cb); return () => {}; },
    pathForFile: () => null,
    emit,
  };
}

export const loom = real || mock();
export const isMock = !real;
