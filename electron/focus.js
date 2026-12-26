// Focus task registry and per-day focus history.
// Kept separate from QuickTodo (todos.json only keeps {text, done}) and from recurring rules;
// a focus task may point at a recurring rule through recurringId, which is also its stable id.
const { JsonFile } = require('./store');

const pad = (n) => String(n).padStart(2, '0');
function localDay(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function hashKey(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 't' + (h >>> 0).toString(36);
}

class Focus {
  constructor({ file, onChange, log = () => {} }) {
    this.store = new JsonFile(file, { tasks: {}, sessions: [], activeTaskId: null });
    const d = this.store.data;
    if (!d.tasks || typeof d.tasks !== 'object' || Array.isArray(d.tasks)) d.tasks = {};
    if (!Array.isArray(d.sessions)) d.sessions = [];
    d.activeTaskId = d.activeTaskId || null;
    const tasks = {};
    for (const [id, t] of Object.entries(d.tasks)) {
      if (!t || typeof t !== 'object') continue;
      const text = String(t.text || '').trim();
      if (!text) continue;
      const key = String(t.key || id);
      const recurringId = t.recurringId ? String(t.recurringId) : (t.recurring ? String(id) : null);
      tasks[id] = {
        id: String(id),
        key,
        text,
        listName: String(t.listName || 'Main'),
        list: Math.max(0, Math.floor(Number(t.list) || 0)),
        recurringId,
        createdAt: Number(t.createdAt) || Date.now(),
      };
    }
    d.tasks = tasks;
    d.sessions = d.sessions.filter((s) => s && s.taskId && s.day && Number(s.seconds) > 0);
    this.onChange = onChange || (() => {});
    this.log = log;
  }

  get state() {
    return {
      tasks: Object.values(this.store.data.tasks),
      sessions: this.store.data.sessions,
      activeTaskId: this.store.data.activeTaskId,
    };
  }
  emit(save = true) {
    if (save) this.store.save(320);
    this.onChange(this.state);
  }
  find(id) { return this.store.data.tasks[id] || null; }

  ensureTask({ id, listName, text, list, recurringId } = {}) {
    const tasks = this.store.data.tasks;
    if (id && tasks[id]) {
      const t = tasks[id];
      const ln = listName != null ? String(listName) : t.listName;
      let changed = false;
      if (text != null && String(text).trim() && t.text !== String(text).trim()) { t.text = String(text).trim(); changed = true; }
      if (listName != null && t.listName !== ln) { t.listName = ln; changed = true; }
      if (list != null && t.list !== Math.max(0, Math.floor(Number(list) || 0))) { t.list = Math.max(0, Math.floor(Number(list) || 0)); changed = true; }
      if (recurringId !== undefined && t.recurringId !== recurringId) { t.recurringId = recurringId || null; changed = true; }
      if (changed) this.emit();
      return t;
    }
    const clean = String(text || '').trim();
    if (!clean) return null;
    const ln = String(listName || 'Main');
    const key = ln + '\n' + clean;
    const hashed = hashKey(key);
    let t = tasks[hashed]
      || Object.values(tasks).find((x) => x.key === key)
      || (!recurringId && Object.values(tasks).find((x) => x.text === clean && x.listName === ln && !x.recurringId));
    if (!t) {
      const tid = id || hashed;
      t = {
        id: tid,
        key: id ? tid : key,
        text: clean,
        listName: ln,
        list: Math.max(0, Math.floor(Number(list) || 0)),
        recurringId: recurringId || null,
        createdAt: Date.now(),
      };
      tasks[tid] = t;
      this.emit();
    } else {
      let changed = false;
      if (text != null && t.text !== clean) { t.text = clean; changed = true; }
      if (t.text !== clean || t.listName !== ln || (list != null && t.list !== Math.max(0, Math.floor(Number(list) || 0)))) {
        t.text = clean; t.listName = ln; if (list != null) t.list = Math.max(0, Math.floor(Number(list) || 0)); changed = true;
      }
      if (recurringId && t.recurringId !== recurringId) { t.recurringId = recurringId; changed = true; }
      if (changed) this.emit();
    }
    return t;
  }

  /** Keep the focus task registry in sync with a recurring rule (same id). */
  syncRecurring(rule, { creating = false } = {}) {
    if (!rule || !rule.id) return null;
    return this.ensureTask({
      id: rule.id,
      listName: rule.listName,
      text: rule.text,
      list: rule.list,
      recurringId: rule.id,
    }, creating);
  }

  setActive(id) {
    const t = id ? this.find(id) : null;
    this.store.data.activeTaskId = t ? t.id : null;
    this.emit();
    return t;
  }

  renameList(oldName, newName) {
    let changed = false;
    for (const task of Object.values(this.store.data.tasks)) {
      if (task.listName !== oldName) continue;
      task.listName = newName;
      if (!task.recurringId) task.key = newName + '\n' + task.text;
      changed = true;
    }
    if (changed) this.emit();
  }

  renameTodo(listName, oldText, newText) {
    let changed = false;
    for (const task of Object.values(this.store.data.tasks)) {
      if (task.recurringId || task.listName !== listName || task.text !== oldText) continue;
      task.text = newText;
      task.key = listName + '\n' + newText;
      changed = true;
    }
    if (changed) this.emit();
  }

  removeTask(id) {
    const d = this.store.data;
    if (!d.tasks[id]) return false;
    delete d.tasks[id];
    d.sessions = d.sessions.filter((s) => s.taskId !== id);
    if (d.activeTaskId === id) d.activeTaskId = null;
    this.emit();
    return true;
  }

  clearSessions(taskId) {
    const d = this.store.data;
    const before = d.sessions.length;
    d.sessions = taskId ? d.sessions.filter((s) => s.taskId !== taskId) : [];
    if (d.sessions.length !== before) this.emit();
    return before - d.sessions.length;
  }

  recordSegment({ taskId, mode, phase, startedAt, endedAt, completed }) {
    if (!taskId) return;
    const task = this.find(taskId);
    if (!task) return;
    let start = Number(startedAt);
    let end = Number(endedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    const sessions = this.store.data.sessions;
    let cursor = start;
    let guard = 0;
    while (cursor < end && guard++ < 400) {
      const d = new Date(cursor);
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const segEnd = Math.min(end, next);
      const sec = (segEnd - cursor) / 1000;
      if (sec >= 0.2) {
        sessions.push({
          id: 's' + cursor.toString(36) + Math.random().toString(36).slice(2, 6),
          taskId, day: localDay(cursor), start: cursor, end: segEnd,
          seconds: Math.round(sec * 10) / 10, mode: mode || 'pomodoro', phase: phase || null, completed: !!completed,
        });
      }
      cursor = segEnd;
    }
    if (sessions.length > 12000) sessions.splice(0, sessions.length - 12000);
    this.emit();
  }

  stop() { this.store.flush(); }
}

module.exports = { Focus, localDay };
