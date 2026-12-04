// Phase 0 shell: name pick (no login), tab navigation, and a service worker
// for offline use. Real features are added in later phases.

const STORAGE_KEY = 'theory-practice:name';

const nameScreen = document.getElementById('name-screen');
const nameForm = document.getElementById('name-form');
const nameInput = document.getElementById('name-input');
const app = document.getElementById('app');
const tabbar = document.getElementById('tabbar');
const switchUser = document.getElementById('switch-user');
const greeting = document.getElementById('greeting');

function showTab(name) {
  document.querySelectorAll('[data-screen]').forEach((s) => {
    s.hidden = s.dataset.screen !== name;
  });
  document.querySelectorAll('.tabbar button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === name);
  });
}

function enterApp(name) {
  greeting.textContent = `שלום ${name}, כל יום קצת תרגול עושה הבדל.`;
  nameScreen.hidden = true;
  app.hidden = false;
  tabbar.hidden = false;
  switchUser.hidden = false;
  showTab('learn');
}

function showNamePicker() {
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
  localStorage.setItem(STORAGE_KEY, name);
  enterApp(name);
});

tabbar.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (btn) showTab(btn.dataset.tab);
});

switchUser.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEY);
  nameInput.value = '';
  showNamePicker();
});

const savedName = localStorage.getItem(STORAGE_KEY);
if (savedName) {
  enterApp(savedName);
} else {
  showNamePicker();
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
