// QuickTodo (the Alt+Q tool), synced both ways.
//
// QuickTodo → Loom: every save lands in todos.json, which is watched.
// Loom → QuickTodo: QuickTodo reads todos.json only at startup and keeps its lists in memory,
// so an edit made in the sidebar is shown at once (optimistically) and then committed:
//   1. ask QuickTodo to save what it has (WM_ENDSESSION, FALSE) and quit cleanly (WM_QUIT),
//   2. apply the sidebar's edits to the freshly saved file (atomic write, .bak like QuickTodo),
//   3. start QuickTodo again with --hidden, so it loads the merged lists and owns Alt+Q again.
// It never commits while QuickTodo is the active window, so nothing typed there is lost.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { JsonFile } = require('./store');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const DUE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
function cleanDue(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const m = DUE_RE.exec(s);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
  const d = new Date(y, mo - 1, da);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
  if (m[4] != null) {
    const h = Number(m[4]), mi = Number(m[5]);
    if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
    return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}
function cleanNote(v) {
  if (v == null) return '';
  const s = String(v).replace(/\r\n?/g, '\n').trim();
  return s ? s.slice(0, 4000) : '';
}
function cleanSubtasks(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const s of arr) {
    if (!s || typeof s !== 'object') continue;
    const text = String(s.text || '').replace(/[\r\n]+/g, ' ').trim();
    if (!text) continue;
    let id = String(s.id || '').trim();
    if (!id || seen.has(id)) id = 'st' + out.length + '_' + Math.random().toString(36).slice(2, 7);
    seen.add(id);
    out.push({ id, text: text.slice(0, 240), done: !!s.done });
    if (out.length >= 100) break;
  }
  return out;
}
const metaKey = (listName, text) => `${listName}\n${text}`;
const isClosed = (it) => !!(it && (it.done || it.wontDo));
const itemStatus = (it) => (it && it.done ? 'done' : (it && it.wontDo ? 'wontdo' : 'open'));
const partitionItems = (items) => [
  ...items.filter((x) => x && !x.done && !x.wontDo),
  ...items.filter((x) => x && x.done),
  ...items.filter((x) => x && !x.done && x.wontDo),
];

class QuickTodo {
  constructor({ onChange, onEvent = null, native, metaFile = null, log = () => {} }) {
    this.dir = path.join(process.env.APPDATA || '', 'QuickTodo');
    this.file = path.join(this.dir, 'todos.json');
    this.meta = metaFile ? new JsonFile(metaFile, { dates: {}, details: {}, wontDo: {} }) : null;
    if (this.meta) {
      if (!this.meta.data || typeof this.meta.data !== 'object') this.meta.data = { dates: {}, details: {}, wontDo: {} };
      if (!this.meta.data.dates || typeof this.meta.data.dates !== 'object') this.meta.data.dates = {};
      if (!this.meta.data.details || typeof this.meta.data.details !== 'object') this.meta.data.details = {};
      if (!this.meta.data.wontDo || typeof this.meta.data.wontDo !== 'object') this.meta.data.wontDo = {};
    }
    this.onChange = onChange;
    this.onEvent = onEvent;
    this.native = native;
    this.log = log;
    this.disk = { found: false, lists: [], current: 0 };
    this.pending = []; // sidebar edits not yet in QuickTodo
    this.state = this.disk;
    this.readTimer = null;
    this.commitTimer = null;
    this.watcher = null;
    this.exe = null;
  }

  start() {
    this.ensureFile();
    this.read();
    this.watch();
  }

  /** Standalone mode: without QuickTodo installed, Loom owns todos.json itself. */
  ensureFile() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      if (!fs.existsSync(this.file)) {
        const initial = { lists: [{ name: 'Main', items: [] }], current: 0 };
        fs.writeFileSync(this.file, JSON.stringify(initial), 'utf8');
      }
    } catch (e) {
      this.log('quicktodo: could not create store', e && e.message);
    }
  }

  watch() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      this.watcher = fs.watch(this.dir, (ev, name) => {
        if (!name || name.toLowerCase() === 'todos.json') { clearTimeout(this.readTimer); this.readTimer = setTimeout(() => this.read(), 120); }
      });
      this.watcher.on('error', () => { this.watcher = null; setTimeout(() => this.watch(), 5000); });
    } catch {
      setTimeout(() => { this.ensureFile(); this.read(); this.watch(); }, 15000);
    }
  }

  readRaw() {
    const raw = fs.readFileSync(this.file, 'utf8');
    return JSON.parse(raw.replace(/^﻿/, ''));
  }

  datesMap() { return this.meta ? this.meta.data.dates : null; }
  detailsMap() { return this.meta ? this.meta.data.details : null; }
  wontDoMap() { return this.meta ? this.meta.data.wontDo : null; }
  metaMaps() { return this.meta ? { dates: this.meta.data.dates, details: this.meta.data.details, wontDo: this.meta.data.wontDo } : null; }

  syncMetaFromDisk(norm) {
    const dates = this.datesMap();
    const details = this.detailsMap();
    const wontDo = this.wontDoMap();
    if (!dates || !details || !norm || !Array.isArray(norm.lists)) return;
    let changed = false;
    for (const l of norm.lists) {
      for (const it of l.items) {
        const k = metaKey(l.name, it.text);
        if (it.due && dates[k] !== it.due) { dates[k] = it.due; changed = true; }
        if (it.note || (it.subtasks && it.subtasks.length)) {
          const next = {};
          if (it.note) next.note = it.note;
          if (it.subtasks && it.subtasks.length) next.subtasks = it.subtasks;
          if (JSON.stringify(details[k]) !== JSON.stringify(next)) { details[k] = next; changed = true; }
        }
        if (wontDo) {
          if (it.wontDo && !wontDo[k]) { wontDo[k] = true; changed = true; }
          else if (it.done && wontDo[k] && !l.items.some((x) => x.text === it.text && x.wontDo)) {
            delete wontDo[k];
            changed = true;
          }
        }
      }
    }
    if (changed) this.meta.save(400);
  }

  read(attempt = 0) {
    let d;
    try { d = this.readRaw(); } catch (e) {
      if (e.code === 'ENOENT') { this.disk = { found: false, lists: [], current: 0 }; this.emit(); return; }
      if (attempt < 4) setTimeout(() => this.read(attempt + 1), 150); // caught mid-write
      return;
    }
    const norm = normalize(d, this.metaMaps());
    this.syncMetaFromDisk(norm);
    this.disk = { found: true, ...norm };
    this.emit();
  }

  emit() {
    const view = this.pending.length ? { found: this.disk.found, ...normalize(applyOps(structuredClone(this.disk), this.pending), this.metaMaps()) } : this.disk;
    const same = JSON.stringify(view) === JSON.stringify(this.state);
    this.state = view;
    if (!same) this.onChange(view);
  }

  /** Queue an optimistic edit. Item edits guard against QuickTodo changing the source first. */
  op(o) {
    if (!o || !this.disk.found) return false;
    if (o.kind === 'move') {
      const source = this.state.lists.find((l) => l.name === o.listName);
      const target = this.state.lists.find((l) => l.name === o.targetList);
      const itemIndex = Number(o.itemIndex);
      const text = String(o.text || '');
      const newText = String(o.newText || text).trim();
      if (!source || !target || source === target || !newText
        || /[\r\n]/.test(newText) || !Number.isInteger(itemIndex) || itemIndex < 0
        || !source.items[itemIndex] || source.items[itemIndex].text !== text
        || source.items[itemIndex].done !== !!o.done
        || (o.wontDo !== undefined && !!source.items[itemIndex].wontDo !== !!o.wontDo)
        || target.items.some((it) => it.text === newText)) return false;
      const hasDue = Object.prototype.hasOwnProperty.call(o, 'due');
      const due = hasDue ? cleanDue(o.due) : undefined;
      if (hasDue && o.due != null && o.due !== '' && !due) return false;
      const srcWontDo = !!source.items[itemIndex].wontDo;
      const op = { kind: 'move', listName: source.name, targetList: target.name, itemIndex,
        text, done: !!o.done, wontDo: srcWontDo, newText };
      if (hasDue) op.due = due;
      this.pending.push(op);
      const dates = this.datesMap();
      const details = this.detailsMap();
      const wontDoMap = this.wontDoMap();
      if (dates) {
        const oldK = metaKey(source.name, text);
        const newK = metaKey(target.name, newText);
        const existing = dates[oldK] || source.items[itemIndex].due || null;
        delete dates[oldK];
        const nextDue = hasDue ? due : existing;
        if (nextDue) dates[newK] = nextDue;
        if (details && details[oldK]) { details[newK] = details[oldK]; delete details[oldK]; }
        if (wontDoMap) {
          if (srcWontDo) wontDoMap[newK] = true;
          if (wontDoMap[oldK] && !source.items.some((x, i) => i !== itemIndex && x.text === text && x.wontDo)) delete wontDoMap[oldK];
        }
        this.meta.save(240);
      }
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'create-list') {
      const name = String(o.listName || '').trim();
      if (!name || name.length > 60 || /[\r\n]/.test(name)) return false;
      if (this.state.lists.some((l) => l.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return false;
      this.pending.push({ kind: 'create-list', listName: name });
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'rename-list') {
      const oldName = String(o.listName || '');
      const name = String(o.newName || '').trim();
      if (!oldName || !name || name.length > 60 || /[\r\n]/.test(name)) return false;
      if (!this.state.lists.some((l) => l.name === oldName)
        || this.state.lists.some((l) => l.name !== oldName && l.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return false;
      if (name === oldName) return true;
      this.pending.push({ kind: 'rename-list', listName: oldName, newName: name });
      const dates = this.datesMap();
      const details = this.detailsMap();
      const wontDoMap = this.wontDoMap();
      if (dates) {
        const prefix = oldName + '\n';
        let changed = false;
        for (const map of [dates, details, wontDoMap]) {
          if (!map) continue;
          for (const k of Object.keys(map)) {
            if (k.startsWith(prefix)) {
              map[name + '\n' + k.slice(prefix.length)] = map[k];
              delete map[k];
              changed = true;
            }
          }
        }
        if (changed) this.meta.save(240);
      }
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'set-status') {
      const listName = String(o.listName || '');
      const list = this.state.lists.find((l) => l.name === listName) || this.state.lists[o.list | 0];
      const text = String(o.text || '');
      const nextStatus = o.status;
      if (!list || !text || !['open', 'done', 'wontdo'].includes(nextStatus)) return false;
      let itemIndex = Number(o.itemIndex);
      const matchItem = (it) => it && it.text === text
        && (o.done === undefined || !!it.done === !!o.done)
        && (o.wontDo === undefined || !!it.wontDo === !!o.wontDo);
      if (!Number.isInteger(itemIndex) || itemIndex < 0 || !matchItem(list.items[itemIndex])) {
        itemIndex = list.items.findIndex(matchItem);
      }
      if (itemIndex < 0) return false;
      const cur = list.items[itemIndex];
      const prevStatus = itemStatus(cur);
      if (prevStatus === nextStatus) return true;
      const snap = structuredClone(cur);
      const nextItem = { ...snap, done: nextStatus === 'done' };
      if (nextStatus === 'wontdo') nextItem.wontDo = true;
      else delete nextItem.wontDo;
      this.pending.push({
        kind: 'set-status', listName: list.name, list: o.list | 0, itemIndex,
        text, done: !!cur.done, wontDo: !!cur.wontDo, status: nextStatus,
      });
      const wontDoMap = this.wontDoMap();
      if (wontDoMap) {
        const k = metaKey(list.name, text);
        if (nextStatus === 'wontdo') {
          wontDoMap[k] = true;
          this.meta.save(240);
        } else if (wontDoMap[k] && !list.items.some((x, i) => i !== itemIndex && x.text === text && x.wontDo)) {
          delete wontDoMap[k];
          this.meta.save(240);
        }
      }
      if (this.onEvent) {
        try {
          if (prevStatus === 'done' && nextStatus !== 'done') this.onEvent({ kind: 'uncompleted', listName: list.name, item: snap });
          if (prevStatus === 'wontdo' && nextStatus !== 'wontdo') this.onEvent({ kind: 'unwontdo', listName: list.name, item: snap });
          if (nextStatus === 'done' && prevStatus !== 'done') this.onEvent({ kind: 'completed', listName: list.name, item: nextItem });
          if (nextStatus === 'wontdo' && prevStatus !== 'wontdo') this.onEvent({ kind: 'wontdo', listName: list.name, item: nextItem });
        } catch { /* */ }
      }
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'reorder') {
      const listName = String(o.listName || '');
      const list = this.state.lists.find((l) => l.name === listName);
      const fromIndex = Number(o.fromIndex);
      const toIndex = Number(o.toIndex);
      const text = String(o.text || '');
      const done = !!o.done;
      if (!list || !Number.isInteger(fromIndex) || !Number.isInteger(toIndex)
        || fromIndex < 0 || fromIndex >= list.items.length
        || toIndex < 0 || toIndex >= list.items.length
        || !list.items[fromIndex] || list.items[fromIndex].text !== text
        || list.items[fromIndex].done !== done
        || !!list.items[fromIndex].wontDo
        || list.items[toIndex].done !== done
        || !!list.items[toIndex].wontDo) return false;
      if (fromIndex === toIndex) return true;
      this.pending.push({ kind: 'reorder', listName, list: o.list | 0, fromIndex, toIndex, text, done });
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'set-order') {
      const listName = String(o.listName || '');
      const list = this.state.lists.find((l) => l.name === listName);
      const order = Array.isArray(o.order) ? o.order.map(Number) : null;
      if (!list || !order || !order.length) return false;
      const openIdx = list.items.map((it, i) => (!isClosed(it) ? i : -1)).filter((i) => i >= 0);
      if (order.length !== openIdx.length) return false;
      const openSet = new Set(openIdx);
      const seen = new Set();
      for (const i of order) {
        if (!Number.isInteger(i) || !openSet.has(i) || seen.has(i)) return false;
        seen.add(i);
      }
      this.pending.push({ kind: 'set-order', listName, list: o.list | 0, order });
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'set-details') {
      const text = String(o.text || '');
      const listName = String(o.listName || '');
      const itemIndex = Number(o.itemIndex);
      const list = this.state.lists.find((l) => l.name === listName);
      if (!list || !Number.isInteger(itemIndex) || itemIndex < 0
        || !list.items[itemIndex] || list.items[itemIndex].text !== text
        || list.items[itemIndex].done !== !!o.done
        || (o.wontDo !== undefined && !!list.items[itemIndex].wontDo !== !!o.wontDo)) return false;
      const cur = list.items[itemIndex];
      const hasNote = Object.prototype.hasOwnProperty.call(o, 'note');
      const hasSub = Object.prototype.hasOwnProperty.call(o, 'subtasks');
      if (!hasNote && !hasSub) return true;
      const note = hasNote ? cleanNote(o.note) : cleanNote(cur.note);
      const subtasks = hasSub ? cleanSubtasks(o.subtasks) : cleanSubtasks(cur.subtasks);
      const op = { kind: 'set-details', listName, list: o.list | 0, itemIndex, text, done: !!o.done, wontDo: !!cur.wontDo, note, subtasks };
      this.pending.push(op);
      const details = this.detailsMap();
      if (details) {
        const k = metaKey(listName, text);
        if (note || subtasks.length) {
          const entry = {};
          if (note) entry.note = note;
          if (subtasks.length) entry.subtasks = subtasks;
          details[k] = entry;
        } else {
          delete details[k];
        }
        this.meta.save(240);
      }
      if (this.onEvent && cur.done) {
        try { this.onEvent({ kind: 'updated-done', listName, oldText: text, item: { ...cur, note, subtasks } }); } catch { /* */ }
      } else if (this.onEvent && cur.wontDo) {
        try { this.onEvent({ kind: 'updated-wontdo', listName, oldText: text, item: { ...cur, note, subtasks } }); } catch { /* */ }
      }
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'set-due') {
      const text = String(o.text || '');
      const listName = String(o.listName || '');
      const itemIndex = Number(o.itemIndex);
      const list = this.state.lists.find((l) => l.name === listName);
      if (!list || !Number.isInteger(itemIndex) || itemIndex < 0
        || !list.items[itemIndex] || list.items[itemIndex].text !== text
        || list.items[itemIndex].done !== !!o.done
        || (o.wontDo !== undefined && !!list.items[itemIndex].wontDo !== !!o.wontDo)) return false;
      const due = cleanDue(o.due);
      if (o.due != null && o.due !== '' && !due) return false;
      if ((list.items[itemIndex].due || null) === due) return true;
      this.pending.push({ kind: 'set-due', listName, list: o.list | 0, itemIndex, text, done: !!o.done, wontDo: !!list.items[itemIndex].wontDo, due });
      const dates = this.datesMap();
      if (dates) {
        const k = metaKey(listName, text);
        if (due) dates[k] = due;
        else delete dates[k];
        this.meta.save(240);
      }
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (o.kind === 'edit') {
      const oldText = String(o.text || '');
      const newText = String(o.newText || '').trim();
      const listName = String(o.listName || '');
      const itemIndex = Number(o.itemIndex);
      const list = this.state.lists.find((l) => l.name === listName);
      if (!list || !Number.isInteger(itemIndex) || itemIndex < 0
        || !list.items[itemIndex] || list.items[itemIndex].text !== oldText
        || list.items[itemIndex].done !== !!o.done
        || (o.wontDo !== undefined && !!list.items[itemIndex].wontDo !== !!o.wontDo)
        || !newText || /[\r\n]/.test(newText)) return false;
      const hasDue = Object.prototype.hasOwnProperty.call(o, 'due');
      const due = hasDue ? cleanDue(o.due) : undefined;
      if (hasDue && o.due != null && o.due !== '' && !due) return false;
      if (oldText === newText && (!hasDue || (list.items[itemIndex].due || null) === due)) return true;
      const curWontDo = !!list.items[itemIndex].wontDo;
      const op = { kind: 'edit', listName, list: o.list | 0, itemIndex, text: oldText, done: !!o.done, wontDo: curWontDo, newText };
      if (hasDue) op.due = due;
      this.pending.push(op);
      const dates = this.datesMap();
      const details = this.detailsMap();
      const wontDoMap = this.wontDoMap();
      if (dates) {
        const oldK = metaKey(listName, oldText);
        const newK = metaKey(listName, newText);
        const existing = dates[oldK] || list.items[itemIndex].due || null;
        if (oldK !== newK) delete dates[oldK];
        const nextDue = hasDue ? due : existing;
        if (nextDue) dates[newK] = nextDue;
        else delete dates[newK];
        if (details && oldK !== newK && details[oldK]) {
          details[newK] = details[oldK];
          delete details[oldK];
        }
        if (wontDoMap && oldK !== newK) {
          if (curWontDo) wontDoMap[newK] = true;
          if (wontDoMap[oldK] && !list.items.some((x, i) => i !== itemIndex && x.text === oldText && x.wontDo)) delete wontDoMap[oldK];
        }
        this.meta.save(240);
      }
      if (this.onEvent && list.items[itemIndex].done) {
        try { this.onEvent({ kind: 'updated-done', listName, oldText, item: { ...list.items[itemIndex], text: newText, ...(hasDue ? { due } : {}) } }); } catch { /* */ }
      } else if (this.onEvent && curWontDo) {
        try { this.onEvent({ kind: 'updated-wontdo', listName, oldText, item: { ...list.items[itemIndex], text: newText, ...(hasDue ? { due } : {}) } }); } catch { /* */ }
      }
      this.emit();
      this.scheduleCommit(900);
      return true;
    }
    if (typeof o.text !== 'string' || !o.text.trim()) return false;
    if (!['add', 'toggle', 'delete'].includes(o.kind)) return false;
    const due = o.kind === 'add' ? cleanDue(o.due) : null;
    const note = o.kind === 'add' ? cleanNote(o.note) : '';
    const subtasks = o.kind === 'add' ? cleanSubtasks(o.subtasks) : [];
    const textVal = o.kind === 'add' ? o.text.trim() : o.text;
    const listNameVal = String(o.listName || '');
    // Capture full item snapshot (including due, note, subtasks) before toggle/delete mutates state
    if (this.onEvent && (o.kind === 'toggle' || o.kind === 'delete')) {
      const targetList = this.state.lists.find((x) => x.name === listNameVal) || this.state.lists[o.list | 0];
      if (targetList && Array.isArray(targetList.items)) {
        const matchDone = o.kind === 'toggle' ? !o.done : !!o.done;
        const found = targetList.items.find((x) => x && x.text === textVal && !!x.done === matchDone
          && (o.wontDo === undefined ? true : !!x.wontDo === !!o.wontDo));
        if (found) {
          const kind = o.kind === 'delete' ? 'deleted' : (o.done ? 'completed' : 'uncompleted');
          try { this.onEvent({ kind, listName: targetList.name, item: structuredClone(found) }); } catch { /* */ }
        }
      }
    }
    const queued = { kind: o.kind, list: o.list | 0, listName: listNameVal, text: textVal, done: !!o.done };
    if (o.wontDo !== undefined) queued.wontDo = !!o.wontDo;
    if (due) queued.due = due;
    if (note) queued.note = note;
    if (subtasks.length) queued.subtasks = subtasks;
    this.pending.push(queued);
    const dates = this.datesMap();
    const details = this.detailsMap();
    const wontDoMap = this.wontDoMap();
    if (dates) {
      const targetList = this.state.lists.find((x) => x.name === listNameVal) || this.state.lists[o.list | 0];
      const ln = (targetList && targetList.name) || listNameVal;
      const k = metaKey(ln, textVal);
      if (o.kind === 'add') {
        let dirty = false;
        if (due) { dates[k] = due; dirty = true; }
        else if (dates[k]) { delete dates[k]; dirty = true; }
        if (details) {
          if (note || subtasks.length) {
            const entry = {};
            if (note) entry.note = note;
            if (subtasks.length) entry.subtasks = subtasks;
            details[k] = entry;
            dirty = true;
          } else if (details[k]) {
            delete details[k];
            dirty = true;
          }
        }
        if (dirty) this.meta.save(240);
      } else if (o.kind === 'delete') {
        const remaining = targetList ? targetList.items.filter((x) => x.text === textVal).length : 0;
        if (remaining <= 1) {
          let dirty = false;
          if (dates[k]) { delete dates[k]; dirty = true; }
          if (details && details[k]) { delete details[k]; dirty = true; }
          if (wontDoMap && wontDoMap[k]) { delete wontDoMap[k]; dirty = true; }
          if (dirty) this.meta.save(240);
        } else if (wontDoMap && wontDoMap[k] && o.wontDo) {
          const otherWontDo = targetList.items.filter((x) => x.text === textVal && x.wontDo).length;
          if (otherWontDo <= 1) { delete wontDoMap[k]; this.meta.save(240); }
        }
      }
    }
    this.emit();
    this.scheduleCommit(900);
    return true;
  }

  scheduleCommit(ms) {
    clearTimeout(this.commitTimer);
    this.commitTimer = setTimeout(() => this.commit(), ms);
  }

  /** Commit soon (e.g. the panel just closed — you're likely about to press Alt+Q). */
  flushSoon() { if (this.pending.length) this.scheduleCommit(350); }

  /** Resolves once every edit so far is in QuickTodo (and it's running again, if it was). */
  commit() {
    clearTimeout(this.commitTimer);
    if (this.running) return this.running.then(() => this.commit());
    if (!this.pending.length) return Promise.resolve();
    this.running = this.doCommit().finally(() => { this.running = null; });
    return this.running;
  }

  async doCommit() {
    let ops = [];
    try {
      const qt = this.native.findQuickTodo();
      if (qt && qt.foreground && qt.visible) { this.scheduleCommit(1200); return; } // you're in QuickTodo right now
      // whatever you're working in keeps focus — a freshly started QuickTodo may grab it, invisibly
      const fgBefore = this.native.foregroundWindow();
      const keepFocus = fgBefore && (!qt || this.native.windowPid(fgBefore) !== qt.pid) ? fgBefore : null;
      if (qt) {
        this.exe = qt.exe || this.exe;
        this.native.flushQuickTodo(qt); // its in-memory lists → disk
        this.native.quitQuickTodo(qt);
        for (let i = 0; i < 60 && alive(qt.pid); i++) await delay(50);
        if (alive(qt.pid)) { try { process.kill(qt.pid); } catch { /* gone */ } for (let i = 0; i < 20 && alive(qt.pid); i++) await delay(50); }
      }
      ops = this.pending.splice(0);
      const d = this.readRaw();
      applyOps(d, ops);
      try { fs.copyFileSync(this.file, this.file + '.bak'); } catch { /* first save */ }
      const tmp = this.file + '.loom.tmp';
      fs.writeFileSync(tmp, JSON.stringify(d), 'utf8');
      fs.renameSync(tmp, this.file);
      this.disk = { found: true, ...normalize(d, this.metaMaps()) };
      this.emit();
      if (qt && this.exe) {
        const child = spawn(this.exe, ['--hidden'], { cwd: path.dirname(this.exe), detached: true, stdio: 'ignore', windowsHide: false });
        child.unref();
        // ready once its message window exists (Alt+Q is registered right after)
        let fresh = null;
        for (let i = 0; i < 60 && !(fresh = this.native.findQuickTodo()); i++) await delay(50);
        // it may take focus a moment after its window exists: hand it back whenever it does
        for (let i = 0; i < 16; i++) {
          const now = this.native.findQuickTodo();
          if (now && now.foreground && !now.visible && keepFocus) { this.native.forceForeground(keepFocus); this.log('quicktodo: handed focus back'); }
          await delay(60);
        }
      }
      this.log('quicktodo: committed', ops.length, 'edit(s)', qt ? '(restarted QuickTodo)' : '(QuickTodo not running)');
    } catch (e) {
      this.log('quicktodo: commit failed', e && e.message);
      if (ops.length) this.pending.unshift(...ops);
      this.scheduleCommit(3000);
    }
  }

  stop() {
    clearTimeout(this.readTimer);
    try { this.watcher && this.watcher.close(); } catch { /* ignore */ }
    if (this.meta) this.meta.flush();
  }
}

function normalize(d, meta = null) {
  const dates = meta && meta.dates ? meta.dates : null;
  const details = meta && meta.details ? meta.details : null;
  const wontDoMap = meta && meta.wontDo ? meta.wontDo : null;
  const lists = (Array.isArray(d && d.lists) ? d.lists : []).map((l) => {
    const name = String((l && l.name) || 'List');
    const rawItems = (Array.isArray(l && l.items) ? l.items : [])
      .filter((it) => it && typeof it.text === 'string' && it.text.trim());
    const explicitWontDoTexts = new Set(rawItems.filter((it) => !it.done && it.wontDo === true).map((it) => it.text));
    const items = rawItems.map((it) => {
        const k = metaKey(name, it.text);
        const directDue = cleanDue(it.due);
        const fallbackDue = !directDue && dates ? cleanDue(dates[k]) : null;
        const due = directDue || fallbackDue;
        const det = details && details[k] && typeof details[k] === 'object' ? details[k] : null;
        const directNote = cleanNote(it.note);
        const note = directNote || (det ? cleanNote(det.note) : '');
        const directSub = cleanSubtasks(it.subtasks);
        const subtasks = directSub.length ? directSub : (det ? cleanSubtasks(det.subtasks) : []);
        const done = !!it.done;
        const hasWontDo = Object.prototype.hasOwnProperty.call(it, 'wontDo');
        const allowFallback = !explicitWontDoTexts.has(it.text);
        const wontDo = done ? false : (hasWontDo ? !!it.wontDo : (allowFallback && !!(wontDoMap && wontDoMap[k])));
        const out = { text: it.text, done };
        if (wontDo) out.wontDo = true;
        if (due) out.due = due;
        if (note) out.note = note;
        if (subtasks.length) out.subtasks = subtasks;
        return out;
      });
    return { name, items };
  });
  const current = Math.max(0, Math.min(lists.length - 1, Number(d && d.current) || 0));
  return { lists, current };
}

// Applies sidebar edits to QuickTodo's own data shape (unknown fields are kept untouched).
function applyOps(d, ops) {
  if (!d || !Array.isArray(d.lists)) return d;
  const matchesState = (it, o) => it && it.text === o.text && !!it.done === !!o.done
    && (o.wontDo === undefined || !!it.wontDo === !!o.wontDo);
  for (const o of ops) {
    if (o.kind === 'create-list') {
      if (!d.lists.some((l) => l && String(l.name).toLocaleLowerCase() === o.listName.toLocaleLowerCase())) {
        d.lists.push({ name: o.listName, items: [] });
        d.current = d.lists.length - 1;
      }
      continue;
    }
    if (o.kind === 'rename-list') {
      const l = d.lists.find((x) => x && x.name === o.listName);
      if (l && !d.lists.some((x) => x !== l && x && String(x.name).toLocaleLowerCase() === o.newName.toLocaleLowerCase())) {
        l.name = o.newName;
      }
      continue;
    }
    if (o.kind === 'move') {
      const source = d.lists.find((x) => x && x.name === o.listName);
      const target = d.lists.find((x) => x && x.name === o.targetList);
      if (!source || !target || source === target || !Array.isArray(source.items)) continue;
      if (!Array.isArray(target.items)) target.items = [];
      if (target.items.some((it) => it && it.text === o.newText)) continue;
      let index = o.itemIndex;
      if (!matchesState(source.items[index], o)) {
        const found = source.items.map((it, i) => matchesState(it, o) ? i : -1).filter((i) => i >= 0);
        index = found.length === 1 ? found[0] : -1;
      }
      if (index < 0) continue;
      const [item] = source.items.splice(index, 1);
      item.text = o.newText;
      if (Object.prototype.hasOwnProperty.call(o, 'due')) {
        if (o.due) item.due = o.due;
        else delete item.due;
      }
      if (isClosed(item)) target.items.push(item);
      else target.items.unshift(item);
      target.items = partitionItems(target.items);
      continue;
    }
    let l = d.lists[o.list];
    if (!l || (o.listName && l.name !== o.listName)) l = d.lists.find((x) => x && x.name === o.listName) || l;
    if (!l || ((o.kind === 'edit' || o.kind === 'set-due' || o.kind === 'set-details' || o.kind === 'set-status' || o.kind === 'reorder' || o.kind === 'set-order') && l.name !== o.listName)) continue;
    if (!Array.isArray(l.items)) l.items = [];
    if (o.kind === 'add') {
      const item = { text: o.text, done: false };
      if (o.due) item.due = o.due;
      if (o.note) item.note = o.note;
      if (o.subtasks && o.subtasks.length) item.subtasks = o.subtasks;
      l.items.unshift(item); // QuickTodo adds at the top too
    } else if (o.kind === 'set-status') {
      let index = o.itemIndex;
      if (!matchesState(l.items[index], o)) {
        const found = l.items.map((it, i) => matchesState(it, o) ? i : -1).filter((i) => i >= 0);
        index = found.length === 1 ? found[0] : -1;
      }
      if (index >= 0) {
        const it = l.items[index];
        if (o.status === 'done') {
          it.done = true;
          delete it.wontDo;
        } else if (o.status === 'wontdo') {
          it.done = false;
          it.wontDo = true;
        } else {
          it.done = false;
          delete it.wontDo;
        }
        l.items = partitionItems(l.items);
      }
    } else if (o.kind === 'reorder') {
      const matches = (it) => it && it.text === o.text && !!it.done === o.done && !it.wontDo;
      let index = o.fromIndex;
      if (!matches(l.items[index])) {
        const found = l.items.map((it, i) => matches(it) ? i : -1).filter((i) => i >= 0);
        index = found.length === 1 ? found[0] : -1;
      }
      if (index >= 0 && index < l.items.length) {
        const [item] = l.items.splice(index, 1);
        const target = Math.max(0, Math.min(l.items.length, o.toIndex));
        l.items.splice(target, 0, item);
        l.items = partitionItems(l.items);
      }
    } else if (o.kind === 'set-order') {
      const openCount = l.items.filter((x) => x && !isClosed(x)).length;
      if (Array.isArray(o.order) && o.order.length === openCount && o.order.every((i) => l.items[i] && !isClosed(l.items[i]))) {
        const orderedOpen = o.order.map((i) => l.items[i]);
        const closedItems = l.items.filter((x) => x && isClosed(x));
        l.items = [...orderedOpen, ...closedItems];
      }
    } else if (o.kind === 'set-details') {
      let index = o.itemIndex;
      if (!matchesState(l.items[index], o)) {
        const found = l.items.map((it, i) => matchesState(it, o) ? i : -1).filter((i) => i >= 0);
        index = found.length === 1 ? found[0] : -1;
      }
      if (index >= 0) {
        const note = cleanNote(o.note);
        const subtasks = cleanSubtasks(o.subtasks);
        if (note) l.items[index].note = note; else delete l.items[index].note;
        if (subtasks.length) l.items[index].subtasks = subtasks; else delete l.items[index].subtasks;
      }
    } else if (o.kind === 'set-due') {
      let index = o.itemIndex;
      if (!matchesState(l.items[index], o)) {
        const found = l.items.map((it, i) => matchesState(it, o) ? i : -1).filter((i) => i >= 0);
        index = found.length === 1 ? found[0] : -1;
      }
      if (index >= 0) {
        if (o.due) l.items[index].due = o.due;
        else delete l.items[index].due;
      }
    } else if (o.kind === 'edit') {
      // QuickTodo can save/reorder between the optimistic update and commit. If the
      // index moved, only fall back when the original item is unambiguous.
      let index = o.itemIndex;
      if (!matchesState(l.items[index], o)) {
        const found = l.items.map((it, i) => matchesState(it, o) ? i : -1).filter((i) => i >= 0);
        index = found.length === 1 ? found[0] : -1;
      }
      if (index >= 0) {
        l.items[index].text = o.newText;
        if (Object.prototype.hasOwnProperty.call(o, 'due')) {
          if (o.due) l.items[index].due = o.due;
          else delete l.items[index].due;
        }
      }
    } else if (o.kind === 'toggle') {
      const it = l.items.find((x) => x && x.text === o.text && !!x.done === !o.done && !x.wontDo);
      if (it) {
        it.done = o.done;
        delete it.wontDo;
      }
      // QuickTodo keeps open items above closed ones
      l.items = partitionItems(l.items);
    } else if (o.kind === 'delete') {
      const i = l.items.findIndex((x) => matchesState(x, o));
      if (i >= 0) l.items.splice(i, 1);
    }
  }
  return d;
}

module.exports = { QuickTodo };
