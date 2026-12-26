// Google Calendar (read-only) → Todo import.
// OAuth 2.0 Desktop flow with PKCE + loopback redirect. Events in the selected calendars are
// added to a chosen Todo list as normal tasks; tokens stay encrypted with Electron safeStorage
// when available. Requires a Google Cloud OAuth client ID (Desktop app) supplied in Settings.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { JsonFile } = require('./store');

let safeStorage = null;
try { ({ safeStorage } = require('electron')); } catch { /* plain node (tests) */ }

const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/userinfo.email';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';
const pad = (n) => String(n).padStart(2, '0');
const DAY = 86400000;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function startOfDay(ts = Date.now()) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
function localDay(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fmtTime(d, hour12 = false) {
  const h = d.getHours();
  const m = pad(d.getMinutes());
  if (hour12) {
    const ap = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${m} ${ap}`;
  }
  if (h === 0 && m === '00' && d.getSeconds() === 0) return '00:00';
  return `${pad(h)}:${m}`;
}
function dueFromStart(startMs, allDay) {
  if (!Number.isFinite(startMs)) return null;
  const d = new Date(startMs);
  if (Number.isNaN(d.getTime())) return null;
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return allDay ? day : `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function inferAllDay(rec) {
  if (rec && typeof rec.allDay === 'boolean') return rec.allDay;
  return /^Cal · (?:All day|[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}) · /.test(String((rec && rec.text) || ''));
}
function extractCalTitle(text) {
  const m = /^Cal · [^·]+ · (.+)$/.exec(String(text || ''));
  return m ? m[1].trim() : null;
}
function formatCalLabel(title, startMs, allDay, now = Date.now(), { hour12 = false } = {}) {
  const today = startOfDay(now);
  if (allDay) {
    let when = 'All day';
    if (startOfDay(startMs) !== today) {
      const d = new Date(startMs);
      when = `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
    }
    return `Cal · ${when} · ${title}`;
  }
  const start = new Date(startMs);
  if (Number.isNaN(start.getTime())) return `Cal · ${title}`;
  const sd = startOfDay(start.getTime());
  let when = fmtTime(start, hour12);
  if (sd !== today) {
    when = `${DOW[start.getDay()]} ${fmtTime(start, hour12)}`;
  }
  return `Cal · ${when} · ${title}`;
}
function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { const n = parseInt(h, 16); return Number.isFinite(n) ? String.fromCodePoint(n) : ''; })
    .replace(/&#(\d+);/g, (_, d) => { const n = Number(d); return Number.isFinite(n) ? String.fromCodePoint(n) : ''; });
}

function htmlToCleanMarkdown(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.replace(/\r\n?/g, '\n');
  // Strip Google Calendar's auto-injected "-::~:~::~...~:~::-" footer boilerplate block
  s = s.replace(/-::~:~::~[^\n]*?~:~::-[\s\S]*?-::~:~::~[^\n]*?~:~::-/g, '\n');
  s = s.replace(/-::~:~::~[^\n]*?~:~::-/g, '\n');
  // Preserve anchor tags as Markdown links (keeping meaningful labels, avoiding noisy duplicates)
  s = s.replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi, (_, h1, h2, h3, inner) => {
    const href = decodeHtml((h1 || h2 || h3 || '').trim());
    const label = decodeHtml(inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    if (!href || !/^https?:\/\//i.test(href)) return label || '';
    if (!label || label === href || label.replace(/^https?:\/\//i, '').replace(/\/$/, '') === href.replace(/^https?:\/\//i, '').replace(/\/$/, '')) {
      return href;
    }
    return `[${label.replace(/[\[\]]/g, '')}](${href})`;
  });
  // Basic inline emphasis & code
  s = s.replace(/<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/gi, (_, inner) => {
    const t = inner.replace(/<[^>]+>/g, '').trim();
    return t ? `**${t}**` : '';
  });
  s = s.replace(/<(?:i|em)\b[^>]*>([\s\S]*?)<\/(?:i|em)>/gi, (_, inner) => {
    const t = inner.replace(/<[^>]+>/g, '').trim();
    return t ? `*${t}*` : '';
  });
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const t = inner.replace(/<[^>]+>/g, '').trim();
    return t ? `\`${t}\`` : '';
  });
  // Structural block/line breaks & lists
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<li\b[^>]*>/gi, '\n- ');
  s = s.replace(/<\/li>/gi, '');
  s = s.replace(/<\/(?:ul|ol|p|div|tr|h[1-6]|blockquote)>/gi, '\n');
  s = s.replace(/<(?:p|div|ul|ol|h[1-6]|blockquote)\b[^>]*>/gi, '\n');
  s = s.replace(/<hr\s*\/?>/gi, '\n');
  // Strip any leftover HTML tags
  s = s.replace(/<[^>]+>/g, '');
  s = decodeHtml(s);
  // Tidy whitespace and collapse empty runs
  const lines = s.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());
  const out = [];
  let blank = 0;
  for (const line of lines) {
    if (!line) {
      if (out.length && blank === 0) out.push('');
      blank++;
    } else {
      blank = 0;
      out.push(line);
    }
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join('\n').trim();
}

function meetingLinkLabel(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('meet.google.com')) return 'Join Google Meet';
  if (u.includes('zoom.us')) return 'Join Zoom';
  if (u.includes('teams.microsoft.com') || u.includes('teams.live.com')) return 'Join Teams';
  if (u.includes('discord.gg') || u.includes('discord.com')) return 'Open Discord';
  return 'Join meeting';
}

/** Build a clean, readable Markdown note from a Google Calendar event's meeting link, location, and description. */
function eventNote(ev) {
  if (!ev || typeof ev !== 'object') return '';
  const body = htmlToCleanMarkdown(ev.description || '');
  const parts = [];
  const videoUrl = ev.hangoutLink
    || (ev.conferenceData && Array.isArray(ev.conferenceData.entryPoints)
      ? (ev.conferenceData.entryPoints.find((ep) => ep && ep.entryPointType === 'video' && ep.uri) || {}).uri
      : '');
  if (videoUrl && /^https?:\/\//i.test(videoUrl) && !body.includes(videoUrl)) {
    parts.push(`[${meetingLinkLabel(videoUrl)}](${videoUrl})`);
  }
  const loc = String(ev.location || '').trim();
  if (loc && !body.includes(loc) && loc !== videoUrl) {
    parts.push(/^https?:\/\//i.test(loc) ? `[Location](${loc})` : `Location: ${loc}`);
  }
  if (body) parts.push(body);
  return parts.join('\n\n').slice(0, 4000).trim();
}

/** Stable, readable Todo text for a calendar event. */
function eventText(ev, now = Date.now(), opts = {}) {
  const title = String((ev && ev.summary) || '(untitled event)').trim();
  const s = (ev && ev.start) || {};
  const allDay = !s.dateTime && !!s.date;
  if (allDay) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s.date);
    const start = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : now;
    return formatCalLabel(title, start, true, now, opts);
  }
  const start = s.dateTime ? new Date(s.dateTime) : new Date(now);
  if (Number.isNaN(start.getTime())) return `Cal · ${title}`;
  return formatCalLabel(title, start.getTime(), false, now, opts);
}

const defaultData = () => ({
  clientId: '', clientSecret: '', tokensEnc: '', email: '',
  calendars: [], selected: {}, targetList: '', windowDays: 14,
  imported: [], seenKeys: [], lastSync: 0, lastError: '',
});

class Calendar {
  constructor({ file, getTodo, getSettings, addOp, onChange, log = () => {}, openExternal }) {
    this.store = new JsonFile(file, defaultData());
    const d = this.store.data;
    const def = defaultData();
    for (const k of Object.keys(def)) if (d[k] === undefined) d[k] = def[k];
    if (!Array.isArray(d.calendars)) d.calendars = [];
    if (!d.selected || typeof d.selected !== 'object') d.selected = {};
    if (!Array.isArray(d.imported)) d.imported = [];
    if (!Array.isArray(d.seenKeys)) d.seenKeys = [];
    d.windowDays = Math.max(1, Math.min(60, Math.floor(Number(d.windowDays) || 14)));
    this.tokens = null;
    this._tokensLoaded = false;
    this.getTodo = getTodo;
    this.getSettings = getSettings || (() => ({}));
    this.addOp = addOp;
    this.onChange = onChange || (() => {});
    this.log = log;
    this.openExternal = openExternal || (() => {});
    this.syncing = false;
    this.syncPromise = null;
    this.resyncRequested = false;
    this.authPending = false;
    this.server = null;
    this.interval = null;
    this.authTimer = null;
  }

  tokensNow() {
    if (!this._tokensLoaded) {
      this._tokensLoaded = true;
      // Decrypt lazily: safeStorage is only safe to call after app.whenReady().
      this.tokens = this._decrypt(this.store.data.tokensEnc);
    }
    return this.tokens;
  }

  _encrypt(tokens) {
    const raw = JSON.stringify(tokens || {});
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        return 'enc:' + safeStorage.encryptString(raw).toString('base64');
      }
    } catch { /* fall through to plain encoding */ }
    return 'plain:' + Buffer.from(raw, 'utf8').toString('base64');
  }
  _decrypt(v) {
    if (!v) return null;
    try {
      if (v.startsWith('enc:') && safeStorage && safeStorage.isEncryptionAvailable()) {
        return JSON.parse(safeStorage.decryptString(Buffer.from(v.slice(4), 'base64')));
      }
      if (v.startsWith('plain:')) return JSON.parse(Buffer.from(v.slice(6), 'base64').toString('utf8'));
    } catch { /* corrupt token blob */ }
    return null;
  }

  get state() {
    const d = this.store.data;
    return {
      clientId: d.clientId || '',
      clientSecret: d.clientSecret || '',
      hasClient: !!String(d.clientId || '').trim(),
      connected: !!(this.tokensNow() && (this.tokensNow().refresh_token || this.tokensNow().access_token)),
      email: d.email || '',
      calendars: d.calendars.map((c) => ({ id: c.id, summary: c.summary || c.id, primary: !!c.primary, backgroundColor: c.backgroundColor || '', selected: !!d.selected[c.id] })),
      targetList: d.targetList || '',
      windowDays: d.windowDays,
      importedCount: d.imported.length,
      lastSync: d.lastSync || 0,
      lastError: d.lastError || '',
      syncing: !!this.syncing,
      authPending: !!this.authPending,
    };
  }
  emit(save = true) {
    if (save) this.store.save(250);
    this.onChange(this.state);
  }
  stop() {
    clearInterval(this.interval); this.interval = null;
    clearTimeout(this.authTimer); this.authTimer = null;
    try { if (this.server) this.server.close(); } catch { /* */ }
    this.store.flush();
  }
  start() {
    if (this.interval) return;
    setTimeout(() => { try { this.reconcileLocal({ reformat: true }); } catch (e) { this.log('calendar reconcile', e && e.message); } }, 350);
    this.interval = setInterval(() => { if (this.state.connected) this.sync().catch(() => {}); }, 5 * 60000);
    if (this.state.connected) setTimeout(() => { this.sync().catch(() => {}); }, 1800);
  }

  hour12() { return !!(this.getSettings && this.getSettings().hour12); }

  _findItem(text, listName) {
    const current = (this.getTodo() || {}).lists || [];
    const idx = current.findIndex((l) => l && l.name === listName);
    if (idx < 0) return null;
    const arr = Array.isArray(current[idx].items) ? current[idx].items : [];
    const matches = arr.map((it, i) => it && it.text === text ? i : -1).filter((i) => i >= 0);
    return matches.length === 1 ? { idx, itemIndex: matches[0], listName, it: arr[matches[0]] } : null;
  }

  /**
   * Backfill due date/time onto already-imported calendar tasks and re-apply
   * the user's 12h/24h time format setting without waiting for a network sync.
   */
  reconcileLocal({ reformat = false } = {}) {
    const d = this.store.data;
    if (!Array.isArray(d.imported) || !d.imported.length) return 0;
    const hour12 = this.hour12();
    const now = Date.now();
    let updated = 0;
    let storeDirty = false;
    for (const rec of d.imported) {
      if (!rec || !rec.text || !rec.listName) continue;
      const found = this._findItem(rec.text, rec.listName);
      if (!found) continue;
      const allDay = inferAllDay(rec);
      const wantDue = rec.due || dueFromStart(rec.startMs, allDay);
      const title = rec.title || extractCalTitle(rec.text);
      const wantText = (reformat && title && Number.isFinite(rec.startMs))
        ? formatCalLabel(title, rec.startMs, allDay, now, { hour12 })
        : rec.text;
      const needDue = !found.it.due && !!wantDue;
      const needText = wantText !== rec.text && !this._findItem(wantText, rec.listName);
      if (needText) {
        const op = {
          kind: 'edit', list: found.idx, listName: found.listName, itemIndex: found.itemIndex,
          text: rec.text, done: !!found.it.done, wontDo: !!found.it.wontDo, newText: wantText,
        };
        if (needDue) op.due = wantDue;
        if (this.addOp(op) !== false) {
          rec.text = wantText;
          if (title) rec.title = title;
          rec.allDay = allDay;
          if (wantDue) rec.due = wantDue;
          updated++;
          storeDirty = true;
        }
      } else if (needDue) {
        const op = {
          kind: 'set-due', list: found.idx, listName: found.listName, itemIndex: found.itemIndex,
          text: found.it.text, done: !!found.it.done, wontDo: !!found.it.wontDo, due: wantDue,
        };
        if (this.addOp(op) !== false) {
          if (title) rec.title = title;
          rec.allDay = allDay;
          rec.due = wantDue;
          updated++;
          storeDirty = true;
        }
      } else if (rec.allDay !== allDay || (wantDue && rec.due !== wantDue) || (title && !rec.title)) {
        if (title) rec.title = title;
        rec.allDay = allDay;
        if (wantDue) rec.due = wantDue;
        storeDirty = true;
      }
    }
    if (storeDirty) this.store.save(200);
    return updated;
  }

  refreshFormat() {
    this.reconcileLocal({ reformat: true });
    if (this.state.connected) this.sync().catch(() => {});
  }

  setConfig({ clientId, clientSecret } = {}) {
    const d = this.store.data;
    if (clientId != null) d.clientId = String(clientId).trim();
    if (clientSecret != null) d.clientSecret = String(clientSecret).trim();
    d.lastError = '';
    this.emit();
    return this.state;
  }
  _clearStaleSeen() {
    const d = this.store.data;
    if (!Array.isArray(d.seenKeys) || !d.seenKeys.length) return;
    const activeKeys = new Set((d.imported || []).map((r) => r && r.key).filter(Boolean));
    const before = d.seenKeys.length;
    d.seenKeys = d.seenKeys.filter((k) => activeKeys.has(k));
    if (d.seenKeys.length !== before) this.store.save(120);
  }

  async setOptions(patch = {}) {
    const d = this.store.data;
    let shouldResetSeen = false;
    if (patch.targetList != null) d.targetList = String(patch.targetList || '');
    if (patch.windowDays != null) {
      const nextDays = Math.max(1, Math.min(60, Math.floor(Number(patch.windowDays) || 14)));
      if (nextDays !== d.windowDays) shouldResetSeen = true;
      d.windowDays = nextDays;
    }
    if (patch.selected && typeof patch.selected === 'object') {
      const next = { ...d.selected };
      for (const [id, on] of Object.entries(patch.selected)) {
        if (d.calendars.some((c) => c.id === id)) {
          if (on && !d.selected[id]) shouldResetSeen = true;
          next[id] = !!on;
        }
      }
      d.selected = next;
    }
    if (shouldResetSeen) this._clearStaleSeen();
    this.emit();
    // Apply range, selected calendars and destination immediately. If another sync is
    // running, sync() queues a second pass using the most recent options.
    if (this.state.connected) await this.sync();
    return this.state;
  }

  renameTodoList(oldName, newName) {
    const d = this.store.data;
    let changed = false;
    if (d.targetList === oldName) { d.targetList = newName; changed = true; }
    for (const rec of d.imported) {
      if (rec.listName !== oldName) continue;
      rec.listName = newName;
      changed = true;
    }
    if (changed) this.emit();
  }

  async _fetchJson(url, opts = {}) {
    const res = await fetch(url, opts);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error body */ }
    if (!res.ok) {
      const msg = (json && json.error && (json.error.message || json.error)) || (json && json.error_description) || `HTTP ${res.status}`;
      const err = new Error(String(msg));
      err.status = res.status;
      throw err;
    }
    return json;
  }

  async _saveTokens(tokens) {
    this.tokens = tokens;
    this._tokensLoaded = true;
    this.store.data.tokensEnc = this._encrypt(tokens);
    this.store.save(120);
  }

  async _accessToken() {
    const t = this.tokensNow();
    if (!t) throw new Error('Not connected to Google Calendar');
    if (t.access_token && t.expires_at && t.expires_at > Date.now() + 30000) return t.access_token;
    if (!t.refresh_token) throw new Error('Google session expired — reconnect in Settings');
    const body = new URLSearchParams({
      client_id: this.store.data.clientId,
      refresh_token: t.refresh_token,
      grant_type: 'refresh_token',
    });
    if (this.store.data.clientSecret) body.set('client_secret', this.store.data.clientSecret);
    let data;
    try {
      data = await this._fetchJson(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    } catch (e) {
      const msg = /invalid_grant/i.test(e.message) ? 'Google access expired — reconnect in Settings' : e.message;
      throw new Error(msg);
    }
    const next = {
      ...t,
      access_token: data.access_token,
      refresh_token: data.refresh_token || t.refresh_token,
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60000,
      scope: data.scope || t.scope,
    };
    await this._saveTokens(next);
    return next.access_token;
  }

  async _api(url, retry = true) {
    const token = await this._accessToken();
    try {
      return await this._fetchJson(url, { headers: { authorization: `Bearer ${token}` } });
    } catch (e) {
      if (retry && e.status === 401) {
        if (this.tokensNow()) this.tokensNow().expires_at = 0;
        return this._api(url, false);
      }
      throw e;
    }
  }

  async connect() {
    if (this.authPending) return { ok: false, error: 'Already waiting for Google sign-in' };
    const d = this.store.data;
    if (!String(d.clientId || '').trim()) return { ok: false, error: 'Add your Google OAuth client ID first' };
    this.authPending = true;
    d.lastError = '';
    this.emit();
    try {
      const verifier = crypto.randomBytes(48).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      const state = crypto.randomBytes(20).toString('hex');
      const { port, codePromise } = await this._waitForCallback(state);
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      const params = new URLSearchParams({
        client_id: String(d.clientId).trim(),
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPE,
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
      });
      this.emit(false);
      await this.openExternal(`${AUTH_URL}?${params.toString()}`);
      const code = await codePromise;
      const body = new URLSearchParams({
        code,
        client_id: String(d.clientId).trim(),
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      });
      if (d.clientSecret) body.set('client_secret', String(d.clientSecret).trim());
      const data = await this._fetchJson(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
      if (!data.access_token) throw new Error('Google did not return an access token');
      const tokens = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || (this.tokensNow() && this.tokensNow().refresh_token) || '',
        expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60000,
        scope: data.scope || SCOPE,
        token_type: data.token_type || 'Bearer',
      };
      await this._saveTokens(tokens);
      try {
        const info = await this._api('https://www.googleapis.com/oauth2/v3/userinfo');
        d.email = (info && info.email) || '';
      } catch { d.email = ''; }
      await this._loadCalendars();
      this.store.save(100);
      this.authPending = false;
      this.emit();
      await this.sync();
      return { ok: true };
    } catch (e) {
      d.lastError = e && e.message ? e.message : 'Google sign-in failed';
      this.authPending = false;
      this.log('calendar connect', e && e.message);
      this.emit();
      return { ok: false, error: d.lastError };
    } finally {
      try { if (this.server) { this.server.close(); this.server = null; } } catch { /* */ }
      clearTimeout(this.authTimer);
      this.authTimer = null;
    }
  }

  _waitForCallback(expectedState) {
    return new Promise((resolveOuter, rejectOuter) => {
      let codeResolve, codeReject;
      const codePromise = new Promise((res, rej) => { codeResolve = res; codeReject = rej; });
      const server = http.createServer((req, res) => {
        try {
          const u = new URL(req.url, 'http://127.0.0.1');
          if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
          const err = u.searchParams.get('error');
          const code = u.searchParams.get('code');
          const st = u.searchParams.get('state');
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(`<!doctype html><meta charset="utf-8"><title>Loom</title><body style="font:15px system-ui;background:#17171a;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="font-weight:600">${err ? 'Sign-in was cancelled' : 'Loom is connected'}</h2><p style="color:#999">You can close this tab and return to Loom.</p></div></body>`);
          try { server.close(); } catch { /* */ }
          if (err) codeReject(new Error(err === 'access_denied' ? 'Google sign-in was cancelled' : err));
          else if (!code) codeReject(new Error('Google did not return a code'));
          else if (st !== expectedState) codeReject(new Error('OAuth state mismatch'));
          else codeResolve(code);
        } catch (e) { codeReject(e); }
      });
      server.on('error', rejectOuter);
      server.listen(0, '127.0.0.1', () => {
        this.server = server;
        clearTimeout(this.authTimer);
        this.authTimer = setTimeout(() => {
          try { server.close(); } catch { /* */ }
          codeReject(new Error('Google sign-in timed out'));
        }, 5 * 60000);
        resolveOuter({ port: server.address().port, codePromise });
      });
    });
  }

  async _loadCalendars() {
    const d = this.store.data;
    let data;
    try { data = await this._api(`${API}/users/me/calendarList?minAccessRole=reader&maxResults=250`); }
    catch (e) {
      d.lastError = (e && e.message) || 'Could not load Google calendars';
      this.log('calendar list', d.lastError);
      return false;
    }
    const items = Array.isArray(data.items) ? data.items : [];
    d.calendars = items.map((c) => ({
      id: c.id,
      summary: c.summaryOverride || c.summary || c.id,
      primary: !!c.primary,
      backgroundColor: c.backgroundColor || '',
    }));
    const selected = {};
    let any = false;
    for (const c of d.calendars) {
      const prev = d.selected[c.id];
      const on = prev === undefined ? !!c.primary : !!prev;
      selected[c.id] = on;
      if (on) any = true;
    }
    if (!any && d.calendars[0]) selected[d.calendars[0].id] = true;
    d.selected = selected;
    d.lastError = '';
    return true;
  }

  async refreshCalendars() {
    if (!this.tokensNow()) return this.state;
    const ok = await this._loadCalendars();
    this.store.save(100);
    this.emit();
    // A successful refresh should also pull events right away instead of waiting for Sync now.
    if (ok && this.state.connected) await this.sync();
    return this.state;
  }

  async disconnect() {
    const tk = this.tokensNow();
    const token = tk && (tk.refresh_token || tk.access_token);
    if (token) {
      try {
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' });
      } catch { /* local disconnect still succeeds */ }
    }
    this.tokens = null;
    this._tokensLoaded = true;
    const d = this.store.data;
    d.tokensEnc = '';
    d.email = '';
    d.calendars = [];
    d.selected = {};
    d.imported = [];
    d.seenKeys = [];
    d.lastSync = 0;
    d.lastError = '';
    this.emit();
    return this.state;
  }

  _formatList(todo) {
    const lists = (todo && todo.lists) || [];
    const d = this.store.data;
    if (!d.targetList) {
      const cur = lists[Math.max(0, Math.min(lists.length - 1, Number(todo && todo.current) || 0))] || lists[0];
      if (cur) d.targetList = cur.name;
    }
    let li = lists.findIndex((l) => l && l.name === d.targetList);
    if (li < 0 && lists.length) {
      li = 0;
      d.targetList = lists[0].name;
    }
    return { lists, li, list: li >= 0 ? lists[li] : null };
  }

  async sync({ manual = false } = {}) {
    if (manual) this._clearStaleSeen();
    if (this.syncing) {
      this.resyncRequested = true;
      return this.syncPromise || this.state;
    }
    if (!this.tokensNow()) return this.state;
    this.syncing = true;
    this.emit(false);
    this.syncPromise = (async () => {
      do {
        this.resyncRequested = false;
        await this._syncOnce();
      } while (this.resyncRequested);
      return this.state;
    })().finally(() => {
      this.syncing = false;
      this.syncPromise = null;
      this.emit();
    });
    return this.syncPromise;
  }

  async _syncOnce() {
    const d = this.store.data;
    d.lastError = '';
    this.emit(false);
    try {
      const todo = this.getTodo();
      if (!todo || !todo.found || !Array.isArray(todo.lists) || !todo.lists.length) throw new Error('Todo lists are not available');
      const { lists, li, list } = this._formatList(todo);
      if (!list) throw new Error('Choose a Todo list in Settings → Calendar');
      d.targetList = list.name;
      // Connected before the calendar list loaded (e.g. the Calendar API was just enabled):
      // retry so the next automatic sync recovers without reconnecting.
      if (!d.calendars.length) {
        const ok = await this._loadCalendars();
        if (!ok) throw new Error(d.lastError || 'Could not load Google calendars');
      }
      if (!d.calendars.length) throw new Error('No Google calendars found — enable the Google Calendar API, then press Refresh');
      const selectedIds = d.calendars.filter((c) => d.selected[c.id]).map((c) => c.id);
      if (!selectedIds.length) throw new Error('Select at least one Google calendar');
      const now = Date.now();
      const timeMin = new Date(startOfDay(now)).toISOString();
      const timeMax = new Date(startOfDay(now) + d.windowDays * DAY).toISOString();
      const desired = [];
      const seenEvent = new Set();
      for (const calId of selectedIds) {
        let pageToken = '';
        for (let page = 0; page < 5; page++) {
          const qs = new URLSearchParams({
            singleEvents: 'true', orderBy: 'startTime', timeMin, timeMax, maxResults: '250',
          });
          if (pageToken) qs.set('pageToken', pageToken);
          const data = await this._api(`${API}/calendars/${encodeURIComponent(calId)}/events?${qs.toString()}`);
          for (const ev of data.items || []) {
            if (!ev || ev.status === 'cancelled') continue;
            const s = ev.start || {};
            const allDay = !s.dateTime && !!s.date;
            const startMs = allDay
              ? (() => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s.date || ''); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN; })()
              : new Date(s.dateTime || '').getTime();
            if (!Number.isFinite(startMs)) continue;
            const e = ev.end || {};
            const endMs = e.dateTime ? new Date(e.dateTime).getTime() : (allDay && e.date ? (() => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(e.date); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : startMs + DAY; })() : startMs);
            if (Number.isFinite(endMs) && endMs < startOfDay(now)) continue;
            const key = `${calId}:${ev.id || titleHash(ev)}:${startMs}`;
            if (seenEvent.has(key)) continue;
            seenEvent.add(key);
            const due = dueFromStart(startMs, allDay);
            const title = String((ev && ev.summary) || '(untitled event)').trim();
            const note = eventNote(ev);
            desired.push({ key, startMs, allDay, title, text: eventText(ev, now, { hour12: this.hour12() }), due, note, raw: ev });
          }
          pageToken = data.nextPageToken || '';
          if (!pageToken) break;
        }
      }
      desired.sort((a, b) => a.startMs - b.startMs);
      if (this.resyncRequested) return this.state; // options changed mid-fetch: skip stale edits

      const findItem = (text, listName) => this._findItem(text, listName);
      const importedByKey = new Map(d.imported.map((r) => [r.key, r]));
      const desiredByKey = new Map(desired.map((x) => [x.key, x]));
      const todayStart = startOfDay(now);
      const nextImported = [];
      const removedKeys = new Set();

      // 1. Migrate active imports to the chosen list, update their labels/due dates, and
      // remove only open future items that are no longer in the selected window.
      for (const rec of d.imported) {
        const want = desiredByKey.get(rec.key);
        const found = findItem(rec.text, rec.listName);
        if (want) {
          if (!found) {
            // The imported Todo item was changed or deleted by the user; don't re-add it.
            continue;
          }
          const moving = found.listName !== list.name;
          const retitled = rec.text !== want.text;
          const needDue = !!want.due && (!found.it.due || (rec.due && rec.due !== want.due && found.it.due === rec.due));
          const needNote = !!want.note && (!found.it.note || (rec.note && rec.note !== want.note && found.it.note === rec.note));
          if (moving || retitled) {
            // A collision in the destination is not ours to overwrite or adopt.
            if (findItem(want.text, list.name)) {
              nextImported.push({ ...rec, startMs: want.startMs, allDay: want.allDay, title: want.title, due: want.due, note: want.note });
              continue;
            }
            const op = moving
              ? { kind: 'move', listName: found.listName, targetList: list.name, itemIndex: found.itemIndex,
                text: rec.text, done: !!found.it.done, wontDo: !!found.it.wontDo, newText: want.text, ...(needDue ? { due: want.due } : {}) }
              : { kind: 'edit', list: found.idx, listName: found.listName, itemIndex: found.itemIndex,
                text: rec.text, done: !!found.it.done, wontDo: !!found.it.wontDo, newText: want.text, ...(needDue ? { due: want.due } : {}) };
            try {
              if (this.addOp(op) === false) {
                nextImported.push({ ...rec, startMs: want.startMs, allDay: want.allDay, title: want.title });
                continue;
              }
            } catch (e) {
              this.log('calendar update', e && e.message);
              nextImported.push({ ...rec, startMs: want.startMs, allDay: want.allDay, title: want.title });
              continue;
            }
          } else if (needDue) {
            try {
              this.addOp({
                kind: 'set-due', list: found.idx, listName: found.listName, itemIndex: found.itemIndex,
                text: found.it.text, done: !!found.it.done, wontDo: !!found.it.wontDo, due: want.due,
              });
            } catch (e) { this.log('calendar due update', e && e.message); }
          }
          if (needNote) {
            const refreshed = findItem(want.text, moving ? list.name : rec.listName) || found;
            try {
              this.addOp({
                kind: 'set-details', list: refreshed.idx, listName: refreshed.listName, itemIndex: refreshed.itemIndex,
                text: refreshed.it.text, done: !!refreshed.it.done, wontDo: !!refreshed.it.wontDo, note: want.note,
              });
            } catch (e) { this.log('calendar note update', e && e.message); }
          }
          nextImported.push({ ...rec, startMs: want.startMs, allDay: want.allDay, title: want.title, due: want.due, note: want.note, text: want.text, listName: moving ? list.name : rec.listName });
          continue;
        }
        if (rec.startMs < todayStart) {
          // Past events stay behind as normal Todo items.
          continue;
        }
        if (found && !found.it.done && !found.it.wontDo) {
          try {
            if (this.addOp({ kind: 'delete', list: found.idx, listName: found.listName, text: rec.text, done: false }) === false) {
              nextImported.push(rec);
              continue;
            }
            // This was a managed removal, not a user deletion. Re-import when the
            // look-ahead window expands or the calendar is selected again.
            removedKeys.add(rec.key);
          } catch (e) {
            this.log('calendar delete', e && e.message);
            nextImported.push(rec);
          }
        }
        // Completed tasks are user history: leave them and keep the seen key.
      }
      const keptKeys = new Set(nextImported.map((r) => r.key));

      // 2. Add new desired events (once ever per event occurrence).
      const seenKeys = new Set(d.seenKeys);
      for (const key of removedKeys) seenKeys.delete(key);
      const existingTexts = new Set();
      for (const l of lists) for (const it of (l.items || [])) if (it && typeof it.text === 'string') existingTexts.add(l.name + '\n' + it.text);
      for (const item of desired) {
        if (keptKeys.has(item.key) || importedByKey.has(item.key)) continue;
        if (seenKeys.has(item.key)) continue; // previously imported; user may have deleted/completed it
        const idKey = list.name + '\n' + item.text;
        if (existingTexts.has(idKey)) {
          // Never claim an unrelated Todo item just because its text matches.
          seenKeys.add(item.key);
          continue;
        }
        try {
          if (this.addOp({ kind: 'add', list: li, listName: list.name, text: item.text, due: item.due, ...(item.note ? { note: item.note } : {}) }) === false) continue;
          seenKeys.add(item.key);
          existingTexts.add(idKey);
          nextImported.push({ key: item.key, startMs: item.startMs, allDay: item.allDay, title: item.title, due: item.due, note: item.note, text: item.text, listName: list.name });
          keptKeys.add(item.key);
        } catch (e) { this.log('calendar add', e && e.message); }
      }

      d.imported = nextImported.slice(-1000);
      d.seenKeys = [...seenKeys].slice(-2500);
      d.lastSync = Date.now();
      d.lastError = '';
      this.store.save(120);
    } catch (e) {
      d.lastError = (e && e.message) || 'Calendar sync failed';
      this.log('calendar sync', d.lastError);
    } finally { this.emit(); }
    return this.state;
  }
}

function titleHash(ev) {
  const s = String((ev && ev.summary) || '') + '|' + String((ev && ev.start && (ev.start.dateTime || ev.start.date)) || '');
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
}

module.exports = { Calendar, eventText, eventNote, htmlToCleanMarkdown, startOfDay };
