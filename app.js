// Theory app: name pick (no login), home with a daily goal, learn and practice sessions,
// mock exam, mistakes and saved questions, progress, settings (goal, theme, sync code).
// Questions come from questions.json. Progress is saved on the device and synced to
// Supabase (see sync.js). The look follows the keyboard app.

const NAME_KEY = 'theory-practice:name';
const LETTERS = ['א', 'ב', 'ג', 'ד'];
const DEFAULT_GOAL = 20;
const CATEGORY_ICONS = {
  'חוקי התנועה': '🚦',
  'תמרורים': '⛔',
  'בטיחות': '🦺',
  'הכרת הרכב': '🔧',
};
const LICENCE_NAMES = {
  A: 'אופנוע (A)',
  B: 'רכב פרטי (B)',
  C1: 'משאית קלה (C1)',
  C: 'משאית כבדה (C)',
  D: 'אוטובוס (D)',
  '1': 'טרקטור (1)',
};

// DOM
const $ = (id) => document.getElementById(id);
const nameScreen = $('name-screen');
const nameForm = $('name-form');
const nameInput = $('name-input');
const app = $('app');
const tabbar = $('tabbar');
const switchUser = $('switch-user');
const greeting = $('greeting');
const openSettings = $('open-settings');
const loading = $('loading');
const loadError = $('load-error');

let currentName = null;
let questions = [];
let byId = new Map();
let categories = [];
let session = null;
let answered = false;

// ---------- Navigation ----------

// Moving between screens, like a phone app (styles.css, "Screen transitions"):
// - between the bottom tabs: a quick fade, the new screen rising a little into place;
// - into a quiz, an exam or the settings: the new screen slides in over the whole width (from the left,
//   in Hebrew) and the one behind moves aside and dims; coming out of them, the reverse.
// The top bar and the tabs stay put. Off in settings (✨ תחושה).
const DEEP_SCREENS = { quiz: 1, exam: 1, settings: 1 };
let swapping = false;
let pendingScroll = null;

function visibleScreen() {
  const v = document.querySelector('[data-screen]:not([hidden])');
  return v ? v.dataset.screen : null;
}

function swapScreen(name) {
  document.querySelectorAll('[data-screen]').forEach((s) => {
    s.hidden = s.dataset.screen !== name;
  });
  // The running exam and its results belong to the mock-exam tab.
  const tab = name === 'exam' ? 'mock' : name;
  document.querySelectorAll('.tabbar button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (pendingScroll !== null) window.scrollTo(0, pendingScroll);
  pendingScroll = null;
}

function showScreen(name) {
  const from = visibleScreen();
  const d = document.documentElement;
  if (swapping) {
    // A second change before the first one was drawn: the newest one wins.
    swapScreen(name);
    return;
  }
  if (!from || from === name || !motionAllowed() || !document.startViewTransition || d.dataset.motion === 'off' || document.visibilityState !== 'visible') {
    swapScreen(name);
    return;
  }
  const kind = DEEP_SCREENS[name] && !DEEP_SCREENS[from] ? 'push' : DEEP_SCREENS[from] && !DEEP_SCREENS[name] ? 'pop' : 'tab';
  const tabs = Array.from(document.querySelectorAll('[data-tab]'), b => b.dataset.tab);
  d.style.setProperty('--tab-offset', tabs.indexOf(name) > tabs.indexOf(from) ? '-28px' : '28px');
  d.dataset.vt = kind;
  swapping = true;
  try {
    const t = document.startViewTransition(() => {
      swapping = false;
      swapScreen(name);
    });
    t.finished.finally(() => {
      swapping = false;
      if (d.dataset.vt === kind) delete d.dataset.vt;
    });
  } catch (e) {
    swapping = false;
    swapScreen(name);
  }
}

// To the top of the screen being opened: after the change when one is on its way (so the screen she is
// leaving doesn't jump first), at once otherwise.
function scrollTop() {
  if (swapping) pendingScroll = 0;
  else window.scrollTo(0, 0);
}

tabbar.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  const tab = btn.dataset.tab;
  if (tab === 'learn') renderLearn();
  if (tab === 'practice') renderPracticeForm();
  if (tab === 'progress') renderProgress();
  if (tab === 'review') renderReview();
  if (tab === 'mock') {
    if (exam) {
      showScreen('exam');
      return;
    }
    renderMock();
  }
  showScreen(tab);
});

// ---------- Name ----------

function enterApp(name) {
  currentName = name;
  Sync.start(name);
  greeting.textContent = `${name}, כל יום קצת תרגול עושה הבדל.`;
  nameScreen.hidden = true;
  app.hidden = false;
  tabbar.hidden = false;
  openSettings.hidden = false;
  if (!restoreView(name)) {
    renderLearn();
    showScreen('learn');
  }
}

function showNamePicker() {
  currentName = null;
  app.hidden = true;
  tabbar.hidden = true;
  openSettings.hidden = true;
  nameScreen.hidden = false;
  nameInput.focus();
}

nameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name) return;
  localStorage.setItem(NAME_KEY, name);
  enterApp(name);
});

openSettings.addEventListener('click', () => goToTab('settings'));

switchUser.addEventListener('click', () => {
  if (reminderPrefs().on) turnRemindersOff().catch(() => {});
  if (Sync.timer) Sync.push(true);
  Sync.stop();
  $('sync-banner').hidden = true;
  localStorage.removeItem(NAME_KEY);
  nameInput.value = '';
  showNamePicker();
});

// ---------- Progress (on device) ----------

function progressKey() {
  return `theory-practice:progress:${currentName}`;
}

function emptyProgress() {
  return { answers: {}, days: [], exams: [], bookmarks: {}, daily: {}, settings: {} };
}

function loadProgress() {
  try {
    const p = JSON.parse(localStorage.getItem(progressKey()));
    if (!p || !p.answers) return emptyProgress();
    return {
      answers: p.answers,
      days: p.days || [],
      exams: p.exams || [],
      bookmarks: p.bookmarks || {},
      daily: p.daily || {},
      settings: p.settings || {},
    };
  } catch (e) {
    return emptyProgress();
  }
}

// Saves on the device, then uploads to the cloud a few seconds later.
function saveProgress(p, sync = true) {
  localStorage.setItem(progressKey(), JSON.stringify(p));
  if (sync) Sync.schedule();
}

function todayKey(date = new Date()) {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

function recordAnswer(id, ok) {
  const p = loadProgress();
  const a = p.answers[id] || { seen: 0, correct: 0 };
  const firstB = ok && !a.correct && !a.solvedB && byId.get(id)?.licences.includes('B');
  if (firstB) a.solvedB = true;
  const wasInReview = needsReview(a);
  a.seen += 1;
  if (ok) a.correct += 1;
  a.last = ok;
  a.t = Date.now();
  // Mistakes list: a wrong answer adds the question; two right answers in a row remove it.
  a.streak = ok ? (a.streak || 0) + 1 : 0;
  if (!ok) a.review = true;
  else if (wasInReview) a.review = a.streak < 2;
  else a.review = false;
  p.answers[id] = a;
  const today = todayKey();
  const newDay = !p.days.includes(today);
  if (newDay) p.days.push(today);
  const goal = getGoal(p);
  const before = p.daily[today] || 0;
  p.daily[today] = before + 1;
  saveProgress(p);

  if (firstB) {
    const {count, stages, total} = bProgress(p);
    const award = stages.slice().reverse().find(s => s.at === count);
    if (award) {
      showToast(award.icon + ' ' + award.label + ' · ' + count + ' מתוך ' + total);
      const toast = $('toast');
      if (motionAllowed() && toast.animate) toast.animate([
        {scale: '.83',opacity:0},{scale:'1.05',opacity:1},{scale:'1'}
      ], {duration:430,easing:'ease-out'});
      return;
    }
  }
  // Small celebrations: the daily goal, and a streak that grows today.
  if (before < goal && before + 1 >= goal) {
    showToast(`🎉 הגעת ליעד של היום: ${goal} שאלות!`);
  } else if (newDay) {
    const streak = currentStreak(p.days);
    if (streak >= 2) showToast(`🔥 ${streak} ימים ברצף! ממשיכות.`);
  }
}

function getGoal(p = loadProgress()) {
  const g = p.settings && Number(p.settings.goal);
  return g > 0 ? g : DEFAULT_GOAL;
}

function todayCount(p = loadProgress()) {
  return p.daily[todayKey()] || 0;
}

let toastTimer = null;
function showToast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

// Older saves have no review flag: a question whose last answer was wrong counts as a mistake.
function needsReview(a) {
  if (!a) return false;
  if (typeof a.review === 'boolean') return a.review;
  return a.last === false;
}

function mistakeIds() {
  const p = loadProgress();
  return Object.keys(p.answers)
    .filter((id) => needsReview(p.answers[id]))
    .map(Number)
    .filter((id) => byId.has(id))
    .sort((x, y) => x - y);
}

// ---------- Saved questions (bookmarks) ----------

function isSaved(id) {
  const m = loadProgress().bookmarks[id];
  return Boolean(m && m.on);
}

function toggleSaved(id) {
  const p = loadProgress();
  const on = !(p.bookmarks[id] && p.bookmarks[id].on);
  p.bookmarks[id] = { on, t: Date.now() };
  saveProgress(p);
  return on;
}

function savedIds() {
  const p = loadProgress();
  return Object.keys(p.bookmarks)
    .filter((id) => p.bookmarks[id].on)
    .map(Number)
    .filter((id) => byId.has(id))
    .sort((x, y) => x - y);
}

function paintSaveButton(btn, id) {
  const on = isSaved(id);
  btn.classList.toggle('on', on);
  btn.textContent = on ? '★ שמורה' : '☆ שמירה';
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

// Streak: consecutive study days, counting back from today (or yesterday if today has none yet).
function currentStreak(days) {
  const set = new Set(days);
  let day = new Date();
  if (!set.has(todayKey(day))) day.setDate(day.getDate() - 1);
  let streak = 0;
  while (set.has(todayKey(day))) {
    streak += 1;
    day.setDate(day.getDate() - 1);
  }
  return streak;
}

// ---------- Questions ----------

async function loadQuestions() {
  const res = await fetch('questions.json');
  if (!res.ok) throw new Error('questions not loaded');
  const data = await res.json();
  questions = data.questions;
  byId = new Map(questions.map((q) => [q.id, q]));
  const cats = [...new Set(questions.map((q) => q.category))];
  categories = cats.map((name) => ({
    name,
    ids: questions.filter((q) => q.category === name).map((q) => q.id),
  }));
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function answeredCount(ids) {
  const p = loadProgress();
  return ids.filter((id) => p.answers[id]).length;
}

// ---------- Home: greeting, today, readiness, a tip, topics (Phase 6) ----------

const CHEER_RIGHT = ['מצוין! 👏', 'נכון מאוד!', 'יפה! ✨', 'בדיוק כך!', 'כל הכבוד!', 'את שולטת בזה! 💪', 'תשובה נכונה ✓'];
const CHEER_WRONG = [
  'לא נורא, ככה לומדים.',
  'טעות היא חלק מהלמידה. השאלה נשמרה לחזרה.',
  'כמעט! בפעם הבאה זה יישב.',
  'זה בסדר. ההסבר למטה יעזור לזכור 👇',
  'עכשיו את כבר יודעת את התשובה.',
];
const DAY_LETTERS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function timeGreeting() {
  const h = new Date().getHours();
  if (h < 5) return 'לילה טוב';
  if (h < 12) return 'בוקר טוב';
  if (h < 17) return 'צהריים טובים';
  if (h < 21) return 'ערב טוב';
  return 'לילה טוב';
}

// The pool for licence B: the daily practice, readiness and coverage use it.
// Coverage is cumulative. Repeats affect accuracy but never earn a second point.
function bProgress(p) {
  const ids = [...new Set(poolB())];
  const pending = ids.filter(id => !(p.answers[id]?.correct > 0 || p.answers[id]?.solvedB));
  const total = ids.length;
  const count = total - pending.length;
  const stages = [
    [1, '🚦', 'יצאת לדרך'], [Math.ceil(total / 10), '🛣️', 'עשירית הדרך'],
    [Math.ceil(total / 4), '🧭', 'רבע מהמאגר'], [Math.ceil(total / 2), '🏁', 'חצי דרך'],
    [Math.ceil(total * .75), '⭐', 'שלושה רבעים'], [Math.ceil(total * .9), '🏅', 'ישורת אחרונה'],
    [total, '🏆', 'כל המאגר'],
  ].map(([at, icon, label]) => ({at, icon, label}));
  return {count, total, pending, stages, next: stages.find(s => s.at > count)};
}

function renderRoad(p, compact) {
  const {count, total, pending, stages, next} = bProgress(p);
  if (!total) return null;
  const box = el(compact ? 'button' : 'section', 'card b-road');
  const line = el('span', 'road-line');
  line.append(el('strong', '', 'רישיון B · פתרת נכון'), el('bdi', '', count + ' / ' + total));
  line.lastChild.dir = 'ltr';
  const track = el('span', 'road-track');
  const fill = el('span', '');
  fill.style.width = (100 * count / total) + '%';
  track.append(fill);
  box.append(line, track, el('span','small',next
    ? next.icon + ' עוד ' + (next.at - count) + ' להישג הבא · ' + next.label
    : '🏆 ענית נכון על כל השאלות במאגר!'));
  if (compact) {
    box.type = 'button';
    box.addEventListener('click', () => goToTab('progress'));
  } else {
    const shelf = el('div','road-shelf');
    stages.forEach(({at, icon, label}) => {
      const badge = el('div', count >= at ? 'earned' : '');
      badge.append(el('span','',icon), el('strong','',label), el('small','',count >= at ? '✓ ' + at : 'עוד ' + (at-count)));
      shelf.append(badge);
    });
    box.append(shelf, el('p','small muted','כל שאלה נספרת פעם אחת, גם אם טעית בה אחר כך. ההישגים כוללים גם מבחני דמה.'));
    if (pending.length) {
      const go = el('button','primary','תרגול ממוקד · רק שאלות שעוד לא פתרת נכון');
      go.type = 'button';
      go.addEventListener('click', () => startSession(shuffle(pending).slice(0,10),'בדרך להישג הבא','progress'));
      box.append(go);
    }
  }
  return box;
}

function poolB() {
  return questions.filter((q) => q.licences.includes('B')).map((q) => q.id);
}

function firstUnseenIndex(ids, p) {
  const i = ids.findIndex((id) => !p.answers[id]);
  return i < 0 ? 0 : i;
}

// A ring of today's questions against the goal (same idea as the keyboard app's ring).
function goalRing(done, goal, size = 64) {
  const ns = 'http://www.w3.org/2000/svg';
  const frac = Math.min(1, done / goal);
  const full = frac >= 1;
  const r = 40;
  const c = 2 * Math.PI * r;
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', 'ring');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${done} מתוך ${goal} שאלות היום`);
  const back = document.createElementNS(ns, 'circle');
  back.setAttribute('cx', 50); back.setAttribute('cy', 50); back.setAttribute('r', r);
  back.setAttribute('fill', 'none'); back.setAttribute('stroke', 'var(--accent-soft)'); back.setAttribute('stroke-width', 11);
  const arc = document.createElementNS(ns, 'circle');
  arc.setAttribute('cx', 50); arc.setAttribute('cy', 50); arc.setAttribute('r', r);
  arc.setAttribute('fill', 'none');
  arc.setAttribute('stroke', full ? 'var(--good)' : 'var(--accent)');
  arc.setAttribute('stroke-width', 11);
  arc.setAttribute('stroke-linecap', 'round');
  arc.setAttribute('stroke-dasharray', `${c * frac} ${c}`);
  arc.setAttribute('transform', 'rotate(-90 50 50)');
  const t1 = document.createElementNS(ns, 'text');
  t1.setAttribute('x', 50); t1.setAttribute('y', full ? 58 : 52);
  t1.setAttribute('text-anchor', 'middle');
  t1.setAttribute('font-size', full ? 30 : 24);
  t1.setAttribute('font-weight', 800);
  t1.setAttribute('fill', full ? 'var(--good)' : 'var(--foreground)');
  t1.textContent = full ? '✓' : String(done);
  svg.append(back, arc, t1);
  if (!full) {
    const t2 = document.createElementNS(ns, 'text');
    t2.setAttribute('x', 50); t2.setAttribute('y', 70);
    t2.setAttribute('text-anchor', 'middle');
    t2.setAttribute('font-size', 12);
    t2.setAttribute('fill', 'var(--muted)');
    t2.textContent = `/ ${goal}`;
    svg.appendChild(t2);
  }
  return svg;
}

// Bars for the last 7 days, oldest on the left (like the keyboard app).
function dayBars(p, goal) {
  const wrap = el('div', 'day-bars');
  wrap.dir = 'ltr';
  wrap.setAttribute('aria-hidden', 'true');
  const days = new Set(p.days);
  const counts = [];
  for (let back = 6; back >= 0; back -= 1) {
    const d = new Date();
    d.setDate(d.getDate() - back);
    const key = todayKey(d);
    // Days studied before daily counts were kept show as a small bar.
    let n = p.daily[key];
    if (n === undefined) n = days.has(key) ? Math.ceil(goal * 0.2) : 0;
    counts.push({ key, n, letter: DAY_LETTERS[d.getDay()], today: back === 0 });
  }
  const max = Math.max(goal, ...counts.map((x) => x.n));
  counts.forEach((x) => {
    const col = el('div', 'day-bar');
    const bar = el('i', x.n >= goal ? 'full' : x.n ? 'some' : '');
    bar.style.height = `${Math.max(4, (x.n / max) * 28)}px`;
    const lbl = el('span', x.today ? 'today' : '', x.letter);
    col.append(bar, lbl);
    wrap.appendChild(col);
  });
  return wrap;
}

function readiness(p) {
  const recent = p.exams.slice(-3);
  const pool = poolB();
  const seen = pool.filter((id) => p.answers[id]).length;
  const coverage = pool.length ? Math.round((seen / pool.length) * 100) : 0;
  if (!recent.length) return { pct: null, coverage, seen, total: pool.length, exams: 0 };
  const avg = recent.reduce((sum, r) => sum + r.score / r.total, 0) / recent.length;
  const pct = Math.round(avg * 100);
  const ready = pct >= Math.ceil((EXAM_PASS / EXAM_COUNT) * 100) && recent[recent.length - 1].passed;
  return { pct, ready, coverage, seen, total: pool.length, exams: recent.length };
}

// Picks questions for the daily practice and the mock exam. Mostly ones she has not
// answered yet; each place has a small chance (reviewShare) to be a question from the
// review tab (mistakes and saved), so some days have a few and some have none. If new
// questions run out, ones she saw long ago come first (with some luck mixed in), and
// ones she saw in the last day come last. The final order is fully shuffled.
const DAY_MS = 24 * 60 * 60 * 1000;

function mixIds(pool, count, reviewShare) {
  const p = loadProgress();
  const inReview = new Set([...mistakeIds(), ...savedIds()]);
  const unseen = [];
  const review = [];
  const seen = [];
  pool.forEach((id) => {
    if (inReview.has(id)) review.push(id);
    else if (!p.answers[id]) unseen.push(id);
    else seen.push(id);
  });

  let reviewN = 0;
  for (let i = 0; i < count; i += 1) if (Math.random() < reviewShare) reviewN += 1;
  reviewN = Math.min(reviewN, review.length);

  const now = Date.now();
  const age = (id) => Math.max(0, now - (p.answers[id].t || 0));
  const seenOrder = seen
    .map((id) => ({ id, recent: age(id) < DAY_MS, w: Math.random() * (age(id) + DAY_MS) }))
    .sort((x, y) => x.recent - y.recent || y.w - x.w)
    .map((x) => x.id);

  const reviewMix = shuffle(review);
  const picked = [
    ...reviewMix.slice(0, reviewN),
    ...shuffle(unseen).slice(0, count - reviewN),
  ];
  // Not enough new questions: fill with older ones, then the rest of the review list.
  const fill = [...seenOrder, ...reviewMix.slice(reviewN)];
  for (let i = 0; picked.length < count && i < fill.length; i += 1) picked.push(fill[i]);
  return shuffle(picked);
}

// Daily practice, licence B.
function dailyIds(count) {
  return mixIds(poolB(), count, 0.25);
}

function startDaily() {
  const p = loadProgress();
  const goal = getGoal(p);
  const left = goal - todayCount(p);
  const count = left > 0 ? left : 10;
  startSession(dailyIds(count), 'תרגול יומי', 'learn');
}

function renderLearn() {
  const p = loadProgress();
  const goal = getGoal(p);
  const done = todayCount(p);
  const streak = currentStreak(p.days);
  $('home-greeting').textContent = `${timeGreeting()}, ${currentName} 🚗`;

  // Today: the big button, the ring, the streak and the week.
  const today = $('today-card');
  today.textContent = '';
  const cta = el('button', 'today-cta');
  cta.type = 'button';
  const reached = done >= goal;
  cta.append(
    el('span', 'cta-icon', reached ? '✨' : '▶'),
    el('span', 'cta-title', reached ? 'עוד 10 שאלות' : 'תרגול יומי'),
    el('span', 'cta-sub', reached
      ? 'היעד של היום הושג 🎉 אפשר להמשיך'
      : done
        ? goal - done === 1 ? 'עוד שאלה אחת עד היעד של היום' : `עוד ${goal - done} שאלות עד היעד של היום`
        : `${goal} שאלות, כמה דקות ביום`),
  );
  cta.addEventListener('click', startDaily);

  const stats = el('button', 'today-stats');
  stats.type = 'button';
  stats.setAttribute('aria-label', 'פתיחת מסך ההתקדמות');
  stats.style.border = 'none';
  stats.style.width = '100%';
  stats.style.textAlign = 'start';
  stats.style.color = 'inherit';
  stats.style.font = 'inherit';
  stats.appendChild(goalRing(done, goal));
  const txt = el('div', 'today-text');
  const line = el('div', 'today-line');
  line.append(
    el('span', '', done ? `${done} שאלות היום` : 'עוד לא היום'),
    el('span', 'small', streak ? `🔥 ${streak} ${streak === 1 ? 'יום' : 'ימים'}` : ''),
  );
  txt.append(line, dayBars(p, goal));
  stats.appendChild(txt);
  stats.addEventListener('click', () => goToTab('progress'));
  today.append(cta, stats);
  const prior = new Date();
  prior.setDate(prior.getDate() - 1);
  const key = todayKey(prior);
  const yesterday = p.daily[key];
  const missed = yesterday === undefined
    ? !p.days.includes(key) && Object.keys(p.daily).some(k => k < key)
    : yesterday < goal;
  const bonus = Math.min(3, Math.ceil(goal / 5));
  const extra = goal + bonus - done;
  if (missed && extra > 0) {
    const offer = el('button', 'bonus-round');
    offer.type = 'button';
    offer.append(
      el('strong', '', reached ? 'כל הכבוד, הגעת ליעד!' :
        yesterday ? 'אתמול התקדמת חלק מהדרך' : 'אתמול לא נרשם תרגול'),
      el('span', '', reached
        ? extra === 1 ? 'בא לך עוד שאלה אחת?' : `בא לך עוד ${extra} שאלות בונוס?`
        : `רוצה להוסיף קצת היום? תרגול של ${extra} שאלות כולל בונוס`),
    );
    offer.addEventListener('click', () => startSession(dailyIds(extra), 'תרגול עם בונוס', 'learn'));
    today.append(offer);
  } else if (reached) {
    today.append(el('div', 'bonus-round', missed ? '✨ השלמת גם את הבונוס! כל הכבוד' :
      `✨ ענית היום על ${done} שאלות. כל הכבוד!`));
  }

  const road = renderRoad(p, true);
  if (road) today.append(road);
  renderReadiness(p);
  renderIdea(p);
  renderCategories(p);
  renderInstall($('install-home'), true);
}

function renderReadiness(p) {
  const box = $('readiness-card');
  box.textContent = '';
  const r = readiness(p);
  const card = el('div', 'card readiness');
  const head = el('div', 'readiness-head');
  head.appendChild(el('b', '', '🎯 מוכנות למבחן'));
  if (r.pct === null) {
    card.appendChild(head);
    card.appendChild(el('p', 'muted small', 'מבחן דמה אחד יראה לך איפה את עומדת. אפשר גם בלי להתכונן.'));
    const go = el('button', 'soft', '📝 למבחן דמה');
    go.type = 'button';
    go.addEventListener('click', () => goToTab('mock'));
    card.appendChild(go);
  } else {
    head.appendChild(el('span', `readiness-pct${r.ready ? ' ready' : ''}`, `${r.pct}%`));
    card.appendChild(head);
    const meter = el('div', 'meter');
    meter.setAttribute('role', 'img');
    meter.setAttribute('aria-label', `ממוצע ${r.pct}% במבחני הדמה האחרונים, מעבר ב-87%`);
    const fill = el('i', r.ready ? 'ready' : '');
    fill.style.width = `${Math.min(100, r.pct)}%`;
    const passLine = el('span', 'pass-line');
    passLine.style.insetInlineStart = `${Math.round((EXAM_PASS / EXAM_COUNT) * 100)}%`;
    meter.append(fill, passLine);
    card.appendChild(meter);
    let msg;
    if (r.ready) msg = 'את מוכנה למבחן! ממוצע מעל ציון המעבר במבחני הדמה האחרונים.';
    else if (r.pct >= 75) msg = 'כמעט שם. עוד כמה מבחני דמה וחזרה על הטעויות.';
    else msg = 'בדרך הנכונה. תרגול יומי וחזרה על הטעויות יעלו את הציון.';
    card.appendChild(el('p', 'small', msg));
    card.appendChild(el('p', 'muted small', `לפי ${r.exams === 1 ? 'מבחן הדמה האחרון' : `${r.exams} מבחני הדמה האחרונים`}. הקו מסמן את ציון המעבר (26 מתוך 30).`));
  }
  card.appendChild(el('p', 'muted small', `לרישיון B: ראית ${r.seen} מתוך ${r.total} שאלות (${r.coverage}%)`));
  box.appendChild(card);
}

// One tip for today, picked from what would help most right now.
function renderIdea(p) {
  const box = $('idea-card');
  box.textContent = '';
  const idea = chooseIdea(p);
  if (!idea) return;
  const b = el('button', 'idea');
  b.type = 'button';
  const text = el('div', 'idea-text');
  text.append(el('div', 'idea-title', idea.title), el('div', 'idea-sub', idea.sub));
  b.append(el('span', 'idea-icon', idea.icon), text, el('span', 'idea-go', 'קדימה ▶'));
  b.addEventListener('click', idea.go);
  box.appendChild(b);
}

function chooseIdea(p) {
  const mistakes = mistakeIds();
  if (mistakes.length >= 3) {
    return {
      icon: '🔁',
      title: `חזרה על ${mistakes.length} טעויות`,
      sub: 'שאלות שטעית בהן מחכות לך. שתי תשובות נכונות ברצף, והן יוצאות מהרשימה.',
      go: () => startSession(shuffle(mistakes).slice(0, 15), 'הטעויות שלי', 'review'),
    };
  }
  // The weakest topic, once there are enough answers to tell.
  const stats = categories.map((cat) => {
    let seen = 0;
    let correct = 0;
    let distinct = 0;
    cat.ids.forEach((id) => {
      const a = p.answers[id];
      if (!a) return;
      distinct += 1;
      seen += a.seen;
      correct += a.correct;
    });
    return { cat, distinct, acc: seen ? correct / seen : 1, coverage: distinct / cat.ids.length };
  });
  const weak = stats.filter((x) => x.distinct >= 15 && x.acc < 0.8).sort((a, b) => a.acc - b.acc)[0];
  if (weak) {
    const ids = weak.cat.ids.filter((id) => byId.get(id).licences.includes('B'));
    return {
      icon: CATEGORY_ICONS[weak.cat.name] || '💡',
      title: `לחזק את ${weak.cat.name}`,
      sub: `דיוק של ${Math.round(weak.acc * 100)}% בנושא הזה. 10 שאלות ממנו יעזרו.`,
      go: () => startSession(shuffle(ids).slice(0, 10), weak.cat.name, 'practice'),
    };
  }
  const answered = Object.keys(p.answers).length;
  const lastExam = p.exams[p.exams.length - 1];
  const daysSinceExam = lastExam ? (Date.now() - new Date(lastExam.at).getTime()) / 86400000 : Infinity;
  if (answered >= 80 && daysSinceExam > 3) {
    return {
      icon: '📝',
      title: 'הגיע הזמן למבחן דמה',
      sub: lastExam ? 'עברו כמה ימים מהמבחן האחרון. בואי נראה כמה התקדמת.' : 'כבר ענית על הרבה שאלות. מבחן יראה איפה את עומדת.',
      go: () => goToTab('mock'),
    };
  }
  const least = stats.slice().sort((a, b) => a.coverage - b.coverage)[0];
  if (least && least.coverage < 1) {
    const ids = [...least.cat.ids].sort((a, b) => a - b);
    return {
      icon: CATEGORY_ICONS[least.cat.name] || '📚',
      title: `להמשיך ללמוד ${least.cat.name}`,
      sub: `ראית ${Math.round(least.coverage * 100)}% מהשאלות בנושא הזה. ממשיכים מאיפה שעצרת.`,
      go: () => startSession(ids, least.cat.name, 'learn', firstUnseenIndex(ids, p)),
    };
  }
  return null;
}

function renderCategories(p) {
  const list = $('category-list');
  list.textContent = '';
  categories.forEach((cat) => {
    const ids = [...cat.ids].sort((a, b) => a - b);
    const done = ids.filter((id) => p.answers[id]).length;
    const row = el('div', 'category-row');
    const icon = el('span', 'cat-icon', CATEGORY_ICONS[cat.name] || '📚');
    icon.setAttribute('aria-hidden', 'true');
    const info = el('div');
    info.append(el('strong', '', cat.name), el('div', 'muted small', `${done} מתוך ${ids.length} שאלות`));
    const btn = el('button', 'soft', done === 0 ? 'להתחיל' : done >= ids.length ? 'שוב' : 'להמשיך');
    btn.type = 'button';
    btn.setAttribute('aria-label', `${btn.textContent}: ${cat.name}`);
    btn.addEventListener('click', () => {
      const start = done >= ids.length ? 0 : firstUnseenIndex(ids, p);
      startSession(ids, cat.name, 'learn', start);
    });
    const bar = el('div', 'bar');
    const fill = el('div', 'bar-fill');
    fill.style.width = `${(done / ids.length) * 100}%`;
    bar.appendChild(fill);
    row.append(icon, info, btn, bar);
    list.appendChild(row);
  });
}

// ---------- Settings: goal, theme, sync, install (Phase 6 and 7) ----------

const THEME_KEY = 'theory-practice:theme';
const THEMES = [
  { id: 'pastel', he: 'פסטל רך', about: 'ורוד ומנטה, אותיות עגולות', swatch: ['#fff6f4', '#ffffff', '#c9466e', '#2e8c79'], bar: '#fff6f4' },
  { id: 'ivory', he: 'שנהב', about: 'חם ורגוע, כותרות קלאסיות', swatch: ['#faf6ef', '#ffffff', '#7b3f2a', '#b8892d'], bar: '#faf6ef' },
  { id: 'night', he: 'לילה', about: 'כהה עם זהב, נעים בערב', swatch: ['#14121c', '#211d2e', '#e2b04a', '#4fc1b0'], bar: '#14121c' },
  { id: 'sage', he: 'מרווה', about: 'ירוקים רגועים ללמידה', swatch: ['#f3f5ef', '#ffffff', '#3f7a5a', '#cf7a4f'], bar: '#f3f5ef' },
  { id: 'lavender', he: 'לבנדר', about: 'סגול ותכלת', swatch: ['#f7f5fb', '#ffffff', '#5b3fa0', '#14a39a'], bar: '#f7f5fb' },
  { id: 'auto', he: 'אוטומטי', about: 'פסטל ביום, לילה כשהטלפון במצב כהה', swatch: ['#fff6f4', '#14121c', '#c9466e', '#e2b04a'], bar: '#fff6f4' },
];

function getThemeChoice() {
  try {
    const v = JSON.parse(localStorage.getItem(THEME_KEY) || '"pastel"');
    return THEMES.some((t) => t.id === v) ? v : 'pastel';
  } catch (e) {
    return 'pastel';
  }
}

function applyTheme(choice) {
  const dark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  const id = choice === 'auto' ? (dark ? 'night' : 'pastel') : choice;
  document.documentElement.dataset.theme = id;
  const bar = (THEMES.find((t) => t.id === id) || THEMES[0]).bar;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bar));
}

function setThemeChoice(choice) {
  try {
    localStorage.setItem(THEME_KEY, JSON.stringify(choice));
  } catch (e) { /* still applied for now */ }
  applyTheme(choice);
}

try {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getThemeChoice() === 'auto') applyTheme('auto');
  });
} catch (e) { /* older browsers: "auto" follows the phone on the next open */ }
applyTheme(getThemeChoice());

function renderThemePicker() {
  const grid = $('theme-picker');
  grid.textContent = '';
  const choice = getThemeChoice();
  THEMES.forEach((t) => {
    const [bg, card, accent, accent2] = t.swatch;
    const b = el('button', 'theme-btn');
    b.type = 'button';
    b.setAttribute('aria-pressed', choice === t.id ? 'true' : 'false');
    const sw = el('div', 'theme-swatch');
    sw.style.background = t.id === 'auto' ? `linear-gradient(135deg, ${bg} 50%, ${card} 50%)` : bg;
    const l1 = el('div', 's-line'); l1.style.background = accent;
    const l2 = el('div', 's-btn'); l2.style.background = accent;
    const row = el('div', 's-row');
    const c = el('div', 's-card'); c.style.background = t.id === 'auto' ? '#211d2e' : card;
    const d = el('div', 's-dot'); d.style.background = accent2;
    row.append(c, d);
    sw.append(l1, l2, row);
    const name = el('div', 'theme-name');
    const title = el('b');
    title.append(el('span', '', t.he));
    if (choice === t.id) title.append(el('span', '', '✓'));
    name.append(title, el('span', '', t.about));
    b.append(sw, name);
    b.addEventListener('click', () => {
      setThemeChoice(t.id);
      renderThemePicker();
    });
    grid.appendChild(b);
  });
}

// ---------- Look: transitions and the surface style (settings "✨ תחושה"), kept on this phone ----------
// index.html applies it before the first paint.

const LOOK_KEY = 'theory-practice:look';
const LOOK_STYLES = [
  ['solid', 'רגיל', 'צבעים מלאים'],
  ['clear', 'שקוף', 'כפתורים שקופים'],
  ['liquid', 'זכוכית נוזלית', 'כמו באייפון'],
];

function getLook() {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY) || '{}');
    const glass = Math.max(0, Math.min(60, Number(v.glass) || 0));
    const style = v.style === 'liquid' || v.style === 'clear' ? v.style : 'solid';
    return { motion: v.motion !== false, style, glass };
  } catch (e) {
    return { motion: true, style: 'solid', glass: 0 };
  }
}

function applyLook(l) {
  const d = document.documentElement;
  const fill = 100 - l.glass;
  d.style.setProperty('--btn-fill', (l.style === 'clear' ? fill : 100) + '%');
  d.style.setProperty('--glass-fill', fill + '%');
  d.style.setProperty('--glass-strong', Math.min(100, fill + 20) + '%');
  if (l.style === 'solid') delete d.dataset.style;
  else d.dataset.style = l.style;
  d.dataset.motion = l.motion ? 'on' : 'off';
}

function setLook(l) {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(l));
  } catch (e) { /* private mode: just for now */ }
  applyLook(l);
  renderLook();
}

function renderLook() {
  const l = getLook();
  $('look-motion').checked = l.motion;
  const box = $('look-styles');
  box.textContent = '';
  LOOK_STYLES.forEach(([id, name, about]) => {
    const b = el('button', 'look-style');
    b.type = 'button';
    b.setAttribute('aria-pressed', l.style === id ? 'true' : 'false');
    b.append(el('b', '', name), el('span', 'muted small', about));
    b.addEventListener('click', () => {
      setLook({ ...l, style: id, glass: id === 'solid' ? l.glass : l.glass || (id === 'liquid' ? 45 : 25) });
    });
    box.appendChild(b);
  });
  $('look-glass-box').hidden = l.style === 'solid';
  $('look-glass').value = String(Math.max(5, l.glass));
  $('look-glass-value').textContent = `${l.glass}%`;
}

$('look-motion').addEventListener('change', (e) => setLook({ ...getLook(), motion: e.target.checked }));
$('look-glass').addEventListener('input', (e) => setLook({ ...getLook(), glass: Number(e.target.value) }));

function renderSettings() {
  const p = loadProgress();
  $('goal-select').value = String(getGoal(p));
  renderThemePicker();
  renderLook();
  renderSyncInfo();
  renderReminders();
  renderInstall($('install-settings'), false);
  $('settings-name').textContent = `מחוברת בשם: ${currentName}`;
  $('app-version').textContent = `גרסה: ${window.THEORY_CONFIG.appVersion}`;
}

$('goal-select').addEventListener('change', () => {
  const p = loadProgress();
  p.settings = { ...p.settings, goal: Number($('goal-select').value), t: Date.now() };
  saveProgress(p);
  showToast(`🎯 היעד היומי: ${p.settings.goal} שאלות`);
});

// ---------- Chat: follow-up questions about one question (Gemini, free tier) ----------
// The question, the official answer, her choice and the stored explanation go to the
// theory-ask function, which asks Gemini. The request is a "simple" one (plain text
// body, no custom headers) so the browser sends no preflight.

const ASK_LIMIT_TEXT = 'הגעת למכסת השאלות של היום. מחר אפשר לשאול שוב 🙂';

function mountAsk(box, q, choice) {
  box.textContent = '';
  box.hidden = false;
  const open = el('button', 'soft wide ask-open', '💬 יש לך שאלה על זה? לשאול את Gemini');
  open.type = 'button';
  open.addEventListener('click', () => {
    open.remove();
    buildChat(box, q, choice);
  });
  box.appendChild(open);
}

function buildChat(box, q, choice) {
  const history = [];
  const wrap = el('div', 'ask-panel');
  const head = el('div', 'ask-head', '💬 שאלה על השאלה');
  const log = el('div', 'ask-log');
  log.setAttribute('aria-live', 'polite');
  const chips = el('div', 'ask-chips');
  const ideas = ['למה התשובה הנכונה היא זו?', 'תסבירי לי במילים פשוטות', 'איך לזכור את זה?'];
  if (choice !== null && choice !== undefined && choice !== q.correct) ideas.splice(1, 0, `למה ${LETTERS[choice]} לא נכונה?`);
  ideas.forEach((t) => {
    const c = el('button', 'chip', t);
    c.type = 'button';
    c.addEventListener('click', () => send(t));
    chips.appendChild(c);
  });
  const form = el('form', 'row-form ask-form');
  const input = el('input', 'field');
  input.type = 'text';
  input.maxLength = 600;
  input.placeholder = 'השאלה שלך...';
  input.setAttribute('aria-label', 'השאלה שלך');
  const go = el('button', 'primary', 'שליחה');
  go.type = 'submit';
  form.append(input, go);
  const note = el('p', 'muted small', 'התשובות מ-Gemini הן עזר ללמידה ועלולות לטעות. התשובה הרשמית היא זו שמסומנת למעלה.');
  wrap.append(head, log, chips, form, note);
  box.appendChild(wrap);
  input.focus();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send(input.value);
  });

  async function send(raw) {
    const text = String(raw || '').trim();
    if (!text || go.disabled) return;
    input.value = '';
    chips.hidden = true;
    log.appendChild(el('div', 'bubble user', text));
    const wait = el('div', 'bubble model typing', 'חושבת...');
    log.appendChild(wait);
    go.disabled = true;
    input.disabled = true;
    try {
      const code = Sync.getCode();
      if (!code || Sync.state === 'needs_code') throw new Error('no_sync');
      const res = await fetch(`${window.THEORY_CONFIG.supabaseUrl}/functions/v1/theory-ask`, {
        method: 'POST',
        signal: AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined,
        body: JSON.stringify({
          name: currentName,
          key: code,
          message: text,
          history,
          q: {
            id: q.id,
            category: q.category,
            question: q.question,
            options: q.options,
            correct: q.correct,
            choice: choice === undefined ? null : choice,
            hasImage: Boolean(q.image),
          },
        }),
      });
      const data = await res.json();
      if (data.status === 'ok') {
        wait.className = 'bubble model';
        wait.textContent = data.answer;
        history.push({ role: 'user', text }, { role: 'model', text: data.answer });
      } else {
        wait.className = 'bubble model note';
        wait.textContent = {
          limit: ASK_LIMIT_TEXT,
          wrong_key: 'כדי לשאול, ההתקדמות צריכה להיות מחוברת לענן (סנכרון).',
          no_key: 'הצ\'אט עוד לא הופעל בשרת.',
          busy: 'Gemini עמוס כרגע. נסי שוב בעוד דקה.',
          bad_key: 'יש בעיה במפתח של Gemini בשרת.',
        }[data.status] || 'משהו השתבש. נסי שוב.';
      }
    } catch (err) {
      wait.className = 'bubble model note';
      wait.textContent = err.message === 'no_sync'
        ? 'כדי לשאול, ההתקדמות צריכה להיות מחוברת לענן (סנכרון).'
        : err.name === 'TimeoutError' || err.name === 'AbortError'
          ? 'התשובה לוקחת יותר מדי זמן. נסי שוב בעוד רגע.'
          : 'אין חיבור כרגע. נסי שוב כשיש אינטרנט.';
    } finally {
      go.disabled = false;
      input.disabled = false;
    }
  }
}

// ---------- Reminder notifications ----------
// The phone registers for notifications; the server (Supabase) sends the first reminder at
// the chosen time and another later, each only while today's goal is not reached. The
// registration is checked with the sync code, like the progress.

const REMIND_KEY = 'theory-practice:reminders';

function reminderPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(REMIND_KEY));
    if (v && v.remind && v.nudge) return v;
  } catch (e) { /* defaults */ }
  return { on: false, remind: '12:00', nudge: '19:00' };
}

function saveReminderPrefs(v) {
  localStorage.setItem(REMIND_KEY, JSON.stringify(v));
}

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function vapidKeyBytes(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function pushSubscription(create) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && create) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidKeyBytes(window.THEORY_CONFIG.vapidPublicKey),
    });
  }
  return sub;
}

async function sendReminderSettings(sub, enabled, prefs) {
  const cfg = window.THEORY_CONFIG;
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/theory_push_save`, {
    method: 'POST',
    headers: { apikey: cfg.supabaseKey, Authorization: `Bearer ${cfg.supabaseKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_name: currentName,
      p_key: Sync.getCode() || '',
      p_sub: sub.toJSON(),
      p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jerusalem',
      p_remind: prefs.remind,
      p_nudge: prefs.nudge,
      p_enabled: enabled,
    }),
  });
  if (!res.ok) throw new Error(`save ${res.status}`);
  return (await res.json()).status;
}

// Why reminders cannot be turned on here, or '' when they can.
function reminderBlocker() {
  if (isIos() && !isInstalled()) {
    return 'באייפון התזכורות עובדות רק כשהאפליקציה מותקנת במסך הבית. ההוראות נמצאות למטה, ואחרי ההתקנה פותחים אותה מהמסך הבית וחוזרים לכאן.';
  }
  if (!pushSupported()) return 'הדפדפן הזה לא תומך בהתראות. נסי לפתוח את האפליקציה ב-Chrome או מהמסך הבית.';
  if (Notification.permission === 'denied') {
    return 'ההתראות חסומות לאפליקציה הזו. כדי להפעיל, צריך לאשר התראות בהגדרות הטלפון ואז לחזור לכאן.';
  }
  if (!Sync.getCode() || Sync.state === 'needs_code') {
    return 'כדי להפעיל תזכורות, ההתקדמות צריכה להיות מחוברת לענן (סנכרון). נסי שוב כשיש חיבור לאינטרנט.';
  }
  return '';
}

function reminderStatusText(prefs) {
  return prefs.on
    ? `✓ התזכורות פעילות: ב-${prefs.remind}, ושוב ב-${prefs.nudge} אם היעד עוד לא הושג.`
    : 'התזכורות כבויות.';
}

function renderReminders() {
  const prefs = reminderPrefs();
  const blocker = reminderBlocker();
  const note = $('reminder-note');
  note.textContent = blocker;
  note.hidden = !blocker;
  $('remind-time').value = prefs.remind;
  $('nudge-time').value = prefs.nudge;
  const toggle = $('reminder-toggle');
  toggle.textContent = prefs.on ? '🔕 כיבוי התזכורות' : '🔔 הפעלת תזכורות';
  toggle.className = prefs.on ? 'ghost wide' : 'primary wide';
  toggle.disabled = Boolean(blocker) && !prefs.on;
  $('reminder-status').textContent = reminderStatusText(prefs);
  $('reminder-test').hidden = !prefs.on || Boolean(blocker);
}

async function turnRemindersOn() {
  const prefs = reminderPrefs();
  const status = $('reminder-status');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    status.textContent = 'בלי אישור להתראות אי אפשר לשלוח תזכורות.';
    renderReminders();
    return;
  }
  status.textContent = 'מפעילה...';
  const sub = await pushSubscription(true);
  const res = await sendReminderSettings(sub, true, prefs);
  if (res !== 'on') throw new Error(res);
  saveReminderPrefs({ ...prefs, on: true });
  renderReminders();
  showToast('🔔 התזכורות הופעלו');
}

async function turnRemindersOff() {
  const prefs = reminderPrefs();
  const sub = await pushSubscription(false);
  if (sub) {
    try { await sendReminderSettings(sub, false, prefs); } catch (e) { /* offline: the server forgets it later */ }
    await sub.unsubscribe();
  }
  saveReminderPrefs({ ...prefs, on: false });
  renderReminders();
}

$('reminder-toggle').addEventListener('click', async () => {
  const btn = $('reminder-toggle');
  btn.disabled = true;
  try {
    if (reminderPrefs().on) await turnRemindersOff();
    else await turnRemindersOn();
  } catch (e) {
    $('reminder-status').textContent = 'לא הצלחנו לשמור את התזכורות. בדקי את החיבור לאינטרנט ונסי שוב.';
  } finally {
    btn.disabled = false;
    if (!$('reminder-status').textContent.startsWith('לא')) renderReminders();
  }
});

async function onReminderTimeChange() {
  const prefs = { ...reminderPrefs(), remind: $('remind-time').value || '12:00', nudge: $('nudge-time').value || '19:00' };
  saveReminderPrefs(prefs);
  renderReminders();
  if (!prefs.on) return;
  try {
    const sub = await pushSubscription(false);
    if (sub && (await sendReminderSettings(sub, true, prefs)) === 'on') showToast('🔔 שעות התזכורת עודכנו');
  } catch (e) {
    $('reminder-status').textContent = 'השעות נשמרו בטלפון, ויעודכנו כשיחזור החיבור.';
  }
}
$('remind-time').addEventListener('change', onReminderTimeChange);
$('nudge-time').addEventListener('change', onReminderTimeChange);

$('reminder-test').addEventListener('click', async () => {
  const status = $('reminder-status');
  status.textContent = 'שולחת...';
  try {
    // Register this phone again from scratch first: a phone's notification address can
    // stop working (for example after reinstalling the app), and this replaces it.
    const prefs = reminderPrefs();
    const old = await pushSubscription(false);
    if (old) {
      try { await sendReminderSettings(old, false, prefs); } catch (e) { /* removed later by the server */ }
      await old.unsubscribe();
    }
    const sub = await pushSubscription(true);
    if ((await sendReminderSettings(sub, true, prefs)) !== 'on') {
      status.textContent = 'לא הצלחנו לרשום את הטלפון לתזכורות. נסי שוב.';
      return;
    }
    // Through the database (it checks the sync code and asks the server to send).
    const cfg = window.THEORY_CONFIG;
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/theory_push_request_test`, {
      method: 'POST',
      headers: { apikey: cfg.supabaseKey, Authorization: `Bearer ${cfg.supabaseKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_name: currentName, p_key: Sync.getCode() || '', p_endpoint: sub.endpoint }),
    });
    const data = await res.json();
    if (data.status === 'queued') status.textContent = 'נשלחה תזכורת לניסיון. היא אמורה להופיע בעוד כמה שניות.';
    else if (data.status === 'not_found') status.textContent = 'הטלפון לא רשום לתזכורות. כבי והפעילי שוב את התזכורות.';
    else status.textContent = 'התזכורת לניסיון לא נשלחה. נסי לכבות ולהפעיל שוב.';
  } catch (e) {
    status.textContent = 'התזכורת לניסיון לא נשלחה. בדקי את החיבור לאינטרנט.';
  }
});

// Once per app open, after sync connects: refresh this phone's registration with the
// server (the address can change), so reminders keep arriving.
let remindersRefreshed = false;
async function refreshReminders() {
  if (remindersRefreshed) return;
  const prefs = reminderPrefs();
  if (!prefs.on || !pushSupported() || Notification.permission !== 'granted') return;
  remindersRefreshed = true;
  try {
    const sub = await pushSubscription(true);
    await sendReminderSettings(sub, true, prefs);
  } catch (e) {
    remindersRefreshed = false;
  }
}

// ---------- Add to home screen (Phase 7) ----------
// Android Chrome offers a prompt; on iPhone it is done from Safari's share menu.

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (currentName) renderInstall($('install-home'), true);
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  if (currentName) renderInstall($('install-home'), true);
});

function isInstalled() {
  return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
}

function isIos() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

const INSTALL_HIDE_KEY = 'theory-practice:install-hidden';

function renderInstall(box, compact) {
  if (!box) return;
  box.textContent = '';
  if (isInstalled()) {
    if (!compact) box.appendChild(el('p', 'muted small center', 'האפליקציה מותקנת במסך הבית ✓'));
    return;
  }
  if (compact && localStorage.getItem(INSTALL_HIDE_KEY)) return;
  const card = el('div', 'card');
  card.appendChild(el('h2', 'card-title', '📲 הוספה למסך הבית'));
  if (isIos()) {
    const ol = el('ol', 'install-steps');
    ['לפתוח את הדף ב-Safari', 'ללחוץ על כפתור השיתוף ⬆️ בתחתית המסך', 'לבחור "הוספה למסך הבית" ואז "הוספה"']
      .forEach((t) => ol.appendChild(el('li', '', t)));
    card.appendChild(ol);
  } else if (installPrompt) {
    const b = el('button', 'primary wide', 'התקנת האפליקציה');
    b.type = 'button';
    b.addEventListener('click', async () => {
      const evt = installPrompt;
      installPrompt = null;
      await evt.prompt();
      try { await evt.userChoice; } catch (e) { /* closed */ }
      renderInstall(box, compact);
    });
    card.appendChild(b);
  } else {
    card.appendChild(el('p', 'muted small', 'בתפריט של Chrome (⋮) לבחור "הוספה למסך הבית" או "התקנת אפליקציה".'));
  }
  card.appendChild(el('p', 'muted small', 'כך האפליקציה נפתחת במסך מלא, ועובדת גם בלי אינטרנט.'));
  if (compact) {
    const later = el('button', 'link-btn', 'לא עכשיו');
    later.type = 'button';
    later.addEventListener('click', () => {
      localStorage.setItem(INSTALL_HIDE_KEY, '1');
      box.textContent = '';
    });
    card.appendChild(later);
  }
  box.appendChild(card);
}

// ---------- Practice ----------

function renderPracticeForm() {
  const cat = $('f-category');
  cat.textContent = '';
  cat.appendChild(new Option('כל הנושאים', ''));
  categories.forEach((c) => cat.appendChild(new Option(c.name, c.name)));

  const lic = $('f-licence');
  lic.textContent = '';
  lic.appendChild(new Option('כל הרישיונות', ''));
  Object.keys(LICENCE_NAMES).forEach((k) => lic.appendChild(new Option(LICENCE_NAMES[k], k)));
  lic.value = 'B';

  $('practice-msg').hidden = true;
}

$('practice-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const category = $('f-category').value;
  const licence = $('f-licence').value;
  const count = Number($('f-count').value);
  const pool = questions
    .filter((q) => !category || q.category === category)
    .filter((q) => !licence || q.licences.includes(licence))
    .map((q) => q.id);
  const msg = $('practice-msg');
  if (pool.length === 0) {
    msg.textContent = 'אין שאלות שמתאימות לבחירה הזו.';
    msg.hidden = false;
    return;
  }
  const label = [category || 'כל הנושאים', licence ? LICENCE_NAMES[licence] : null]
    .filter(Boolean)
    .join(' · ');
  startSession(shuffle(pool).slice(0, count), label, 'practice');
});

// Open one question by its official number (for example 229).
$('jump-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = Number($('jump-input').value);
  const msg = $('jump-msg');
  const q = byId.get(id);
  if (!q) {
    msg.textContent = 'לא מצאנו שאלה עם המספר הזה.';
    msg.hidden = false;
    return;
  }
  msg.hidden = true;
  startSession([id], `שאלה ${id} · ${q.category}`, 'practice');
});

// ---------- Quiz ----------

// origin: the tab the session was started from ('learn', 'practice' or 'review').
function startSession(ids, label, origin = 'learn', startIndex = 0) {
  const index = Math.min(Math.max(0, startIndex), ids.length - 1);
  session = { ids, index, correct: 0, answeredCount: 0, run: 0, label, origin, choice: null, done: false };
  showScreen('quiz');
  renderQuestion();
}

function motionAllowed() {
  return document.documentElement.dataset.motion !== 'off' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function renderQuestion() {
  if (session.index && motionAllowed()) {
    [$('quiz-question'), $('quiz-options')].forEach((node, i) =>
      node.animate?.([{opacity:.25,translate:'-15px 0'}, {opacity:1,translate:'0 0'}],
        {duration:240,delay:i*35,fill:'backwards',easing:'cubic-bezier(.2,.75,.22,1)'}));
  }
  answered = false;
  session.choice = null;
  const q = byId.get(session.ids[session.index]);
  const total = session.ids.length;
  $('quiz-meta').textContent = `${session.label} · שאלה ${session.index + 1} מתוך ${total}`;
  $('quiz-bar').style.width = `${(session.index / total) * 100}%`;
  $('quiz-question').textContent = `${q.id}. ${q.question}`;
  $('quiz-save').hidden = false;
  paintSaveButton($('quiz-save'), q.id);

  const img = $('quiz-image');
  img.onerror = () => { img.hidden = true; };
  if (q.image) {
    img.src = q.image;
    img.hidden = false;
  } else {
    img.hidden = true;
    img.removeAttribute('src');
  }

  const opts = $('quiz-options');
  opts.textContent = '';
  q.options.forEach((text, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'option';
    b.textContent = `${LETTERS[i]}. ${text}`;
    b.addEventListener('click', () => answer(i));
    opts.appendChild(b);
  });

  $('quiz-feedback').hidden = true;
  $('quiz-next').hidden = true;
  $('quiz-summary').hidden = true;
  $('quiz-summary').textContent = '';
  $('quiz-explain').hidden = true;
}

// restoring: re-show an answer given before a page refresh, without counting it again.
function answer(choice, restoring = false) {
  if (answered) return;
  answered = true;
  const q = byId.get(session.ids[session.index]);
  const ok = choice === q.correct;
  session.choice = choice;
  if (!restoring) {
    if (ok) session.correct += 1;
    session.answeredCount = (session.answeredCount || 0) + 1;
    session.run = ok ? (session.run || 0) + 1 : 0;
    recordAnswer(q.id, ok);
  }

  [...$('quiz-options').children].forEach((b, i) => {
    b.disabled = true;
    if (i === q.correct) b.classList.add('correct');
    else if (i === choice) b.classList.add('wrong');
  });

  const fb = $('quiz-feedback');
  fb.className = `feedback ${ok ? 'good' : 'bad'}`;
  let cheer = pick(ok ? CHEER_RIGHT : CHEER_WRONG);
  if (ok && [3, 5, 10, 15, 20].includes(session.run)) cheer = `${session.run} ברצף! 🔥`;
  fb.textContent = ok
    ? cheer
    : `${cheer} התשובה הנכונה: ${LETTERS[q.correct]}. ${q.options[q.correct]}`;
  fb.hidden = false;

  const next = $('quiz-next');
  const last = session.index === session.ids.length - 1;
  next.textContent = last ? 'לסיכום' : 'הבאה';
  next.hidden = false;

  showExplanation(q, choice, ok);
}

// ---------- Explanations ("למה?") ----------

const explainCache = new Map();

// Reads the stored explanation for one question. Returns null when there is none
// or the phone is offline; failures are not cached, so a later try can succeed.
async function fetchExplanation(id) {
  if (explainCache.has(id)) return explainCache.get(id);
  const cfg = window.THEORY_CONFIG;
  try {
    const url = `${cfg.supabaseUrl}/rest/v1/theory_explanations?question_id=eq.${id}&select=summary,option_explanations`;
    const res = await fetch(url, {
      headers: { apikey: cfg.supabaseKey, Authorization: `Bearer ${cfg.supabaseKey}` },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    const row = rows[0] || null;
    explainCache.set(id, row);
    return row;
  } catch (e) {
    return null;
  }
}

async function showExplanation(q, choice, ok) {
  const box = $('quiz-explain');
  const summary = $('explain-summary');
  const choiceP = $('explain-choice');
  const all = $('explain-all');
  const list = $('explain-options');

  box.hidden = false;
  mountAsk($('quiz-ask'), q, choice);
  summary.textContent = 'טוענת הסבר...';
  choiceP.hidden = true;
  all.hidden = true;
  list.hidden = true;
  list.textContent = '';

  const row = await fetchExplanation(q.id);
  // The student may have moved on while the explanation was loading.
  if (!answered || !session || session.done || session.ids[session.index] !== q.id) return;

  if (!row) {
    summary.textContent = 'ההסבר לשאלה הזו עדיין לא נוסף. התשובה הנכונה מסומנת למעלה.';
    return;
  }

  summary.textContent = row.summary;
  if (!ok) {
    choiceP.textContent = `למה ${LETTERS[choice]} אינה נכונה: ${row.option_explanations[choice]}`;
    choiceP.hidden = false;
  }
  row.option_explanations.forEach((text, i) => {
    const li = document.createElement('li');
    li.textContent = `${LETTERS[i]}. ${text}`;
    if (i === q.correct) li.classList.add('explain-correct');
    list.appendChild(li);
  });
  all.textContent = 'הצגת הסבר לכל התשובות';
  all.hidden = false;
}

$('explain-all').addEventListener('click', () => {
  const list = $('explain-options');
  list.hidden = !list.hidden;
  $('explain-all').textContent = list.hidden ? 'הצגת הסבר לכל התשובות' : 'הסתרת ההסברים';
});

$('quiz-next').addEventListener('click', () => {
  if (session.index === session.ids.length - 1) {
    showSummary();
    return;
  }
  session.index += 1;
  renderQuestion();
});

function showSummary() {
  session.done = true;
  const total = session.answeredCount || session.ids.length;
  const pct = total ? Math.round((session.correct / total) * 100) : 0;
  let msg;
  let emoji;
  if (pct >= 90) { emoji = '🏆'; msg = 'כמעט מושלם! ככה עוברים את המבחן.'; }
  else if (pct >= 80) { emoji = '🎉'; msg = 'מעולה, את על הדרך הנכונה.'; }
  else if (pct >= 60) { emoji = '💪'; msg = 'יפה מאוד, עוד קצת תרגול ויהיה מצוין.'; }
  else { emoji = '🌱'; msg = 'כל תרגול מקרב אותך למבחן. הטעויות נשמרו לחזרה.'; }

  $('quiz-bar').style.width = '100%';
  $('quiz-meta').textContent = session.label;
  $('quiz-question').textContent = `סיימת! ענית נכון על ${session.correct} מתוך ${total} (${pct}%).`;
  $('quiz-options').textContent = '';
  $('quiz-feedback').hidden = true;
  $('quiz-next').hidden = true;
  $('quiz-image').hidden = true;
  $('quiz-explain').hidden = true;
  $('quiz-save').hidden = true;

  const box = $('quiz-summary');
  box.textContent = '';
  const big = document.createElement('div');
  big.className = 'summary-emoji';
  big.setAttribute('aria-hidden', 'true');
  big.textContent = emoji;
  box.appendChild(big);
  const p = document.createElement('p');
  p.textContent = msg;
  const prog = loadProgress();
  const doneToday = todayCount(prog);
  const goalToday = getGoal(prog);
  const today = document.createElement('p');
  today.className = 'muted small';
  today.textContent = doneToday >= goalToday
    ? `היום ענית על ${doneToday} שאלות. היעד הושג ✓`
    : `היום ענית על ${doneToday} מתוך ${goalToday} שאלות ביעד.`;
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'primary';
  if (session.origin === 'review') {
    const left = mistakeIds().length;
    again.textContent = 'חזרה לרשימות';
    if (left) p.textContent += ` נשארו ${left} שאלות ברשימת הטעויות.`;
    else p.textContent += ' רשימת הטעויות ריקה. כל הכבוד!';
  } else {
    again.textContent = session.origin === 'progress' ? 'להישגים שלי' : 'סשן נוסף';
  }
  const origin = session.origin;
  again.addEventListener('click', () => goToTab(origin === 'progress' ? origin : origin === 'review' ? 'review' : 'practice'));
  const home = document.createElement('button');
  home.type = 'button';
  home.className = 'ghost';
  home.textContent = '🏠 למסך הבית';
  home.addEventListener('click', () => goToTab('learn'));
  box.append(p, today, again, home);
  box.hidden = false;
}

$('quiz-exit').addEventListener('click', () => {
  const origin = session ? session.origin : 'learn';
  session = null;
  answered = false;
  goToTab(origin);
});

$('quiz-save').addEventListener('click', () => {
  if (!session) return;
  const id = session.ids[Math.min(session.index, session.ids.length - 1)];
  toggleSaved(id);
  paintSaveButton($('quiz-save'), id);
});

function goToTab(tab) {
  if (tab === 'learn') renderLearn();
  if (tab === 'practice') renderPracticeForm();
  if (tab === 'review') renderReview();
  if (tab === 'progress') renderProgress();
  if (tab === 'mock') renderMock();
  if (tab === 'settings') renderSettings();
  showScreen(tab);
  scrollTop();
}

// ---------- Review tab: mistakes and saved questions (Phase 5) ----------

const LIST_PREVIEW = 15;
const listOpen = { mistakes: false, saved: false };

function renderReview() {
  renderReviewList('mistakes', mistakeIds(), {
    start: $('review-mistakes-start'),
    empty: $('review-mistakes-empty'),
    toggle: $('review-mistakes-toggle'),
    list: $('review-mistakes-list'),
    startLabel: (n) => `תרגול הטעויות (${n})`,
    sessionLabel: 'הטעויות שלי',
  });
  renderReviewList('saved', savedIds(), {
    start: $('review-saved-start'),
    empty: $('review-saved-empty'),
    toggle: $('review-saved-toggle'),
    list: $('review-saved-list'),
    startLabel: (n) => `תרגול השאלות השמורות (${n})`,
    sessionLabel: 'שאלות שמורות',
  });
}

function renderReviewList(kind, ids, el) {
  el.start.hidden = ids.length === 0;
  el.empty.hidden = ids.length > 0;
  el.toggle.hidden = ids.length === 0;
  el.start.textContent = el.startLabel(ids.length);
  el.start.onclick = () => startSession(shuffle(ids), el.sessionLabel, 'review');

  el.toggle.textContent = listOpen[kind] ? 'הסתרת הרשימה' : 'הצגת הרשימה';
  el.toggle.onclick = () => {
    listOpen[kind] = !listOpen[kind];
    renderReview();
  };
  el.list.hidden = !listOpen[kind] || ids.length === 0;
  el.list.textContent = '';
  if (el.list.hidden) return;

  const p = loadProgress();
  const shown = el.list.dataset.all === '1' ? ids : ids.slice(0, LIST_PREVIEW);
  shown.forEach((id) => el.list.appendChild(buildReviewItem(kind, byId.get(id), p)));
  if (ids.length > shown.length) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'link-btn dark';
    more.textContent = `הצגת כל ${ids.length} השאלות`;
    more.addEventListener('click', () => {
      el.list.dataset.all = '1';
      renderReview();
    });
    el.list.appendChild(more);
  }
}

function buildReviewItem(kind, q, p) {
  const li = document.createElement('li');
  li.className = 'wrong-item';
  const text = document.createElement('strong');
  text.textContent = `${q.id}. ${q.question}`;
  li.appendChild(text);

  if (q.image) {
    const img = document.createElement('img');
    img.className = 'wrong-thumb';
    img.alt = 'תמונה של השאלה';
    img.loading = 'lazy';
    img.onerror = () => img.remove();
    img.src = q.image;
    li.appendChild(img);
  }

  const a = p.answers[q.id];
  if (a) {
    const stat = document.createElement('div');
    stat.className = 'muted small';
    stat.textContent = `ענית ${a.seen} פעמים, ${a.correct} מהן נכון`;
    li.appendChild(stat);
  }

  const actions = document.createElement('div');
  actions.className = 'item-actions';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'link-btn dark small';
  open.textContent = 'לענות שוב';
  open.addEventListener('click', () => startSession([q.id], `שאלה ${q.id}`, 'review'));
  actions.appendChild(open);
  if (kind === 'saved') {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link-btn dark small';
    remove.textContent = 'הסרה מהשמורות';
    remove.addEventListener('click', () => {
      toggleSaved(q.id);
      renderReview();
    });
    actions.appendChild(remove);
  }
  li.appendChild(actions);
  return li;
}

// ---------- Progress screen ----------

const SYNC_TEXT = {
  idle: '',
  syncing: 'מסנכרנת עם הענן...',
  ok: 'ההתקדמות שמורה בענן.',
  offline: 'אין חיבור כרגע. ההתקדמות נשמרת במכשיר ותעלה לענן כשיחזור החיבור.',
  needs_code: 'ההתקדמות עוד לא מחוברת לענן. הקלידי את קוד הסנכרון למעלה.',
  error: 'הסנכרון עם הענן לא הצליח. ההתקדמות נשמרת במכשיר.',
};

function renderSyncInfo() {
  const box = $('sync-info');
  if (!box) return;
  box.textContent = '';
  const status = document.createElement('div');
  status.textContent = SYNC_TEXT[Sync.state] || '';
  box.appendChild(status);
  const code = Sync.getCode();
  if (code && Sync.state !== 'needs_code') {
    const line = document.createElement('div');
    line.className = 'small';
    line.append('קוד סנכרון: ');
    const c = document.createElement('span');
    c.className = 'sync-code';
    c.textContent = `${code.slice(0, 4)}-${code.slice(4)}`;
    line.appendChild(c);
    const hint = document.createElement('div');
    hint.className = 'muted small';
    hint.textContent = 'כדי להמשיך במכשיר אחר, בחרי שם זהה והקלידי את הקוד הזה.';
    box.append(line, hint);
  }
}

Sync.onChange = (state) => {
  $('sync-banner').hidden = state !== 'needs_code' || !currentName;
  renderSyncInfo();
  if (state === 'ok') refreshReminders();
  const visible = document.querySelector('[data-screen="settings"]:not([hidden])');
  if (visible) renderReminders();
};

// After the cloud copy was merged in, refresh whatever screen is showing.
Sync.onMerged = () => {
  const visible = document.querySelector('[data-screen]:not([hidden])');
  const name = visible ? visible.dataset.screen : '';
  if (name === 'learn') renderLearn();
  if (name === 'progress') renderProgress();
  if (name === 'review') renderReview();
  if (name === 'mock') renderMockHistory();
  if (name === 'settings') renderSettings();
};

$('sync-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('sync-msg');
  msg.hidden = true;
  const ok = await Sync.useCode($('sync-input').value);
  if (ok) {
    $('sync-input').value = '';
    return;
  }
  msg.textContent = Sync.state === 'offline'
    ? 'אין חיבור לאינטרנט. נסי שוב כשיש חיבור.'
    : 'הקוד לא מתאים לשם הזה. בדקי את הקוד בהגדרות (⚙️) במכשיר הראשון.';
  msg.hidden = false;
});

function renderProgress() {
  const body = $('progress-body');
  body.textContent = '';
  const p = loadProgress();
  const ids = Object.keys(p.answers);
  const seen = ids.reduce((sum, id) => sum + p.answers[id].seen, 0);
  const correct = ids.reduce((sum, id) => sum + p.answers[id].correct, 0);
  const pct = seen ? Math.round((correct / seen) * 100) : 0;
  const streak = currentStreak(p.days);

  const stats = el('div', 'stats');
  [
    [`${ids.length}`, 'שאלות שנלמדו'],
    [`${pct}%`, 'דיוק כולל'],
    [`🔥 ${streak}`, 'ימים ברצף'],
  ].forEach(([value, label]) => {
    const box = el('div', 'stat');
    box.append(el('div', 'stat-value', value), el('div', 'muted small', label));
    stats.appendChild(box);
  });
  body.appendChild(stats);
  const road = renderRoad(p, false);
  if (road) body.append(road);

  // This week against the daily goal.
  const goal = getGoal(p);
  const week = el('div', 'card');
  week.appendChild(el('h2', 'card-title', '📅 השבוע'));
  week.appendChild(dayBars(p, goal));
  const weekTotal = Object.entries(p.daily)
    .filter(([k]) => {
      const d = new Date();
      d.setDate(d.getDate() - 6);
      return k >= todayKey(d);
    })
    .reduce((sum, [, n]) => sum + n, 0);
  week.appendChild(el('p', 'muted small', `${weekTotal} שאלות ב-7 הימים האחרונים. היעד: ${goal} ביום.`));
  body.appendChild(week);

  const note = el('p', 'feedback good', streak > 0
    ? `${streak} ${streak === 1 ? 'יום' : 'ימים'} ברצף! ככה ממשיכים.`
    : 'היום הוא יום טוב להתחיל. אפילו עשר שאלות נחשבות.');
  body.appendChild(note);

  const mistakes = mistakeIds().length;
  const saved = savedIds().length;
  if (mistakes || saved) {
    body.appendChild(el('p', 'muted', `ברשימת הטעויות: ${mistakes} שאלות. שאלות שמורות: ${saved}.`));
  }

  if (p.exams.length) {
    const passedCount = p.exams.filter((r) => r.passed).length;
    const last = p.exams[p.exams.length - 1];
    body.appendChild(el('p', 'muted', `📝 מבחני דמה: ${p.exams.length}, מתוכם עברת ${passedCount}. התוצאה האחרונה: ${last.score} מתוך ${last.total}.`));
  }

  const head = el('div', 'section-head');
  head.appendChild(el('h2', '', 'לפי נושא'));
  body.appendChild(head);
  const list = el('div', 'category-list');
  categories.forEach((cat) => {
    let s = 0;
    let c = 0;
    let done = 0;
    cat.ids.forEach((id) => {
      const a = p.answers[id];
      if (!a) return;
      done += 1;
      s += a.seen;
      c += a.correct;
    });
    const row = el('div', 'category-row');
    const icon = el('span', 'cat-icon', CATEGORY_ICONS[cat.name] || '📚');
    icon.setAttribute('aria-hidden', 'true');
    const info = el('div');
    info.append(el('strong', '', cat.name), el('div', 'muted small', `${done} מתוך ${cat.ids.length} שאלות`));
    const acc = el('div', 'small', s ? `${Math.round((c / s) * 100)}% דיוק` : '');
    const bar = el('div', 'bar');
    const fill = el('div', 'bar-fill');
    fill.style.width = `${(done / cat.ids.length) * 100}%`;
    bar.appendChild(fill);
    row.append(icon, info, acc, bar);
    list.appendChild(row);
  });
  body.appendChild(list);
}

// ---------- Mock exam (Phase 4) ----------
// Official format (gov.il): 30 multiple-choice questions, 40 minutes, 26 correct to pass.
// Questions are drawn at random from the bank. No feedback during the exam; explanations
// are shown at the end. The running exam is kept in memory, so closing the app ends it.

const EXAM_COUNT = 30;
const EXAM_SECONDS = 40 * 60;
const EXAM_PASS = 26;

let exam = null; // { ids, answers, index, endAt, startedAt, finished, result, timer, licence, review }

function fmtClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function setImage(img, q) {
  img.onerror = () => { img.hidden = true; };
  if (q.image) {
    img.src = q.image;
    img.hidden = false;
  } else {
    img.hidden = true;
    img.removeAttribute('src');
  }
}

function renderMock() {
  const sel = $('f-mock-licence');
  sel.textContent = '';
  sel.appendChild(new Option('כל הרישיונות', ''));
  Object.keys(LICENCE_NAMES).forEach((k) => sel.appendChild(new Option(LICENCE_NAMES[k], k)));
  sel.value = 'B';
  $('mock-msg').hidden = true;
  renderMockHistory();
}

function renderMockHistory() {
  const box = $('mock-history');
  box.textContent = '';
  const results = loadProgress().exams.slice().reverse().slice(0, 10);
  if (!results.length) {
    const none = document.createElement('p');
    none.className = 'muted small';
    none.textContent = 'עוד לא נערך מבחן דמה. אחרי מבחן, התוצאה תופיע כאן.';
    box.appendChild(none);
    return;
  }
  results.forEach((r) => {
    const row = document.createElement('div');
    row.className = 'category-row plain';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${r.passed ? '✅' : '📄'} ${r.score} מתוך ${r.total}`;
    const sub = document.createElement('div');
    sub.className = 'muted small';
    sub.textContent = `${new Date(r.at).toLocaleDateString('he-IL')} · ${r.passed ? 'עברת' : 'לא עברת הפעם'}`;
    info.append(title, sub);
    row.appendChild(info);
    // Exams saved from this version on keep their questions, so they can be reviewed later.
    if (Array.isArray(r.ids) && Array.isArray(r.answers)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'soft';
      btn.textContent = 'סקירה';
      btn.addEventListener('click', () => openPastExam(r));
      row.appendChild(btn);
    }
    box.appendChild(row);
  });
}

$('mock-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const licence = $('f-mock-licence').value;
  const pool = questions
    .filter((q) => !licence || q.licences.includes(licence))
    .map((q) => q.id);
  const msg = $('mock-msg');
  if (pool.length < EXAM_COUNT) {
    msg.textContent = 'אין מספיק שאלות לבחירה הזו.';
    msg.hidden = false;
    return;
  }
  startExam(mixIds(pool, EXAM_COUNT, 0.15), licence);
});

// Switches the question card between taking the exam and reviewing it.
function setExamMode(review) {
  $('exam-next').hidden = review;
  $('exam-finish').hidden = review;
  $('exam-review-nav').hidden = !review;
  $('exam-review-back').hidden = !review;
  $('exam-review-status').hidden = !review;
  $('exam-review-explain').hidden = !review;
  $('exam-save').hidden = !review;
  $('exam-ask').hidden = !review;
  if (review) $('exam-clock').textContent = '';
}

function startExam(ids, licence) {
  const now = Date.now();
  exam = {
    ids,
    licence,
    answers: ids.map(() => null),
    index: 0,
    startedAt: now,
    endAt: now + EXAM_SECONDS * 1000,
    finished: false,
    result: null,
    timer: null,
    review: null,
  };
  exam.timer = setInterval(tickExam, 1000);
  setExamMode(false);
  $('exam-question-view').hidden = false;
  $('exam-result-view').hidden = true;
  showScreen('exam');
  renderExamQuestion();
  tickExam();
}

function tickExam() {
  if (!exam || exam.finished) return;
  const left = exam.endAt - Date.now();
  const clock = $('exam-clock');
  clock.textContent = fmtClock(left);
  clock.classList.toggle('low', left <= 5 * 60 * 1000);
  if (left <= 0) finishExam(true);
}

function renderExamQuestion() {
  const q = byId.get(exam.ids[exam.index]);
  $('exam-meta').textContent = `מבחן דמה · שאלה ${exam.index + 1} מתוך ${EXAM_COUNT}`;
  $('exam-bar').style.width = `${(exam.index / EXAM_COUNT) * 100}%`;
  $('exam-question').textContent = `${q.id}. ${q.question}`;
  setImage($('exam-image'), q);

  const chosen = exam.answers[exam.index];
  const opts = $('exam-options');
  opts.textContent = '';
  q.options.forEach((text, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = i === chosen ? 'option selected' : 'option';
    b.textContent = `${LETTERS[i]}. ${text}`;
    b.addEventListener('click', () => chooseExamAnswer(i));
    opts.appendChild(b);
  });

  $('exam-next').textContent = exam.index === EXAM_COUNT - 1 ? 'סיום המבחן' : 'הבאה';
}

function chooseExamAnswer(i) {
  if (!exam || exam.finished) return;
  exam.answers[exam.index] = i;
  [...$('exam-options').children].forEach((b, k) => b.classList.toggle('selected', k === i));
}

$('exam-next').addEventListener('click', () => {
  if (!exam || exam.finished) return;
  if (exam.index === EXAM_COUNT - 1) {
    finishExam(false);
    return;
  }
  exam.index += 1;
  renderExamQuestion();
});

$('exam-finish').addEventListener('click', () => {
  if (!exam || exam.finished) return;
  if (confirm('לסיים את המבחן עכשיו? שאלות שלא נענו ייחשבו כשגויות.')) finishExam(false);
});

function scoreExam(ids, answers) {
  let score = 0;
  const wrong = [];
  ids.forEach((id, i) => {
    const q = byId.get(id);
    if (!q) return;
    const choice = answers[i];
    if (choice === q.correct) score += 1;
    else wrong.push({ q, choice, index: i });
  });
  return { score, wrong };
}

function finishExam(timeUp) {
  if (!exam || exam.finished) return;
  exam.finished = true;
  clearInterval(exam.timer);
  exam.timer = null;

  exam.ids.forEach((id, i) => {
    const choice = exam.answers[i];
    if (choice !== null) recordAnswer(id, choice === byId.get(id).correct);
  });
  const { score, wrong } = scoreExam(exam.ids, exam.answers);

  const seconds = Math.min(EXAM_SECONDS, Math.round((Date.now() - exam.startedAt) / 1000));
  const passed = score >= EXAM_PASS;
  const at = new Date().toISOString();
  const p = loadProgress();
  p.exams = [
    ...p.exams,
    {
      at, score, total: EXAM_COUNT, passed, seconds, timeUp,
      licence: exam.licence, ids: exam.ids, answers: exam.answers,
    },
  ].slice(-30);
  saveProgress(p);

  exam.result = { score, passed, seconds, timeUp, wrong, at: null };
  showExamResult();
}

// Reopens a saved exam (from the history list) on its results screen.
function openPastExam(r) {
  const { score, wrong } = scoreExam(r.ids, r.answers);
  exam = {
    ids: r.ids,
    answers: r.answers,
    licence: r.licence,
    finished: true,
    timer: null,
    review: null,
    result: { score, passed: r.passed, seconds: r.seconds, timeUp: r.timeUp, wrong, at: r.at },
  };
  showScreen('exam');
  showExamResult();
}

function showExamResult() {
  const r = exam.result;
  const total = exam.ids.length;
  exam.review = null;
  $('exam-question-view').hidden = true;
  $('exam-result-view').hidden = false;
  $('exam-result-score').textContent = `${r.score} מתוך ${total}`;

  const msg = $('exam-result-msg');
  let prefix = r.timeUp ? 'הזמן נגמר. ' : '';
  if (r.at) prefix = `מבחן מתאריך ${new Date(r.at).toLocaleDateString('he-IL')}. ${prefix}`;
  msg.className = `feedback ${r.passed ? 'good' : 'bad'}`;
  msg.textContent = r.passed
    ? `${prefix}עברת את המבחן! מעבר הוא ${EXAM_PASS} תשובות נכונות לפחות. מעולה.`
    : `${prefix}לא נורא, עוד לא הגעת ל-${EXAM_PASS}. עברי על השאלות שטעית, וכל מבחן נוסף יהיה טוב יותר.`;
  msg.hidden = false;

  $('exam-review-wrong').hidden = r.wrong.length === 0;
  $('exam-review-wrong').textContent = `מעבר על הטעויות (${r.wrong.length})`;

  $('exam-wrong-title').textContent = r.wrong.length
    ? 'השאלות שטעית או לא ענית עליהן'
    : 'כל התשובות נכונות';
  const list = $('exam-wrong');
  list.textContent = '';
  r.wrong.forEach((w) => list.appendChild(buildWrongItem(w)));
  scrollTop();
}

// One wrong (or unanswered) question in the results list, with its picture.
// Tapping "open" shows it full size in review mode, with the explanation.
function buildWrongItem({ q, choice, index }) {
  const li = document.createElement('li');
  li.className = 'wrong-item';

  const text = document.createElement('strong');
  text.textContent = `${q.id}. ${q.question}`;
  li.appendChild(text);

  if (q.image) {
    const img = document.createElement('img');
    img.className = 'wrong-thumb';
    img.alt = 'תמונה של השאלה';
    img.loading = 'lazy';
    img.onerror = () => img.remove();
    img.src = q.image;
    li.appendChild(img);
  }

  const yours = document.createElement('div');
  yours.className = 'small';
  yours.textContent = choice === null
    ? 'לא נענתה'
    : `תשובתך: ${LETTERS[choice]}. ${q.options[choice]}`;
  const right = document.createElement('div');
  right.className = 'small good-text';
  right.textContent = `התשובה הנכונה: ${LETTERS[q.correct]}. ${q.options[q.correct]}`;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'link-btn dark small';
  btn.textContent = 'פתיחת השאלה וההסבר';
  btn.addEventListener('click', () => startReview(true, index));

  li.append(yours, right, btn);
  return li;
}

// ---------- Review mode: go back through the exam one question at a time ----------

function startReview(onlyWrong, startIndex) {
  const all = exam.ids.map((_, i) => i);
  const list = onlyWrong
    ? all.filter((i) => exam.answers[i] !== byId.get(exam.ids[i]).correct)
    : all;
  if (!list.length) return;
  const pos = startIndex == null ? 0 : Math.max(0, list.indexOf(startIndex));
  exam.review = { list, pos, onlyWrong };
  $('exam-result-view').hidden = true;
  $('exam-question-view').hidden = false;
  setExamMode(true);
  renderReviewQuestion();
}

function renderReviewQuestion() {
  const { list, pos, onlyWrong } = exam.review;
  const i = list[pos];
  const q = byId.get(exam.ids[i]);
  const choice = exam.answers[i];
  const ok = choice === q.correct;

  paintSaveButton($('exam-save'), q.id);
  $('exam-meta').textContent = `${onlyWrong ? 'סקירת טעויות' : 'סקירת המבחן'} · ${pos + 1} מתוך ${list.length} · שאלה ${i + 1} במבחן`;
  $('exam-bar').style.width = `${((pos + 1) / list.length) * 100}%`;
  $('exam-question').textContent = `${q.id}. ${q.question}`;
  setImage($('exam-image'), q);

  const opts = $('exam-options');
  opts.textContent = '';
  q.options.forEach((text, k) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'option';
    b.disabled = true;
    if (k === q.correct) b.classList.add('correct');
    else if (k === choice) b.classList.add('wrong');
    b.textContent = `${LETTERS[k]}. ${text}${k === choice ? ' (התשובה שלך)' : ''}`;
    opts.appendChild(b);
  });

  const status = $('exam-review-status');
  status.className = `feedback ${ok ? 'good' : 'bad'}`;
  if (ok) status.textContent = 'ענית נכון.';
  else if (choice === null) status.textContent = `לא ענית על השאלה הזו. התשובה הנכונה: ${LETTERS[q.correct]}.`;
  else status.textContent = `ענית ${LETTERS[choice]}, והתשובה הנכונה היא ${LETTERS[q.correct]}.`;

  $('exam-prev').disabled = pos === 0;
  $('exam-rnext').textContent = pos === list.length - 1 ? 'לתוצאות' : 'הבאה';

  mountAsk($('exam-ask'), q, choice);
  const box = $('exam-review-explain');
  fillExplanation(box, q, choice, () => exam && exam.review && exam.review.list[exam.review.pos] === i);
  scrollTop();
}

async function fillExplanation(box, q, choice, stillValid) {
  box.textContent = 'טוענת הסבר...';
  const row = await fetchExplanation(q.id);
  if (!stillValid()) return;
  box.textContent = '';
  const title = document.createElement('p');
  title.className = 'explain-title';
  title.textContent = 'למה?';
  box.appendChild(title);
  if (!row) {
    const none = document.createElement('p');
    none.textContent = 'ההסבר לשאלה הזו לא נטען. ייתכן שאין חיבור לאינטרנט. התשובה הנכונה מסומנת למעלה.';
    box.appendChild(none);
    return;
  }
  const summary = document.createElement('p');
  summary.textContent = row.summary;
  box.appendChild(summary);
  if (choice !== null && choice !== q.correct) {
    const why = document.createElement('p');
    why.className = 'explain-choice';
    why.textContent = `למה ${LETTERS[choice]} אינה נכונה: ${row.option_explanations[choice]}`;
    box.appendChild(why);
  }
}

$('exam-save').addEventListener('click', () => {
  if (!exam || !exam.review) return;
  const id = exam.ids[exam.review.list[exam.review.pos]];
  toggleSaved(id);
  paintSaveButton($('exam-save'), id);
});

$('exam-prev').addEventListener('click', () => {
  if (!exam || !exam.review || exam.review.pos === 0) return;
  exam.review.pos -= 1;
  renderReviewQuestion();
});

$('exam-rnext').addEventListener('click', () => {
  if (!exam || !exam.review) return;
  if (exam.review.pos === exam.review.list.length - 1) {
    showExamResult();
    return;
  }
  exam.review.pos += 1;
  renderReviewQuestion();
});

$('exam-review-back').addEventListener('click', () => {
  if (exam && exam.result) showExamResult();
});

$('exam-review-wrong').addEventListener('click', () => startReview(true, null));
$('exam-review-all').addEventListener('click', () => startReview(false, null));

$('exam-back').addEventListener('click', () => {
  exam = null;
  renderMock();
  showScreen('mock');
});

// ---------- Start ----------

// ---------- Keep the same screen after a refresh ----------
// Just before the page goes away (pull to refresh, or an app update), the current
// screen and any quiz or exam in progress are saved for this browser tab, and put
// back when the page loads again. Closing the app clears it.

const VIEW_KEY = 'theory-practice:view';

function saveView() {
  if (!currentName) return;
  const visible = document.querySelector('[data-screen]:not([hidden])');
  const view = {
    name: currentName,
    screen: visible ? visible.dataset.screen : 'learn',
    scroll: window.scrollY,
    listOpen,
    session: session ? { ...session } : null,
    exam: null,
  };
  if (exam) {
    view.exam = {
      ids: exam.ids,
      answers: exam.answers,
      licence: exam.licence,
      index: exam.index || 0,
      startedAt: exam.startedAt || null,
      endAt: exam.endAt || null,
      finished: exam.finished,
      review: exam.review,
      result: exam.result ? { ...exam.result, wrong: undefined } : null,
    };
  }
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch (e) { /* storage full or blocked: refresh starts at the first tab */ }
}

window.addEventListener('pagehide', saveView);
window.addEventListener('beforeunload', saveView);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveView();
});
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

// Returns true when a saved screen was put back.
function restoreView(name) {
  let v;
  try {
    v = JSON.parse(sessionStorage.getItem(VIEW_KEY));
  } catch (e) {
    return false;
  }
  if (!v || v.name !== name || !v.screen) return false;
  try {
    if (v.listOpen) Object.assign(listOpen, v.listOpen);
    const allKnown = (ids) => Array.isArray(ids) && ids.length && ids.every((id) => byId.has(id));

    if (v.exam && allKnown(v.exam.ids)) restoreExam(v.exam);
    if (v.session && allKnown(v.session.ids)) session = v.session;

    if (v.screen === 'exam') {
      if (!exam) return false;
      showScreen('exam');
    } else if (v.screen === 'quiz') {
      if (!session) return false;
      showScreen('quiz');
      if (session.done) {
        showSummary();
      } else {
        const choice = session.choice;
        renderQuestion();
        if (choice !== null && choice !== undefined) answer(choice, true);
      }
    } else if (v.screen === 'mock' && exam) {
      showScreen('exam');
    } else {
      goToTab(v.screen);
    }
    const y = v.scroll || 0;
    requestAnimationFrame(() => window.scrollTo(0, y));
    setTimeout(() => window.scrollTo(0, y), 400);
    return true;
  } catch (e) {
    session = null;
    exam = null;
    return false;
  }
}

function restoreExam(e) {
  exam = {
    ids: e.ids,
    answers: e.answers,
    licence: e.licence,
    index: e.index || 0,
    startedAt: e.startedAt,
    endAt: e.endAt,
    finished: e.finished,
    result: null,
    timer: null,
    review: null,
  };
  if (!exam.finished) {
    setExamMode(false);
    $('exam-question-view').hidden = false;
    $('exam-result-view').hidden = true;
    if (Date.now() >= exam.endAt) {
      // Time ran out while the page was away.
      finishExam(true);
      return;
    }
    exam.timer = setInterval(tickExam, 1000);
    renderExamQuestion();
    tickExam();
    return;
  }
  const { wrong } = scoreExam(exam.ids, exam.answers);
  exam.result = { ...(e.result || {}), wrong };
  if (e.review && Array.isArray(e.review.list) && e.review.list.length) {
    exam.review = e.review;
    $('exam-result-view').hidden = true;
    $('exam-question-view').hidden = false;
    setExamMode(true);
    renderReviewQuestion();
  } else {
    showExamResult();
  }
}

async function init() {
  if ('serviceWorker' in navigator) {
    // When a newer version takes over, reload once so the phone never runs
    // a mix of old and new files.
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  const saved = localStorage.getItem(NAME_KEY);
  try {
    await loadQuestions();
    loading.hidden = true;
  } catch (e) {
    loading.hidden = true;
    loadError.hidden = false;
  }
  if (saved) {
    enterApp(saved);
  } else {
    showNamePicker();
  }
}

init();
