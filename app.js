// Theory app: name pick (no login), tabs, learn and practice sessions, mock exam,
// mistakes and saved questions, progress. Questions come from questions.json.
// Progress is saved on the device and synced to Supabase (see sync.js).

const NAME_KEY = 'theory-practice:name';
const LETTERS = ['א', 'ב', 'ג', 'ד'];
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
const loading = $('loading');
const loadError = $('load-error');

let currentName = null;
let questions = [];
let byId = new Map();
let categories = [];
let session = null;
let answered = false;

// ---------- Navigation ----------

function showScreen(name) {
  document.querySelectorAll('[data-screen]').forEach((s) => {
    s.hidden = s.dataset.screen !== name;
  });
  // The running exam and its results belong to the mock-exam tab.
  const tab = name === 'exam' ? 'mock' : name;
  document.querySelectorAll('.tabbar button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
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
  greeting.textContent = `שלום ${name}, כל יום קצת תרגול עושה הבדל.`;
  nameScreen.hidden = true;
  app.hidden = false;
  tabbar.hidden = false;
  switchUser.hidden = false;
  if (!restoreView(name)) {
    renderLearn();
    showScreen('learn');
  }
}

function showNamePicker() {
  currentName = null;
  app.hidden = true;
  tabbar.hidden = true;
  switchUser.hidden = true;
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

switchUser.addEventListener('click', () => {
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
  return { answers: {}, days: [], exams: [], bookmarks: {} };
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
  if (!p.days.includes(today)) p.days.push(today);
  saveProgress(p);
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

// ---------- Learn ----------

function renderLearn() {
  const list = $('category-list');
  list.textContent = '';
  categories.forEach((cat) => {
    const row = document.createElement('div');
    row.className = 'category-row';

    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = cat.name;
    const sub = document.createElement('div');
    sub.className = 'muted small';
    sub.textContent = `${answeredCount(cat.ids)} מתוך ${cat.ids.length} שאלות נלמדו`;
    info.append(title, sub);

    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('div');
    fill.className = 'bar-fill';
    fill.style.width = `${(answeredCount(cat.ids) / cat.ids.length) * 100}%`;
    bar.appendChild(fill);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'primary small-btn';
    btn.textContent = 'ללמוד';
    btn.addEventListener('click', () => {
      startSession([...cat.ids].sort((a, b) => a - b), cat.name, 'learn');
    });

    row.append(info, bar, btn);
    list.appendChild(row);
  });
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
function startSession(ids, label, origin = 'learn') {
  session = { ids, index: 0, correct: 0, label, origin, choice: null, done: false };
  showScreen('quiz');
  renderQuestion();
}

function renderQuestion() {
  answered = false;
  session.choice = null;
  const q = byId.get(session.ids[session.index]);
  const total = session.ids.length;
  $('quiz-meta').textContent = `${session.label} · שאלה ${session.index + 1} מתוך ${total}`;
  $('quiz-bar').style.width = `${(session.index / total) * 100}%`;
  $('quiz-question').textContent = `${q.id}. ${q.question}`;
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
    recordAnswer(q.id, ok);
  }

  [...$('quiz-options').children].forEach((b, i) => {
    b.disabled = true;
    if (i === q.correct) b.classList.add('correct');
    else if (i === choice) b.classList.add('wrong');
  });

  const fb = $('quiz-feedback');
  fb.className = `feedback ${ok ? 'good' : 'bad'}`;
  fb.textContent = `${ok ? 'מצוין!' : 'לא נורא, כל טעות מלמדת.'} התשובה הנכונה: ${LETTERS[q.correct]}. ${q.options[q.correct]}`;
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
  summary.textContent = 'טוענת הסבר...';
  choiceP.hidden = true;
  all.hidden = true;
  list.hidden = true;
  list.textContent = '';

  const row = await fetchExplanation(q.id);
  // The student may have moved on while the explanation was loading.
  if (!answered || session.ids[session.index] !== q.id) return;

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
  const total = session.ids.length;
  const pct = Math.round((session.correct / total) * 100);
  let msg;
  if (pct >= 80) msg = 'מעולה, את על הדרך הנכונה.';
  else if (pct >= 60) msg = 'יפה מאוד, עוד סשן קטן ויהיה מצוין.';
  else msg = 'כל תרגול מקרב אותך למבחן. בואי ננסה שוב.';

  $('quiz-bar').style.width = '100%';
  $('quiz-meta').textContent = session.label;
  $('quiz-question').textContent = `סיימת! ענית נכון על ${session.correct} מתוך ${total} (${pct}%).`;
  $('quiz-options').textContent = '';
  $('quiz-feedback').hidden = true;
  $('quiz-next').hidden = true;

  const box = $('quiz-summary');
  box.textContent = '';
  const p = document.createElement('p');
  p.textContent = msg;
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'primary';
  if (session.origin === 'review') {
    const left = mistakeIds().length;
    again.textContent = 'חזרה לרשימות';
    if (left) p.textContent += ` נשארו ${left} שאלות ברשימת הטעויות.`;
    else p.textContent += ' רשימת הטעויות ריקה. כל הכבוד!';
  } else {
    again.textContent = 'סשן נוסף';
  }
  const origin = session.origin;
  again.addEventListener('click', () => goToTab(origin === 'review' ? 'review' : 'practice'));
  box.append(p, again);
  box.hidden = false;
}

$('quiz-exit').addEventListener('click', () => {
  const origin = session ? session.origin : 'learn';
  session = null;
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
  showScreen(tab);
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
};

// After the cloud copy was merged in, refresh whatever screen is showing.
Sync.onMerged = () => {
  const visible = document.querySelector('[data-screen]:not([hidden])');
  const name = visible ? visible.dataset.screen : '';
  if (name === 'learn') renderLearn();
  if (name === 'progress') renderProgress();
  if (name === 'review') renderReview();
  if (name === 'mock') renderMockHistory();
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
    : 'הקוד לא מתאים לשם הזה. בדקי את הקוד במסך ההתקדמות במכשיר הראשון.';
  msg.hidden = false;
});

function renderProgress() {
  renderSyncInfo();
  const body = $('progress-body');
  body.textContent = '';
  $('app-version').textContent = `גרסה: ${window.THEORY_CONFIG.appVersion}`;
  const p = loadProgress();
  const ids = Object.keys(p.answers);
  const seen = ids.reduce((sum, id) => sum + p.answers[id].seen, 0);
  const correct = ids.reduce((sum, id) => sum + p.answers[id].correct, 0);
  const pct = seen ? Math.round((correct / seen) * 100) : 0;
  const streak = currentStreak(p.days);

  const stats = document.createElement('div');
  stats.className = 'stats';
  [
    [`${ids.length}`, 'שאלות שנלמדו'],
    [`${pct}%`, 'דיוק כולל'],
    [`${streak}`, 'ימים ברצף'],
  ].forEach(([value, label]) => {
    const box = document.createElement('div');
    box.className = 'stat';
    const v = document.createElement('div');
    v.className = 'stat-value';
    v.textContent = value;
    const l = document.createElement('div');
    l.className = 'muted small';
    l.textContent = label;
    box.append(v, l);
    stats.appendChild(box);
  });
  body.appendChild(stats);

  const note = document.createElement('p');
  note.className = 'feedback good';
  note.textContent = streak > 0
    ? `${streak} ימים ברצף! ככה ממשיכים.`
    : 'היום הוא יום טוב להתחיל. אפילו עשר שאלות נחשבות.';
  body.appendChild(note);

  const mistakes = mistakeIds().length;
  const saved = savedIds().length;
  if (mistakes || saved) {
    const line = document.createElement('p');
    line.className = 'muted';
    line.textContent = `ברשימת הטעויות: ${mistakes} שאלות. שאלות שמורות: ${saved}.`;
    body.appendChild(line);
  }

  if (p.exams.length) {
    const passedCount = p.exams.filter((r) => r.passed).length;
    const last = p.exams[p.exams.length - 1];
    const examLine = document.createElement('p');
    examLine.className = 'muted';
    examLine.textContent = `מבחני דמה: ${p.exams.length}, מתוכם עברת ${passedCount}. התוצאה האחרונה: ${last.score} מתוך ${last.total}.`;
    body.appendChild(examLine);
  }

  categories.forEach((cat) => {
    const done = answeredCount(cat.ids);
    const row = document.createElement('div');
    row.className = 'category-row';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = cat.name;
    const sub = document.createElement('div');
    sub.className = 'muted small';
    sub.textContent = `${done} מתוך ${cat.ids.length}`;
    info.append(title, sub);
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('div');
    fill.className = 'bar-fill';
    fill.style.width = `${(done / cat.ids.length) * 100}%`;
    bar.appendChild(fill);
    row.append(info, bar);
    body.appendChild(row);
  });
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
    row.className = 'category-row';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${r.score} מתוך ${r.total}`;
    const sub = document.createElement('div');
    sub.className = 'muted small';
    sub.textContent = `${new Date(r.at).toLocaleDateString('he-IL')} · ${r.passed ? 'עברת' : 'לא עברת הפעם'}`;
    info.append(title, sub);
    row.appendChild(info);
    // Exams saved from this version on keep their questions, so they can be reviewed later.
    if (Array.isArray(r.ids) && Array.isArray(r.answers)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'primary small-btn';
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
  startExam(shuffle(pool).slice(0, EXAM_COUNT), licence);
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
  window.scrollTo(0, 0);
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

  const box = $('exam-review-explain');
  fillExplanation(box, q, choice, () => exam && exam.review && exam.review.list[exam.review.pos] === i);
  window.scrollTo(0, 0);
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
