// Cloud sync of progress (Phase 5). No login: each name has a sync code, made on the
// first device. Another device with the same name needs that code once. Progress is
// still saved on the device first, so the app works offline; the cloud copy is merged
// in when the phone is online.

const SYNC_CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const Sync = {
  name: null,
  state: 'idle', // idle | syncing | ok | offline | needs_code | error
  timer: null,
  onChange: () => {},
  onMerged: () => {},

  codeKey(name) {
    return `theory-practice:sync:${name}`;
  },

  getCode(name = this.name) {
    return localStorage.getItem(this.codeKey(name));
  },

  setState(s) {
    this.state = s;
    this.onChange(s);
  },

  newCode() {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return [...bytes].map((b) => SYNC_CODE_LETTERS[b % SYNC_CODE_LETTERS.length]).join('');
  },

  async call(code, data, keepalive = false) {
    const cfg = window.THEORY_CONFIG;
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/theory_progress_sync`, {
      method: 'POST',
      keepalive,
      headers: {
        apikey: cfg.supabaseKey,
        Authorization: `Bearer ${cfg.supabaseKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_name: this.name, p_key: code, p_data: data }),
    });
    if (!res.ok) throw new Error(`sync ${res.status}`);
    return res.json();
  },

  // Called when a name is chosen: pull the cloud copy, merge, push the result.
  async start(name) {
    this.name = name;
    clearTimeout(this.timer);
    await this.fullSync();
  },

  async fullSync() {
    const name = this.name;
    if (!name) return;
    let code = this.getCode(name);
    this.setState('syncing');
    try {
      const probe = await this.call(code || 'NO-CODE-YET', null);
      if (name !== this.name) return;
      if (probe.status === 'none') {
        // First device for this name: make a code and upload what is here.
        if (!code) {
          code = this.newCode();
          localStorage.setItem(this.codeKey(name), code);
        }
        await this.call(code, loadProgress());
        this.setState('ok');
        return;
      }
      if (probe.status === 'wrong_key') {
        this.setState('needs_code');
        return;
      }
      if (probe.status === 'ok') {
        const merged = mergeProgress(loadProgress(), probe.data || {});
        saveProgress(merged, false);
        this.onMerged();
        await this.call(code, merged);
        this.setState('ok');
        return;
      }
      this.setState('error');
    } catch (e) {
      if (name === this.name) this.setState('offline');
    }
  },

  // Enter the code shown on the first device. Returns true when it matched.
  async useCode(raw) {
    const code = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 8) return false;
    try {
      const res = await this.call(code, null);
      if (res.status !== 'ok') return false;
      localStorage.setItem(this.codeKey(this.name), code);
      await this.fullSync();
      return true;
    } catch (e) {
      this.setState('offline');
      return false;
    }
  },

  // After each local save: upload a few seconds later, so a run of answers is one upload.
  schedule() {
    if (!this.name || this.state === 'needs_code') return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.push(), 3000);
  },

  async push(keepalive = false) {
    clearTimeout(this.timer);
    this.timer = null;
    const code = this.getCode();
    if (!this.name || !code || this.state === 'needs_code') return;
    if (this.state === 'offline' || this.state === 'error') {
      // Something may have changed elsewhere while we were offline: merge first.
      if (!keepalive) {
        await this.fullSync();
        return;
      }
    }
    try {
      const res = await this.call(code, loadProgress(), keepalive);
      if (res.status === 'wrong_key') this.setState('needs_code');
      else if (res.status === 'saved' || res.status === 'created') this.setState('ok');
      else this.setState('error');
    } catch (e) {
      this.setState('offline');
    }
  },

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
    this.name = null;
    this.setState('idle');
  },
};

// Merges two progress copies (this device and the cloud) without losing answers.
function mergeProgress(a, b) {
  const out = { answers: {}, days: [], exams: [], bookmarks: {}, daily: {}, settings: {} };

  const answers = { ...(b.answers || {}) };
  Object.entries(a.answers || {}).forEach(([id, x]) => {
    const y = answers[id];
    if (!y) { answers[id] = x; return; }
    // The copy with more attempts is newer; on a tie keep the later one.
    if ((x.seen || 0) > (y.seen || 0)) answers[id] = x;
    else if ((x.seen || 0) === (y.seen || 0) && (x.t || 0) >= (y.t || 0)) answers[id] = x;
    // Keep a historical success even when the other device has a newer mistake.
    if (x.solvedB || y.solvedB || x.correct || y.correct) answers[id] = { ...answers[id], solvedB: true };
  });
  out.answers = answers;

  out.days = [...new Set([...(a.days || []), ...(b.days || [])])].sort();

  const exams = new Map();
  [...(b.exams || []), ...(a.exams || [])].forEach((r) => exams.set(r.at, r));
  out.exams = [...exams.values()].sort((x, y) => (x.at < y.at ? -1 : 1)).slice(-30);

  const marks = { ...(b.bookmarks || {}) };
  Object.entries(a.bookmarks || {}).forEach(([id, x]) => {
    const y = marks[id];
    if (!y || (x.t || 0) >= (y.t || 0)) marks[id] = x;
  });
  out.bookmarks = marks;

  // Questions answered per day: each device counts its own, so keep the larger count.
  const daily = { ...(b.daily || {}) };
  Object.entries(a.daily || {}).forEach(([day, n]) => {
    daily[day] = Math.max(daily[day] || 0, n || 0);
  });
  out.daily = daily;

  // Settings (the daily goal): the later change wins.
  const sa = a.settings || {};
  const sb = b.settings || {};
  out.settings = (sa.t || 0) >= (sb.t || 0) ? { ...sa } : { ...sb };

  return out;
}

window.addEventListener('online', () => {
  if (Sync.name && Sync.state === 'offline') Sync.fullSync();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && Sync.timer) Sync.push(true);
});
