// Recurring Todo tasks. Kept separate from focus history: rules live here, and due occurrences
// are materialised into QuickTodo's todos.json once per day. Focus only references a rule's
// stable id so time spent on its occurrences accumulates under the same task.
const { JsonFile } = require('./store');

const pad = (n) => String(n).padStart(2, '0');
function localDay(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}
function dayDiff(a, b) {
  const da = parseDay(a), db = parseDay(b);
  if (!da || !db) return 0;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}
const clampNum = (v, a, b, fb) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : fb;
};
function normalizeRec(r) {
  if (!r || typeof r !== 'object') return null;
  const freq = ['daily', 'weekdays', 'weekly', 'interval'].includes(r.freq) ? r.freq : 'daily';
  const start = parseDay(r.startDate) ? r.startDate : localDay();
  const days = Array.isArray(r.days) ? [...new Set(r.days.map(Number).filter((d) => d >= 0 && d <= 6))] : [];
  return {
    freq,
    days,
    interval: Math.round(clampNum(r.interval, 1, 365, 2)),
    startDate: start,
    lastSpawnedDate: parseDay(r.lastSpawnedDate) ? r.lastSpawnedDate : null,
  };
}
function isDue(rec, day) {
  if (!rec || day < rec.startDate) return false;
  const d = parseDay(day);
  if (!d) return false;
  const wd = d.getDay();
  if (rec.freq === 'daily') return true;
  if (rec.freq === 'weekdays') return wd >= 1 && wd <= 5;
  if (rec.freq === 'weekly') return rec.days.length ? rec.days.includes(wd) : wd === parseDay(rec.startDate).getDay();
  if (rec.freq === 'interval') return dayDiff(rec.startDate, day) % Math.max(1, rec.interval) === 0;
  return false;
}

class Recurring {
  constructor({ file, onChange, log = () => {} }) {
    this.store = new JsonFile(file, { rules: [] });
    const d = this.store.data;
    if (!Array.isArray(d.rules)) d.rules = [];
    const rules = [];
    const seen = new Set();
    for (const r of d.rules) {
      if (!r || typeof r !== 'object') continue;
      const text = String(r.text || '').trim();
      const rec = normalizeRec(r.recurring);
      if (!text || !rec) continue;
      const id = String(r.id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rules.push({
        id,
        text,
        listName: String(r.listName || 'Main'),
        list: Math.max(0, Math.floor(Number(r.list) || 0)),
        recurring: rec,
        createdAt: Number(r.createdAt) || Date.now(),
      });
    }
    d.rules = rules;
    this.onChange = onChange || (() => {});
    this.log = log;
  }

  get state() {
    return { rules: this.store.data.rules };
  }
  emit(save = true) {
    if (save) this.store.save(320);
    this.onChange(this.state);
  }
  find(id) { return this.store.data.rules.find((r) => r.id === id) || null; }
  findByText(listName, text) {
    const ln = String(listName || '');
    const tx = String(text || '').trim();
    return this.store.data.rules.find((r) => r.text === tx && (!ln || r.listName === ln))
      || this.store.data.rules.find((r) => r.text === tx)
      || null;
  }

  upsert(input = {}) {
    const text = String(input.text || '').trim();
    if (!text) return null;
    const prev = input.id ? this.find(input.id) : null;
    const id = prev ? prev.id : 'r' + Math.random().toString(36).slice(2, 9);
    const recurring = normalizeRec(input.recurring);
    if (!recurring) return null;
    const listName = String(input.listName || (prev && prev.listName) || 'Main');
    const rule = {
      id,
      text,
      listName,
      list: Math.max(0, Math.floor(Number(input.list != null ? input.list : prev && prev.list) || 0)),
      recurring,
      createdAt: prev ? prev.createdAt : Date.now(),
    };
    const old = prev && prev.recurring;
    if (old) {
      const same = old.freq === recurring.freq && old.startDate === recurring.startDate
        && old.interval === recurring.interval && JSON.stringify(old.days) === JSON.stringify(recurring.days)
        && prev.text === text && prev.listName === listName;
      recurring.lastSpawnedDate = same ? old.lastSpawnedDate : null;
    }
    if (prev) this.store.data.rules = this.store.data.rules.map((r) => (r.id === id ? rule : r));
    else this.store.data.rules.push(rule);
    this.emit();
    return rule;
  }

  remove(id) {
    const d = this.store.data;
    const before = d.rules.length;
    d.rules = d.rules.filter((r) => r.id !== id);
    if (d.rules.length === before) return false;
    this.emit();
    return true;
  }

  renameList(oldName, newName) {
    let changed = false;
    for (const rule of this.store.data.rules) {
      if (rule.listName !== oldName) continue;
      rule.listName = newName;
      changed = true;
    }
    if (changed) this.emit();
  }

  /** Import a recurring rule from the old focus.json shape (one-time migration). */
  importLegacy(rule) {
    const text = String((rule && rule.text) || '').trim();
    const rec = normalizeRec(rule && rule.recurring);
    if (!text || !rec) return null;
    const id = String(rule.id || 'r' + Math.random().toString(36).slice(2, 9));
    if (this.find(id)) return this.find(id);
    const created = {
      id, text,
      listName: String(rule.listName || 'Main'),
      list: Math.max(0, Math.floor(Number(rule.list) || 0)),
      recurring: rec,
      createdAt: Number(rule.createdAt) || Date.now(),
    };
    this.store.data.rules.push(created);
    this.emit();
    return created;
  }

  /** Spawn due occurrences into QuickTodo once per day, rolling open items forward. */
  reconcile(todoState, addOp, day = localDay()) {
    if (!todoState || !todoState.found || !Array.isArray(todoState.lists)) return 0;
    let changed = false;
    let added = 0;
    for (const rule of this.store.data.rules) {
      const rec = rule.recurring;
      if (!rec || !isDue(rec, day)) continue;
      if (rec.lastSpawnedDate === day) continue;
      const lists = todoState.lists;
      if (!lists.length) continue;
      let li = lists.findIndex((l) => l && l.name === rule.listName);
      if (li < 0) li = Math.max(0, Math.min(lists.length - 1, rule.list || 0));
      const list = lists[li];
      if (!list) continue;
      if (rule.list !== li) { rule.list = li; changed = true; }
      if (list.name && rule.listName !== list.name) { rule.listName = list.name; changed = true; }
      const items = Array.isArray(list.items) ? list.items : [];
      const open = items.some((it) => it && !it.done && !it.wontDo && it.text === rule.text);
      rec.lastSpawnedDate = day;
      changed = true;
      if (open) continue;
      try {
        addOp({ kind: 'add', list: li, listName: list.name || rule.listName, text: rule.text, due: day });
        added++;
      } catch (e) { this.log('recurring: spawn failed', e && e.message); }
    }
    if (changed) this.emit();
    return added;
  }

  stop() { this.store.flush(); }
}

module.exports = { Recurring, localDay, parseDay, dayDiff, isDue, normalizeRec };
