// Daily productivity log exporter (.md):
// Tracks tasks completed and deleted during the day (preserving notes, subtasks, and deadlines),
// combines them with live overdue/open tasks and focus sessions, and writes a clean, structured
// Markdown file (YAML frontmatter + sections) designed for AI journaling and productivity review.
const fs = require('fs');
const path = require('path');
const { JsonFile } = require('./store');

const pad = (n) => String(n).padStart(2, '0');
const DAY_MS = 86400000;
const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DUE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;

function localDay(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function localIso(ts = Date.now()) {
  const d = new Date(ts);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const ah = pad(Math.floor(Math.abs(off) / 60));
  const am = pad(Math.abs(off) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${ah}:${am}`;
}

function fmtClock(ts, hour12 = false) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  const m = pad(d.getMinutes());
  if (hour12) {
    const ap = h >= 12 ? 'PM' : 'AM';
    return `${h % 12 || 12}:${m} ${ap}`;
  }
  return `${pad(h)}:${m}`;
}

function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
}

function parseDue(due) {
  if (!due || typeof due !== 'string') return null;
  const m = DUE_RE.exec(due.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]) - 1, da = Number(m[3]);
  const base = new Date(y, mo, da);
  if (base.getFullYear() !== y || base.getMonth() !== mo || base.getDate() !== da) return null;
  const hasTime = m[4] != null;
  const h = hasTime ? Number(m[4]) : 0;
  const mi = hasTime ? Number(m[5]) : 0;
  const dt = hasTime ? new Date(y, mo, da, h, mi, 0, 0) : base;
  return {
    day: `${m[1]}-${m[2]}-${m[3]}`,
    time: hasTime ? `${m[4]}:${m[5]}` : '',
    hasTime,
    dayStartMs: base.getTime(),
    timestamp: dt.getTime(),
  };
}

function cloneSubtasks(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((s) => s && typeof s.text === 'string' && s.text.trim())
    .map((s) => ({ id: String(s.id || ''), text: s.text.trim(), done: !!s.done }));
}

function snapshotItem(listName, item, extra = {}) {
  return {
    listName: String(listName || 'Main'),
    text: String((item && item.text) || '').trim(),
    due: (item && item.due) || null,
    note: String((item && item.note) || '').trim(),
    subtasks: cloneSubtasks(item && item.subtasks),
    at: Date.now(),
    ...extra,
  };
}

function parseScheduleMins(timeStr) {
  const m = TIME_RE.exec(String(timeStr || '').trim());
  if (!m) return 23 * 60;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return 23 * 60;
  return h * 60 + mi;
}

class DailyExport {
  constructor({ file, defaultFolder, getTodo, getFocus, getSettings, onExport = () => {}, log = () => {} }) {
    this.store = new JsonFile(file, { days: {}, lastAutoExportDay: null, lastExport: null });
    const d = this.store.data;
    if (!d.days || typeof d.days !== 'object') d.days = {};
    this.defaultFolder = defaultFolder;
    this.getTodo = getTodo;
    this.getFocus = getFocus || (() => ({ tasks: [], sessions: [] }));
    this.getSettings = getSettings || (() => ({}));
    this.onExport = onExport;
    this.log = log;
    this.timer = null;
    this._prune();
  }

  _bucket(day = localDay()) {
    const days = this.store.data.days;
    if (!days[day] || typeof days[day] !== 'object') days[day] = { completed: [], wontDo: [], deleted: [] };
    if (!Array.isArray(days[day].completed)) days[day].completed = [];
    if (!Array.isArray(days[day].wontDo)) days[day].wontDo = [];
    if (!Array.isArray(days[day].deleted)) days[day].deleted = [];
    return days[day];
  }

  _prune() {
    const days = this.store.data.days;
    const keys = Object.keys(days).sort();
    if (keys.length <= 45) return;
    for (const k of keys.slice(0, keys.length - 45)) delete days[k];
    this.store.save(400);
  }

  /** Record Todo activity (completions, uncompletions, deletions, edits) for today's log. */
  recordEvent(ev) {
    if (!ev || !ev.item || !ev.item.text) return;
    const day = localDay();
    const b = this._bucket(day);
    const listName = String(ev.listName || 'Main');
    const text = String(ev.item.text || '').trim();
    if (!text) return;

    if (ev.kind === 'completed') {
      const snap = snapshotItem(listName, ev.item);
      const idx = b.completed.findIndex((x) => x.listName === listName && x.text === text);
      if (idx >= 0) b.completed[idx] = snap;
      else b.completed.push(snap);
      this.store.save(240);
    } else if (ev.kind === 'uncompleted') {
      const before = b.completed.length;
      b.completed = b.completed.filter((x) => !(x.listName === listName && x.text === text));
      if (b.completed.length !== before) this.store.save(240);
    } else if (ev.kind === 'wontdo') {
      const snap = snapshotItem(listName, ev.item);
      const idx = b.wontDo.findIndex((x) => x.listName === listName && x.text === text);
      if (idx >= 0) b.wontDo[idx] = snap;
      else b.wontDo.push(snap);
      this.store.save(240);
    } else if (ev.kind === 'unwontdo') {
      const before = b.wontDo.length;
      b.wontDo = b.wontDo.filter((x) => !(x.listName === listName && x.text === text));
      if (b.wontDo.length !== before) this.store.save(240);
    } else if (ev.kind === 'deleted') {
      const snap = snapshotItem(listName, ev.item, { wasDone: !!ev.item.done, wasWontDo: !!ev.item.wontDo });
      b.deleted.push(snap);
      this.store.save(240);
    } else if (ev.kind === 'updated-done') {
      const oldText = String(ev.oldText || text).trim();
      const idx = b.completed.findIndex((x) => x.listName === listName && x.text === oldText);
      if (idx >= 0) {
        b.completed[idx] = { ...b.completed[idx], ...snapshotItem(listName, ev.item), at: b.completed[idx].at };
        this.store.save(240);
      }
    } else if (ev.kind === 'updated-wontdo') {
      const oldText = String(ev.oldText || text).trim();
      const idx = b.wontDo.findIndex((x) => x.listName === listName && x.text === oldText);
      if (idx >= 0) {
        b.wontDo[idx] = { ...b.wontDo[idx], ...snapshotItem(listName, ev.item), at: b.wontDo[idx].at };
        this.store.save(240);
      }
    }
  }

  targetFolder() {
    const cfg = (this.getSettings() && this.getSettings().dailyExport) || {};
    const custom = String(cfg.folder || '').trim();
    return custom || this.defaultFolder;
  }

  /** Build AI-ready Markdown summarizing all task and focus activity for `day`. */
  buildMarkdown(day = localDay(), now = Date.now()) {
    const settings = this.getSettings() || {};
    const hour12 = !!settings.hour12;
    const todo = this.getTodo() || { lists: [] };
    const focus = this.getFocus() || { tasks: [], sessions: [] };
    const lists = Array.isArray(todo.lists) ? todo.lists : [];

    const nowDate = new Date(now);
    const [y, m, d] = day.split('-').map(Number);
    const dayDate = new Date(y, m - 1, d);
    const dayStartMs = dayDate.getTime();
    const weekday = DOW_LONG[dayDate.getDay()];
    const prettyDate = `${weekday}, ${MON_SHORT[dayDate.getMonth()]} ${dayDate.getDate()}, ${dayDate.getFullYear()}`;

    // Gather logged completions, won't-do items & deletions for this day
    const bucket = (this.store.data.days && this.store.data.days[day]) || { completed: [], wontDo: [], deleted: [] };
    const prevCompletedKeys = new Set();
    const prevWontDoKeys = new Set();
    for (const [k, v] of Object.entries(this.store.data.days || {})) {
      if (k >= day || !v) continue;
      if (Array.isArray(v.completed)) {
        for (const c of v.completed) prevCompletedKeys.add(`${c.listName}\n${c.text}`);
      }
      if (Array.isArray(v.wontDo)) {
        for (const w of v.wontDo) prevWontDoKeys.add(`${w.listName}\n${w.text}`);
      }
    }

    // Build lookup of live done & won't-do items to keep notes/subtasks fresh & include any not yet logged
    const completedMap = new Map();
    for (const c of bucket.completed || []) {
      completedMap.set(`${c.listName}\n${c.text}`, { ...c });
    }
    const wontDoMap = new Map();
    for (const w of bucket.wontDo || []) {
      wontDoMap.set(`${w.listName}\n${w.text}`, { ...w });
    }
    const overdue = [];
    const openToday = [];
    const upcoming = [];

    for (const list of lists) {
      const listName = String((list && list.name) || 'Main');
      for (const it of (list && list.items) || []) {
        if (!it || !it.text) continue;
        const key = `${listName}\n${it.text}`;
        if (it.done) {
          const existing = completedMap.get(key);
          if (existing) {
            // Merge latest notes/subtasks/due while preserving original completion time
            completedMap.set(key, { ...existing, due: it.due || existing.due, note: it.note || existing.note, subtasks: cloneSubtasks(it.subtasks).length ? cloneSubtasks(it.subtasks) : existing.subtasks });
          } else if (!prevCompletedKeys.has(key)) {
            const p = parseDue(it.due);
            // Include live done tasks that aren't from an earlier logged day (and either undated or due <= today)
            if (!p || p.day <= day) {
              completedMap.set(key, snapshotItem(listName, it, { at: null }));
            }
          }
          continue;
        }
        if (it.wontDo) {
          const existing = wontDoMap.get(key);
          if (existing) {
            wontDoMap.set(key, { ...existing, due: it.due || existing.due, note: it.note || existing.note, subtasks: cloneSubtasks(it.subtasks).length ? cloneSubtasks(it.subtasks) : existing.subtasks });
          } else if (!prevWontDoKeys.has(key)) {
            const p = parseDue(it.due);
            if (!p || p.day <= day) {
              wontDoMap.set(key, snapshotItem(listName, it, { at: null }));
            }
          }
          continue;
        }
        const snap = snapshotItem(listName, it, { at: null });
        const p = parseDue(it.due);
        if (!p) {
          upcoming.push({ ...snap, sortKey: Infinity });
        } else {
          const isOverdue = p.hasTime ? p.timestamp < now : p.day < day;
          if (isOverdue) {
            const diffDays = Math.round((dayStartMs - p.dayStartMs) / DAY_MS);
            let age = '';
            if (diffDays === 0 && p.hasTime) {
              const mins = Math.max(1, Math.round((now - p.timestamp) / 60000));
              age = mins < 60 ? `${mins}m overdue` : `${Math.floor(mins / 60)}h ${mins % 60}m overdue`;
            } else if (diffDays === 1) {
              age = '1d overdue';
            } else {
              age = `${diffDays}d overdue`;
            }
            overdue.push({ ...snap, age, sortKey: p.hasTime ? p.timestamp : p.dayStartMs });
          } else if (p.day === day) {
            openToday.push({ ...snap, sortKey: p.hasTime ? p.timestamp : dayStartMs + DAY_MS });
          } else {
            upcoming.push({ ...snap, sortKey: p.hasTime ? p.timestamp : p.dayStartMs });
          }
        }
      }
    }

    const completed = [...completedMap.values()].sort((a, b) => (a.at || 0) - (b.at || 0));
    const wontDo = [...wontDoMap.values()].sort((a, b) => (a.at || 0) - (b.at || 0));
    const deleted = (bucket.deleted || []).slice().sort((a, b) => (a.at || 0) - (b.at || 0));
    overdue.sort((a, b) => a.sortKey - b.sortKey);
    openToday.sort((a, b) => a.sortKey - b.sortKey);
    upcoming.sort((a, b) => a.sortKey - b.sortKey);

    // Focus time logged on this day
    const taskMap = new Map((focus.tasks || []).map((t) => [t.id, t]));
    const focusByTask = new Map();
    let totalFocusSec = 0;
    let totalSessions = 0;
    for (const s of focus.sessions || []) {
      if (!s || s.day !== day) continue;
      const sec = Number(s.seconds) || 0;
      if (sec <= 0) continue;
      totalFocusSec += sec;
      totalSessions++;
      const prev = focusByTask.get(s.taskId) || { seconds: 0, count: 0 };
      prev.seconds += sec;
      prev.count++;
      focusByTask.set(s.taskId, prev);
    }
    const focusRows = [...focusByTask.entries()]
      .map(([id, v]) => {
        const t = taskMap.get(id);
        return { name: t ? t.text : 'Focus task', listName: t ? t.listName : '', seconds: v.seconds, count: v.count };
      })
      .sort((a, b) => b.seconds - a.seconds);

    // Count subtasks across today's core sections (completed + openToday + overdue)
    let subDone = 0;
    let subTotal = 0;
    for (const arr of [completed, openToday, overdue]) {
      for (const it of arr) {
        for (const s of it.subtasks || []) {
          subTotal++;
          if (s.done) subDone++;
        }
      }
    }

    const fmtDueTag = (due) => {
      const p = parseDue(due);
      if (!p) return '';
      if (!p.hasTime) return p.day;
      return `${p.day} ${fmtClock(p.timestamp, hour12)}`;
    };

    const renderTask = (it, { check = '[ ]', strike = false, meta = [] } = {}) => {
      const title = strike ? `~~${it.text}~~` : `**${it.text}**`;
      const tags = [`List: ${it.listName}`];
      if (it.due) tags.push(`Due: ${fmtDueTag(it.due)}`);
      for (const m of meta) if (m) tags.push(m);
      const tagStr = tags.map((t) => `\`${t}\``).join(' ');
      const lines = [`- ${check ? check + ' ' : ''}${title} — ${tagStr}`];
      if (it.subtasks && it.subtasks.length) {
        const doneN = it.subtasks.filter((s) => s.done).length;
        lines.push(`  - Subtasks (${doneN}/${it.subtasks.length}):`);
        for (const s of it.subtasks) {
          lines.push(`    - [${s.done ? 'x' : ' '}] ${s.text}`);
        }
      }
      if (it.note) {
        lines.push('  - Notes:');
        for (const nl of it.note.split('\n')) {
          lines.push(nl.trim() ? `    > ${nl}` : '    >');
        }
      }
      return lines.join('\n');
    };

    const focusMinutes = Math.round(totalFocusSec / 60);
    const out = [
      '---',
      'type: daily-productivity-log',
      `date: ${day}`,
      `weekday: ${weekday}`,
      `exported_at: ${localIso(now)}`,
      'summary:',
      `  completed: ${completed.length}`,
      `  wont_do: ${wontDo.length}`,
      `  open_today: ${openToday.length}`,
      `  overdue: ${overdue.length}`,
      `  deleted: ${deleted.length}`,
      `  subtasks_completed: ${subDone}`,
      `  subtasks_total: ${subTotal}`,
      `  focus_minutes: ${focusMinutes}`,
      '---',
      '',
      `# Daily Productivity Log — ${prettyDate}`,
      '',
      '## Summary',
      `- **Completed:** ${completed.length}`,
      `- **Won't do:** ${wontDo.length}`,
      `- **Overdue:** ${overdue.length}`,
      `- **Still open (today):** ${openToday.length}`,
      `- **Deleted today:** ${deleted.length}`,
      ...(subTotal > 0 ? [`- **Subtasks:** ${subDone}/${subTotal} completed`] : []),
      ...(totalFocusSec > 0 ? [`- **Focus time:** ${fmtDuration(totalFocusSec)} (${totalSessions} session${totalSessions === 1 ? '' : 's'})`] : []),
      '',
      '## Completed',
      ...(completed.length
        ? completed.map((it) => renderTask(it, { check: '[x]', meta: [it.at ? `Completed: ${fmtClock(it.at, hour12)}` : null] }))
        : ['_No tasks completed._']),
      '',
      "## Won't Do",
      ...(wontDo.length
        ? wontDo.map((it) => renderTask(it, { check: '[-]', meta: [it.at ? `Won't do: ${fmtClock(it.at, hour12)}` : null] }))
        : ["_No tasks marked won't do._"]),
      '',
      '## Overdue',
      ...(overdue.length
        ? overdue.map((it) => renderTask(it, { check: '[ ]', meta: [it.age] }))
        : ['_No overdue tasks._']),
      '',
      '## Still Open (Today)',
      ...(openToday.length
        ? openToday.map((it) => renderTask(it, { check: '[ ]' }))
        : ['_No remaining open tasks due today._']),
      '',
      '## Deleted Today',
      ...(deleted.length
        ? deleted.map((it) => renderTask(it, {
            check: '',
            strike: true,
            meta: [
              `Was: ${it.wasDone ? 'Done' : it.wasWontDo ? "Won't Do" : 'Open'}`,
              it.at ? `Deleted: ${fmtClock(it.at, hour12)}` : null,
            ],
          }))
        : ['_No tasks deleted today._']),
    ];

    if (focusRows.length) {
      out.push('', '## Focus Time');
      out.push(`Total: **${fmtDuration(totalFocusSec)}** across ${totalSessions} session${totalSessions === 1 ? '' : 's'}.`, '');
      for (const r of focusRows) {
        out.push(`- **${r.name}**${r.listName ? ` (\`${r.listName}\`)` : ''} — ${fmtDuration(r.seconds)} (${r.count} session${r.count === 1 ? '' : 's'})`);
      }
    }

    if (upcoming.length) {
      out.push('', '## Upcoming & Backlog');
      for (const it of upcoming) {
        out.push(renderTask(it, { check: '[ ]' }));
      }
    }

    out.push('');
    return {
      markdown: out.join('\n'),
      counts: {
        completed: completed.length,
        wontDo: wontDo.length,
        overdue: overdue.length,
        openToday: openToday.length,
        deleted: deleted.length,
        focusMinutes,
      },
    };
  }

  /** Write `<targetFolder>/<YYYY-MM-DD>.md` atomically. */
  exportDay({ day = localDay(), auto = false } = {}) {
    const folder = this.targetFolder();
    fs.mkdirSync(folder, { recursive: true });
    const { markdown, counts } = this.buildMarkdown(day, Date.now());
    const fileName = `${day}.md`;
    const filePath = path.join(folder, fileName);
    const tmp = filePath + '.loom.tmp';
    fs.writeFileSync(tmp, markdown, 'utf8');
    fs.renameSync(tmp, filePath);
    if (auto) this.store.data.lastAutoExportDay = day;
    this.store.data.lastExport = { day, filePath, at: Date.now(), auto: !!auto };
    this.store.save(120);
    this.log('daily-export:', auto ? 'auto' : 'manual', filePath, counts);
    try { this.onExport({ ok: true, day, fileName, filePath, folder, counts, auto: !!auto }); } catch { /* */ }
    return { ok: true, day, fileName, filePath, folder, counts };
  }

  checkSchedule(now = Date.now()) {
    const cfg = (this.getSettings() && this.getSettings().dailyExport) || {};
    if (!cfg.auto) return false;
    const today = localDay(now);
    if (this.store.data.lastAutoExportDay === today) return false;
    const d = new Date(now);
    const nowMins = d.getHours() * 60 + d.getMinutes();
    const targetMins = parseScheduleMins(cfg.time);
    if (nowMins < targetMins) return false;
    try {
      this.exportDay({ day: today, auto: true });
      return true;
    } catch (e) {
      this.log('daily-export auto failed:', e && e.message);
      return false;
    }
  }

  start() {
    if (this.timer) return;
    setTimeout(() => this.checkSchedule(), 2500);
    this.timer = setInterval(() => this.checkSchedule(), 30000);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.store.flush();
  }
}

module.exports = { DailyExport, localDay, parseScheduleMins };
