// Date context helpers for Todo tasks:
//  - Due format: "YYYY-MM-DD" (date only) or "YYYY-MM-DDTHH:MM" (date + local time)
//  - Status & human-friendly labels (overdue, today, tomorrow, weekday, short date)
//  - Natural-language date/time extraction for quick task entry

const pad = (n) => String(n).padStart(2, '0');
const DAY_MS = 86400000;
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DUE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;

const WEEKDAYS = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};
const SHORT_WEEKDAYS = new Set(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);

const MONTHS = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export function toLocalDay(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

export function addDays(base, n) {
  const d = base instanceof Date ? new Date(base.getFullYear(), base.getMonth(), base.getDate()) : new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

export function validYmd(y, m, d) {
  const dt = new Date(y, m, d);
  return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d ? dt : null;
}

export function parseDue(due) {
  if (!due || typeof due !== 'string') return null;
  const m = DUE_RE.exec(due.trim());
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]) - 1, date = Number(m[3]);
  const base = validYmd(year, month, date);
  if (!base) return null;
  const hasTime = m[4] != null;
  const hours = hasTime ? Number(m[4]) : 0;
  const minutes = hasTime ? Number(m[5]) : 0;
  if (hasTime && (hours < 0 || hours > 23 || minutes < 0 || minutes > 59)) return null;
  const dt = hasTime ? new Date(year, month, date, hours, minutes, 0, 0) : base;
  return {
    raw: hasTime ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : `${m[1]}-${m[2]}-${m[3]}`,
    day: `${m[1]}-${m[2]}-${m[3]}`,
    time: hasTime ? `${m[4]}:${m[5]}` : '',
    year, month, date, hasTime, hours, minutes,
    dateObj: dt,
    dayStartMs: base.getTime(),
    timestamp: dt.getTime(),
  };
}

export function combineDue(dateStr, timeStr) {
  if (!dateStr) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr).trim());
  if (!m) return null;
  if (!validYmd(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) return null;
  const tm = /^(\d{2}):(\d{2})$/.exec(String(timeStr || '').trim());
  if (tm) {
    const h = Number(tm[1]), mi = Number(tm[2]);
    if (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) return `${m[1]}-${m[2]}-${m[3]}T${tm[1]}:${tm[2]}`;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function formatTime(hours, minutes, hour12 = false) {
  if (hour12) {
    const ap = hours >= 12 ? 'PM' : 'AM';
    const h = hours % 12 || 12;
    return minutes ? `${h}:${pad(minutes)} ${ap}` : `${h} ${ap}`;
  }
  return `${pad(hours)}:${pad(minutes)}`;
}

export function formatShortDate(p, nowDate) {
  const sameYear = p.year === nowDate.getFullYear();
  return sameYear ? `${MON_SHORT[p.month]} ${p.date}` : `${MON_SHORT[p.month]} ${p.date}, ${p.year}`;
}

/**
 * Evaluate a task's deadline relative to `now`.
 * Returns { state, label, full, diffDays, sortKey }
 * state: 'none' | 'done' | 'wontdo' | 'overdue' | 'today' | 'soon' | 'upcoming'
 */
export function dueStatus(due, now = Date.now(), { done = false, wontDo = false, hour12 = false } = {}) {
  const p = parseDue(due);
  if (!p) return { state: 'none', label: '', full: '', diffDays: Infinity, sortKey: Infinity, hasTime: false };

  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const todayStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const diffDays = Math.round((p.dayStartMs - todayStart) / DAY_MS);
  const timeStr = p.hasTime ? formatTime(p.hours, p.minutes, hour12) : '';
  const shortDate = formatShortDate(p, nowDate);
  const full = `${DOW_SHORT[p.dateObj.getDay()]}, ${MON_SHORT[p.month]} ${p.date}, ${p.year}${timeStr ? ' · ' + timeStr : ''}`;

  // Sort key: timed items sort at their exact time; date-only items sort at end-of-day
  // (after timed items on that same day, or by day for past/future days).
  const sortKey = p.hasTime ? p.timestamp : p.dayStartMs + DAY_MS - 1000;

  if (done || wontDo) {
    const base = diffDays === 0 ? 'Today' : diffDays === 1 ? 'Tomorrow' : diffDays === -1 ? 'Yesterday' : shortDate;
    return { state: wontDo && !done ? 'wontdo' : 'done', label: timeStr ? `${base} · ${timeStr}` : base, full, diffDays, sortKey, hasTime: p.hasTime };
  }

  const isOverdue = p.hasTime ? p.timestamp < nowMs : diffDays < 0;
  if (isOverdue) {
    let label;
    if (diffDays === 0 && p.hasTime) {
      const minsLate = Math.max(1, Math.round((nowMs - p.timestamp) / 60000));
      label = minsLate < 60 ? `Overdue · ${minsLate}m ago` : `Overdue · ${timeStr}`;
    } else if (diffDays === -1) {
      label = timeStr ? `Overdue · Yesterday ${timeStr}` : 'Overdue · Yesterday';
    } else if (diffDays >= -6) {
      label = `Overdue · ${-diffDays}d ago`;
    } else {
      label = `Overdue · ${shortDate}`;
    }
    return { state: 'overdue', label, full, diffDays, sortKey, hasTime: p.hasTime };
  }

  if (diffDays === 0) {
    let label = 'Today';
    if (p.hasTime) {
      const minsLeft = Math.round((p.timestamp - nowMs) / 60000);
      if (minsLeft > 0 && minsLeft <= 59) label = `In ${minsLeft}m · ${timeStr}`;
      else label = timeStr;
    }
    return { state: 'today', label, full, diffDays, sortKey, hasTime: p.hasTime };
  }

  if (diffDays === 1) {
    return { state: 'soon', label: timeStr ? `Tomorrow · ${timeStr}` : 'Tomorrow', full, diffDays, sortKey, hasTime: p.hasTime };
  }

  if (diffDays >= 2 && diffDays <= 6) {
    const wd = DOW_SHORT[p.dateObj.getDay()];
    return { state: 'soon', label: timeStr ? `${wd} · ${timeStr}` : wd, full, diffDays, sortKey, hasTime: p.hasTime };
  }

  return { state: 'upcoming', label: timeStr ? `${shortDate} · ${timeStr}` : shortDate, full, diffDays, sortKey, hasTime: p.hasTime };
}

/** Quick preset dates for the inline picker. */
export function quickDates(now = Date.now()) {
  const d = now instanceof Date ? now : new Date(now);
  const wd = d.getDay();
  const toSat = wd === 6 ? 7 : (6 - wd);
  const toNextMon = wd === 0 ? 1 : (8 - wd);
  return {
    today: toLocalDay(d),
    tomorrow: toLocalDay(addDays(d, 1)),
    weekend: toLocalDay(addDays(d, toSat)),
    nextWeek: toLocalDay(addDays(d, toNextMon)),
  };
}

// ───────────────────────── Natural-language extraction ─────────────────────────

function parseTimeParts(str) {
  const s = str.trim().toLowerCase();
  if (s === 'noon') return { hours: 12, minutes: 0 };
  if (s === 'midnight') return { hours: 23, minutes: 59 };
  // 12-hour: 5pm, 5:30pm, 5:30 pm, 12am
  let m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(s);
  if (m) {
    let h = Number(m[1]);
    const mi = m[2] ? Number(m[2]) : 0;
    if (h < 1 || h > 12 || mi < 0 || mi > 59) return null;
    if (m[3] === 'am') h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
    return { hours: h, minutes: mi };
  }
  // 24-hour: 14:30, 09:00
  m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m) {
    const h = Number(m[1]), mi = Number(m[2]);
    if (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) return { hours: h, minutes: mi };
  }
  return null;
}

const TIME_ATOM = `(?:\\d{1,2}:\\d{2}\\s*(?:am|pm)|\\d{1,2}\\s*(?:am|pm)|\\d{1,2}:\\d{2}|noon|midnight)`;
const PREP = `(?:(?:due|by|on|before|until|for|at)\\s+)`;

function cleanRemaining(text, start, end) {
  const before = text.slice(0, start).replace(/[\s,;:\-–—]+$/, '');
  const after = text.slice(end).replace(/^[\s,;:\-–—]+/, '');
  return (before && after ? `${before} ${after}` : before || after).replace(/\s{2,}/g, ' ').trim();
}

function nextWeekdayDate(nowDate, targetWd, modifier) {
  const curWd = nowDate.getDay();
  let diff = (targetWd - curWd + 7) % 7;
  if (modifier === 'next') {
    // "next friday": if later this week (diff > 0), jump to next week (+7); if today or earlier, next week's occurrence
    diff = diff === 0 ? 7 : diff + (curWd < targetWd ? 7 : 0);
    if (diff <= 7 && curWd !== 0) {
      // Simpler & standard: days until next Monday + target offset (or +7 if target is Sun)
      const daysToNextMon = curWd === 0 ? 1 : 8 - curWd;
      const offsetFromMon = targetWd === 0 ? 6 : targetWd - 1;
      diff = daysToNextMon + offsetFromMon;
    }
  } else if (modifier === 'this') {
    // "this friday": upcoming including today
    // diff is already 0..6
  } else {
    // plain weekday: next occurrence (if today, roll to next week unless user wrote "today")
    if (diff === 0) diff = 7;
  }
  return addDays(nowDate, diff);
}

/**
 * Detect a natural-language date (and optional time) inside a task draft.
 * Returns { due, cleanedText, matched, label } or null.
 */
export function extractNaturalDate(raw, now = Date.now(), { hour12 = false } = {}) {
  if (!raw || typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length < 3) return null;
  const nowDate = now instanceof Date ? now : new Date(now);
  const todayBase = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());

  const tryFinish = (dateObj, timeObj, start, end) => {
    if (!dateObj) return null;
    const cleanedText = cleanRemaining(text, start, end);
    if (!cleanedText) return null; // never eat the entire task title
    const dayStr = toLocalDay(dateObj);
    const due = timeObj ? `${dayStr}T${pad(timeObj.hours)}:${pad(timeObj.minutes)}` : dayStr;
    const st = dueStatus(due, nowDate, { hour12 });
    return { due, cleanedText, matched: text.slice(start, end).trim(), label: st.label || st.full };
  };

  // Helper: look for an optional time right after `end` (e.g. "tomorrow at 5pm", "fri 14:30")
  // or right before `start` (e.g. "5pm tomorrow", "at 9am fri").
  const attachAdjacentTime = (start, end, defaultTime = null) => {
    let timeObj = defaultTime;
    let s = start, e = end;
    const afterRe = new RegExp(`^\\s*(?:at\\s+|@\\s*)?(${TIME_ATOM})\\b`, 'i');
    const am = afterRe.exec(text.slice(e));
    if (am) {
      const parsed = parseTimeParts(am[1]);
      if (parsed) { timeObj = parsed; e += am[0].length; }
    } else if (!timeObj) {
      const beforeRe = new RegExp(`(?:^|\\s)(?:(?:at|by|@)\\s+)?(${TIME_ATOM})\\s*$`, 'i');
      const bm = beforeRe.exec(text.slice(0, s));
      if (bm) {
        const parsed = parseTimeParts(bm[1]);
        if (parsed) {
          timeObj = parsed;
          const trimLen = bm[0].length - (bm[0].startsWith(' ') ? 1 : 0);
          s -= trimLen;
        }
      }
    }
    return { start: s, end: e, timeObj };
  };

  // 1. ISO date: YYYY-MM-DD
  {
    const re = new RegExp(`(?:^|\\s)(${PREP})?(\\d{4}-\\d{2}-\\d{2})(?=\\s|$|[,;.])`, 'gi');
    let m, last = null;
    while ((m = re.exec(text))) last = m;
    if (last) {
      const p = parseDue(last[2]);
      if (p) {
        const s = last.index + (last[0].startsWith(' ') ? 1 : 0);
        const e = last.index + last[0].length;
        const adj = attachAdjacentTime(s, e);
        const res = tryFinish(p.dateObj, adj.timeObj, adj.start, adj.end);
        if (res) return res;
      }
    }
  }

  // 2. Relative keywords: today, tomorrow, yesterday, tonight, next week, this weekend, next month
  {
    const re = new RegExp(`(?:^|\\s)(${PREP})?(today|tod|tonight|tomorrow|tmrw|tmr|tom|yesterday|next\\s+week|this\\s+weekend|weekend|next\\s+month)\\b`, 'gi');
    let m, last = null;
    while ((m = re.exec(text))) last = m;
    if (last) {
      const kw = last[2].toLowerCase().replace(/\s+/g, ' ');
      let dt = null;
      let defTime = null;
      if (kw === 'today' || kw === 'tod') dt = todayBase;
      else if (kw === 'tonight') { dt = todayBase; defTime = { hours: 21, minutes: 0 }; }
      else if (kw === 'tomorrow' || kw === 'tmr' || kw === 'tmrw' || kw === 'tom') dt = addDays(todayBase, 1);
      else if (kw === 'yesterday') dt = addDays(todayBase, -1);
      else if (kw === 'next week') {
        const wd = todayBase.getDay();
        dt = addDays(todayBase, wd === 0 ? 1 : 8 - wd);
      } else if (kw === 'this weekend' || kw === 'weekend') {
        const wd = todayBase.getDay();
        dt = addDays(todayBase, wd === 6 ? 7 : 6 - wd);
      } else if (kw === 'next month') {
        dt = new Date(todayBase.getFullYear(), todayBase.getMonth() + 1, 1);
      }
      if (dt) {
        const s = last.index + (last[0].startsWith(' ') ? 1 : 0);
        const e = last.index + last[0].length;
        const adj = attachAdjacentTime(s, e, defTime);
        const res = tryFinish(dt, adj.timeObj, adj.start, adj.end);
        if (res) return res;
      }
    }
  }

  // 3. Relative offset: "in 3 days", "in 2 weeks", "in a week", "in 2 hours", "in 30 mins"
  {
    const re = new RegExp(`(?:^|\\s)(?:(?:due|by)\\s+)?in\\s+(a|an|\\d{1,3})\\s+(min|mins|minute|minutes|hr|hrs|hour|hours|day|days|wk|wks|week|weeks|month|months)\\b`, 'gi');
    let m, last = null;
    while ((m = re.exec(text))) last = m;
    if (last) {
      const n = (last[1].toLowerCase() === 'a' || last[1].toLowerCase() === 'an') ? 1 : Number(last[1]);
      const u = last[2].toLowerCase();
      if (n > 0 && n <= 365) {
        let dt = null, timeObj = null;
        if (u.startsWith('min')) {
          const target = new Date(nowDate.getTime() + n * 60000);
          dt = new Date(target.getFullYear(), target.getMonth(), target.getDate());
          timeObj = { hours: target.getHours(), minutes: target.getMinutes() };
        } else if (u.startsWith('h')) {
          const target = new Date(nowDate.getTime() + n * 3600000);
          dt = new Date(target.getFullYear(), target.getMonth(), target.getDate());
          timeObj = { hours: target.getHours(), minutes: target.getMinutes() };
        } else if (u.startsWith('d')) {
          dt = addDays(todayBase, n);
        } else if (u.startsWith('w')) {
          dt = addDays(todayBase, n * 7);
        } else if (u.startsWith('mo')) {
          dt = new Date(todayBase.getFullYear(), todayBase.getMonth() + n, todayBase.getDate());
        }
        if (dt) {
          const s = last.index + (last[0].startsWith(' ') ? 1 : 0);
          const e = last.index + last[0].length;
          const adj = timeObj ? { start: s, end: e, timeObj } : attachAdjacentTime(s, e);
          const res = tryFinish(dt, adj.timeObj, adj.start, adj.end);
          if (res) return res;
        }
      }
    }
  }

  // 4. Month + Day ("dec 30", "january 5th 2027") OR Day + Month ("30 dec", "5th of jan")
  {
    const monPat = Object.keys(MONTHS).join('|');
    const reA = new RegExp(`(?:^|\\s)(${PREP})?(${monPat})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:(?:,|\\s)+(\\d{4}))?\\b`, 'gi');
    const reB = new RegExp(`(?:^|\\s)(${PREP})?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monPat})\\.?(?:(?:,|\\s)+(\\d{4}))?\\b`, 'gi');
    let match = null, monStr = null, dayNum = 0, yearNum = 0;
    let m;
    while ((m = reA.exec(text))) { match = m; monStr = m[2]; dayNum = Number(m[3]); yearNum = m[4] ? Number(m[4]) : 0; }
    while ((m = reB.exec(text))) {
      if (!match || m.index > match.index) { match = m; dayNum = Number(m[2]); monStr = m[3]; yearNum = m[4] ? Number(m[4]) : 0; }
    }
    if (match && monStr) {
      const mo = MONTHS[monStr.toLowerCase()];
      let y = yearNum || todayBase.getFullYear();
      let dt = validYmd(y, mo, dayNum);
      if (dt && !yearNum && dt.getTime() < todayBase.getTime()) {
        dt = validYmd(y + 1, mo, dayNum);
      }
      if (dt) {
        const s = match.index + (match[0].startsWith(' ') ? 1 : 0);
        const e = match.index + match[0].length;
        const adj = attachAdjacentTime(s, e);
        const res = tryFinish(dt, adj.timeObj, adj.start, adj.end);
        if (res) return res;
      }
    }
  }

  // 5. Numeric slash date: M/D or M/D/YYYY (if first > 12, treat as D/M)
  {
    const re = new RegExp(`(?:^|\\s)(${PREP})?(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{2,4}))?(?=\\s|$|[,;.])`, 'gi');
    let m, last = null;
    while ((m = re.exec(text))) last = m;
    if (last) {
      let a = Number(last[2]), b = Number(last[3]);
      let mo, da;
      if (a > 12 && b <= 12) { da = a; mo = b - 1; }
      else { mo = a - 1; da = b; }
      let y = last[4] ? Number(last[4]) : todayBase.getFullYear();
      if (y < 100) y += 2000;
      let dt = validYmd(y, mo, da);
      if (dt && !last[4] && dt.getTime() < todayBase.getTime()) {
        dt = validYmd(y + 1, mo, da);
      }
      if (dt) {
        const s = last.index + (last[0].startsWith(' ') ? 1 : 0);
        const e = last.index + last[0].length;
        const adj = attachAdjacentTime(s, e);
        const res = tryFinish(dt, adj.timeObj, adj.start, adj.end);
        if (res) return res;
      }
    }
  }

  // 6. Weekdays: "(this|next)? monday", "by fri", "sat 5pm"
  {
    const wdPat = Object.keys(WEEKDAYS).join('|');
    const re = new RegExp(`(?:^|\\s)(${PREP})?(this|next)?\\s*(${wdPat})\\b`, 'gi');
    let m, last = null;
    while ((m = re.exec(text))) last = m;
    if (last) {
      const hasPrep = !!last[1];
      const mod = last[2] ? last[2].toLowerCase() : '';
      const wdKey = last[3].toLowerCase();
      const s = last.index + (last[0].startsWith(' ') ? 1 : 0);
      const e = last.index + last[0].length;
      const adj = attachAdjacentTime(s, e);
      const atEdge = adj.end === text.length || adj.start === 0;
      // Guard short 3-letter names like "sat"/"sun" against false positives mid-sentence
      const allowed = !SHORT_WEEKDAYS.has(wdKey) || hasPrep || !!mod || !!adj.timeObj || atEdge;
      if (allowed) {
        const dt = nextWeekdayDate(todayBase, WEEKDAYS[wdKey], mod);
        const res = tryFinish(dt, adj.timeObj, adj.start, adj.end);
        if (res) return res;
      }
    }
  }

  // 7. Standalone time with cue: "at 5pm", "by 17:30", "by noon" -> today if still ahead, else tomorrow
  {
    const re = new RegExp(`(?:^|\\s)(?:due\\s+|by\\s+|at\\s+|before\\s+|@\\s*)(${TIME_ATOM})\\b`, 'gi');
    let m, last = null;
    while ((m = re.exec(text))) last = m;
    if (last) {
      const timeObj = parseTimeParts(last[1]);
      if (timeObj) {
        const candidate = new Date(todayBase.getFullYear(), todayBase.getMonth(), todayBase.getDate(), timeObj.hours, timeObj.minutes);
        const dt = candidate.getTime() >= nowDate.getTime() ? todayBase : addDays(todayBase, 1);
        const s = last.index + (last[0].startsWith(' ') ? 1 : 0);
        const e = last.index + last[0].length;
        const res = tryFinish(dt, timeObj, s, e);
        if (res) return res;
      }
    }
  }

  return null;
}
