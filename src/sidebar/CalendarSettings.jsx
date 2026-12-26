import { useEffect, useState } from 'react';
import { app } from './state';
import { glide } from '../lib/bridge';
import { Switch } from './ui';
import { Select } from './Select';
import { Icon } from './icons';

export default function CalendarSettings({ cal, todo }) {
  const c = cal || {};
  const [cid, setCid] = useState(c.clientId || '');
  const [csec, setCsec] = useState(c.clientSecret || '');
  const [busy, setBusy] = useState(false);
  const lists = (todo && todo.lists) || [];

  useEffect(() => { setCid(c.clientId || ''); }, [c.clientId]);
  useEffect(() => { setCsec(c.clientSecret || ''); }, [c.clientSecret]);
  const apply = (next) => { if (next) app.set({ calendar: next }); };
  useEffect(() => {
    glide.invoke('cal:state').then(apply).catch(() => {});
    // Connected but no calendars yet (e.g. the Google Calendar API was just enabled): retry now
    // so the real Google error or the calendar list shows up without needing a reconnect.
    const cur = app.get().calendar || {};
    if (cur.connected && (!cur.calendars || cur.calendars.length === 0)) {
      glide.invoke('cal:calendars').then(apply).catch(() => {});
    }
  }, []);
  const saveConfig = async () => {
    const next = await glide.invoke('cal:config', { clientId: cid, clientSecret: csec });
    apply(next);
  };
  const connect = async () => {
    setBusy(true);
    try {
      await glide.invoke('cal:config', { clientId: cid, clientSecret: csec });
      const r = await glide.invoke('cal:connect');
      if (r && !r.ok && r.error) app.set({ calendar: { ...app.get().calendar, lastError: r.error, authPending: false } });
    } finally { setBusy(false); }
  };
  const disconnect = async () => apply(await glide.invoke('cal:disconnect'));
  const syncNow = async () => apply(await glide.invoke('cal:sync'));
  const setOptions = async (patch) => apply(await glide.invoke('cal:set', patch));
  const refreshCals = async () => apply(await glide.invoke('cal:calendars'));

  const listOptions = lists.map((l) => ({ value: l.name, label: l.name || 'List' }));
  if (c.targetList && !listOptions.some((o) => o.value === c.targetList)) {
    listOptions.unshift({ value: c.targetList, label: c.targetList + ' (missing)' });
  }
  const pending = c.authPending || busy;
  const apiProject = (/project\s+([A-Za-z0-9-]+)/i.exec(c.lastError || '') || [])[1] || '';
  const apiDisabled = /has not been used|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(c.lastError || '');
  const enableApiUrl = apiProject
    ? `https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview?project=${encodeURIComponent(apiProject)}`
    : '';

  return (
    <>
      <div className="sgroup-label" style={{ marginTop: 8 }}>Google Calendar</div>
      <div className="sgroup">
        <div className="row">
          <div className="row-main">
            <div className="row-label">Calendar website</div>
            <div className="row-sub">Open your full Google Calendar in the browser</div>
          </div>
          <button className="pill-btn primary" onClick={() => glide.send('open:url', 'https://calendar.google.com/')}>
            <Icon name="open" size={12} />Open
          </button>
        </div>
        <div className="row">
          <div className="row-main">
            <div className="row-label">Connection</div>
            <div className="row-sub">{c.connected ? (c.email || 'Connected to Google') : 'Read-only — events appear in your Todo list'}</div>
          </div>
          {c.connected
            ? <span className="status ok"><i />Connected</span>
            : pending
              ? <span className="status"><i />Waiting for Google…</span>
              : <span className="status"><i />Off</span>}
        </div>
        <div className="row col">
          <div className="row-label">OAuth client ID</div>
          <input
            className="field" value={cid} placeholder="xxxxx.apps.googleusercontent.com" spellCheck={false}
            onChange={(e) => setCid(e.target.value)}
            onBlur={() => cid !== (c.clientId || '') && saveConfig()}
          />
        </div>
        <div className="row col">
          <div className="row-label">OAuth client secret <span className="row-sub" style={{ display: 'inline' }}>(optional)</span></div>
          <input
            className="field" type="password" value={csec} placeholder="GOCSPX-…" spellCheck={false}
            onChange={(e) => setCsec(e.target.value)}
            onBlur={() => csec !== (c.clientSecret || '') && saveConfig()}
          />
        </div>
      </div>
      {c.lastError ? <div className="sgroup-foot cal-error"><Icon name="close" size={11} /><span>{c.lastError}</span></div> : null}
      {apiDisabled && enableApiUrl && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button
            className="pill-btn primary" style={{ flex: 1, height: 32, justifyContent: 'center', borderRadius: 11 }}
            onClick={() => glide.send('open:url', enableApiUrl)}
          >
            <Icon name="globe" size={13} />Enable Google Calendar API
          </button>
        </div>
      )}

      {!c.connected ? (
        <>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button
              className="pill-btn primary" style={{ flex: 1, height: 32, justifyContent: 'center', borderRadius: 11, opacity: !cid.trim() || pending ? 0.5 : 1 }}
              disabled={!cid.trim() || pending} onClick={connect}
            >
              <Icon name="globe" size={13} />{pending ? 'Waiting for Google…' : 'Connect Google Calendar'}
            </button>
          </div>
          <div className="sgroup-foot">
            One-time setup: create a project in Google Cloud Console, enable the Google Calendar API, configure the OAuth consent screen, and create an OAuth client ID of type “Desktop app”. Paste the client ID here and press Connect. Glide opens Google sign-in in your browser and receives the callback on a local loopback port. Access is read-only.
          </div>
        </>
      ) : (
        <>
          <div className="sgroup-label">Import to Todo</div>
          <div className="sgroup">
            <div className="row">
              <div className="row-main">
                <div className="row-label">Target Todo list</div>
                <div className="row-sub">Events are added as normal tasks</div>
              </div>
              {listOptions.length ? (
                <Select
                  className="sound-select" ariaLabel="Target Todo list"
                  value={c.targetList || listOptions[0].value} options={listOptions}
                  onChange={(v) => setOptions({ targetList: v })}
                />
              ) : <span className="row-val">Todo unavailable</span>}
            </div>
            <div className="row">
              <div className="row-main">
                <div className="row-label">Look ahead</div>
                <div className="row-sub">Events starting within this window</div>
              </div>
              <Select
                className="sound-select" ariaLabel="Look ahead window" value={String(c.windowDays || 14)}
                options={[{ value: '1', label: 'Today' }, { value: '3', label: '3 days' }, { value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }]}
                onChange={(v) => setOptions({ windowDays: Number(v) })}
              />
            </div>
            <div className="row">
              <div className="row-main">
                <div className="row-label">Last sync</div>
                <div className="row-sub">{c.lastSync ? new Date(c.lastSync).toLocaleString() : 'Not synced yet'}</div>
              </div>
              <button className="pill-btn primary" disabled={c.syncing} onClick={syncNow} style={{ opacity: c.syncing ? 0.5 : 1 }}>
                <Icon name="repeat" size={12} />{c.syncing ? 'Syncing…' : 'Sync now'}
              </button>
            </div>
          </div>

          <div className="sgroup-label">Calendars</div>
          <div className="sgroup">
            {c.calendars.length === 0 ? (
              <div className="row">
                <div className="row-main">
                  <div className="row-label">No calendars loaded</div>
                  <div className="row-sub">Refresh calendars or reconnect your account</div>
                </div>
                <button className="pill-btn" onClick={refreshCals}>Refresh</button>
              </div>
            ) : c.calendars.map((gcal) => (
              <div className="row" key={gcal.id}>
                <div className="row-main">
                  <div className="row-label"><span className="cal-dot" style={{ background: gcal.backgroundColor || 'var(--accent)' }} />{gcal.summary}</div>
                  <div className="row-sub">{gcal.primary ? 'Primary calendar' : gcal.id}</div>
                </div>
                <Switch on={!!gcal.selected} label={gcal.summary} onChange={(v) => setOptions({ selected: { [gcal.id]: v } })} />
              </div>
            ))}
            {c.calendars.length > 0 && (
              <div className="row">
                <div className="row-main">
                  <div className="row-label">Refresh list</div>
                  <div className="row-sub">Re-read calendars from Google</div>
                </div>
                <button className="pill-btn" onClick={refreshCals}>Refresh</button>
              </div>
            )}
          </div>
          <div className="sgroup-foot">
            Events sync every 5 minutes and when Glide opens. They appear as tasks like “Cal · 10:30 · Standup”. Cancelled or moved future events are removed; past events stay as normal tasks.
          </div>

          <div className="sgroup-label">Account</div>
          <div className="sgroup">
            <div className="row">
              <div className="row-main">
                <div className="row-label">Connected as</div>
                <div className="row-sub">{c.email || 'Google account'}</div>
              </div>
              <button className="pill-btn" onClick={disconnect} style={{ color: '#ff6b5e' }}>Disconnect</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
