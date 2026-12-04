// Theory app: name pick (no login), tabs, learn and practice sessions, progress.
// Questions come from questions.json. Progress is saved on the device for now;
// it moves to Supabase in a later phase.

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
  greeting.textContent = `שלום ${name}, כל יום קצת תרגול עושה הבדל.`;
  nameScreen.hidden = true;
  app.hidden = false;
  tabbar.hidden = false;
  switchUser.hidden = false;
  renderLearn();
  showScreen('learn');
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
  localStorage.removeItem(NAME_KEY);
  nameInput.value = '';
  showNamePicker();
});

// ---------- Progress (on device) ----------

function progressKey() {
  return `theory-practice:progress:${currentName}`;
}

function loadProgress() {
  try {
    const p = JSON.parse(localStorage.getItem(progressKey()));
    if (p && p.answers) return { answers: p.answers, days: p.days || [], exams: p.exams || [] };
    return { answers: {}, days: [], exams: [] };
  } catch (e) {
    return { answers: {}, days: [], exams: [] };
  }
}

function saveProgress(p) {
  localStorage.setItem(progressKey(), JSON.stringify(p));
}

function todayKey(date = new Date()) {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

function recordAnswer(id, ok) {
  const p = loadProgress();
  const a = p.answers[id] || { seen: 0, correct: 0 };
  a.seen += 1;
  if (ok) a.correct += 1;
  a.last = ok;
  p.answers[id] = a;
  const today = todayKey();
  if (!p.days.includes(today)) p.days.push(today);
  saveProgress(p);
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
      startSession([...cat.ids].sort((a, b) => a - b), cat.name, false);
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
  startSession(shuffle(pool).slice(0, count), label, true);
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
  startSession([id], `שאלה ${id} · ${q.category}`, false);
});

// ---------- Quiz ----------

function startSession(ids, label) {
  session = { ids, index: 0, correct: 0, label };
  showScreen('quiz');
  renderQuestion();
}

function renderQuestion() {
  answered = false;
  const q = byId.get(session.ids[session.index]);
  const total = session.ids.length;
  $('quiz-meta').textContent = `${session.label} · שאלה ${session.index + 1} מתוך ${total}`;
  $('quiz-bar').style.width = `${(session.index / total) * 100}%`;
  $('quiz-question').textContent = `${q.id}. ${q.question}`;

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

function answer(choice) {
  if (answered) return;
  answered = true;
  const q = byId.get(session.ids[session.index]);
  const ok = choice === q.correct;
  if (ok) session.correct += 1;
  recordAnswer(q.id, ok);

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
  again.textContent = 'סשן נוסף';
  again.addEventListener('click', () => {
    showScreen('practice');
    renderPracticeForm();
  });
  box.append(p, again);
  box.hidden = false;
}

$('quiz-exit').addEventListener('click', () => {
  session = null;
  renderLearn();
  showScreen('learn');
});

// ---------- Progress screen ----------

function renderProgress() {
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

let exam = null; // { ids, answers, index, endAt, startedAt, finished, result, timer, licence }

function fmtClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function renderMock() {
  const sel = $('f-mock-licence');
  sel.textContent = '';
  sel.appendChild(new Option('כל הרישיונות', ''));
  Object.keys(LICENCE_NAMES).forEach((k) => sel.appendChild(new Option(LICENCE_NAMES[k], k)));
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
  };
  exam.timer = setInterval(tickExam, 1000);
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

  const img = $('exam-image');
  img.onerror = () => { img.hidden = true; };
  if (q.image) {
    img.src = q.image;
    img.hidden = false;
  } else {
    img.hidden = true;
    img.removeAttribute('src');
  }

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

function finishExam(timeUp) {
  if (!exam || exam.finished) return;
  exam.finished = true;
  clearInterval(exam.timer);
  exam.timer = null;

  let score = 0;
  const wrong = [];
  exam.ids.forEach((id, i) => {
    const q = byId.get(id);
    const choice = exam.answers[i];
    if (choice === null) {
      wrong.push({ q, choice: null });
      return;
    }
    const ok = choice === q.correct;
    recordAnswer(id, ok);
    if (ok) score += 1;
    else wrong.push({ q, choice });
  });

  const seconds = Math.min(EXAM_SECONDS, Math.round((Date.now() - exam.startedAt) / 1000));
  const passed = score >= EXAM_PASS;
  const p = loadProgress();
  p.exams = [
    ...p.exams,
    { at: new Date().toISOString(), score, total: EXAM_COUNT, passed, seconds, timeUp, licence: exam.licence },
  ].slice(-30);
  saveProgress(p);

  exam.result = { score, passed, seconds, timeUp, wrong };
  showExamResult();
}

function showExamResult() {
  const r = exam.result;
  $('exam-question-view').hidden = true;
  $('exam-result-view').hidden = false;
  $('exam-result-score').textContent = `${r.score} מתוך ${EXAM_COUNT}`;

  const msg = $('exam-result-msg');
  const prefix = r.timeUp ? 'הזמן נגמר. ' : '';
  msg.className = `feedback ${r.passed ? 'good' : 'bad'}`;
  msg.textContent = r.passed
    ? `${prefix}עברת את המבחן! מעבר הוא ${EXAM_PASS} תשובות נכונות לפחות. מעולה.`
    : `${prefix}לא נורא, עוד לא הגעת ל-${EXAM_PASS}. עברי על השאלות שטעית, וכל מבחן נוסף יהיה טוב יותר.`;
  msg.hidden = false;

  $('exam-wrong-title').textContent = r.wrong.length
    ? 'השאלות שטעית או לא ענית עליהן'
    : 'כל התשובות נכונות';
  const list = $('exam-wrong');
  list.textContent = '';
  r.wrong.forEach(({ q, choice }) => list.appendChild(buildWrongItem(q, choice)));
}

// One wrong (or unanswered) question, with a "why?" that loads the stored explanation.
function buildWrongItem(q, choice) {
  const li = document.createElement('li');
  li.className = 'wrong-item';

  const text = document.createElement('strong');
  text.textContent = `${q.id}. ${q.question}`;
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
  btn.textContent = 'למה?';
  const box = document.createElement('div');
  box.className = 'explain';
  box.hidden = true;

  btn.addEventListener('click', async () => {
    if (!box.hidden) {
      box.hidden = true;
      btn.textContent = 'למה?';
      return;
    }
    box.hidden = false;
    btn.textContent = 'סגירת ההסבר';
    if (box.dataset.loaded) return;
    box.textContent = 'טוענת הסבר...';
    const row = await fetchExplanation(q.id);
    box.textContent = '';
    if (!row) {
      box.textContent = 'ההסבר לשאלה הזו עדיין לא נוסף. התשובה הנכונה מסומנת למעלה.';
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
    const correctWhy = document.createElement('p');
    correctWhy.textContent = `למה ${LETTERS[q.correct]} נכונה: ${row.option_explanations[q.correct]}`;
    box.appendChild(correctWhy);
    box.dataset.loaded = '1';
  });

  li.append(text, yours, right, btn, box);
  return li;
}

$('exam-back').addEventListener('click', () => {
  exam = null;
  renderMock();
  showScreen('mock');
});

// ---------- Start ----------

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
