'use strict';

const KEY = 'sets.v1';
const WARMUP = [{ pct: 0.5, reps: 10 }, { pct: 0.8, reps: 5 }];
const WARMUP_REST = 30;
const KG_STEP = 2.5;
const TIME_STEP = 30;

let S = null;
let nav = { tab: 'today' };
let memoryOnly = false;
const app = document.getElementById('app');
const timerEl = document.getElementById('timer');
const tabsEl = document.getElementById('tabs');

// ---------- storage ----------

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    memoryOnly = true;
    return null;
  }
}

function save() {
  if (memoryOnly) return;
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { memoryOnly = true; }
}

const uid = () => Math.random().toString(36).slice(2, 10);

function fresh(plan) {
  return Object.assign({
    v: 1,
    workouts: [],
    splits: [],
    activeSplit: null,
    pos: 0,
    cardio: {
      pre: { on: false, min: 10, speed: 5.5, incline: 5.5 },
      post: { on: false, min: 30, speed: 5.5, incline: 5.5 },
    },
    settings: { autoStart: false, sound: true, notify: false, awake: true },
    sessions: [],
    active: null,
    timer: null,
  }, plan);
}

// Fixed ids so a plan shared between phones lines up with its history.
function samplePlan() {
  const pl = lang === 'pl';
  const w = (id, name, list) => ({
    id, name,
    exercises: list.map((n, i) => ({ id: id + '-' + i, name: n, sets: 2, repMin: 4, repMax: 8, rest: 120, warmup: true })),
  });
  const workouts = pl ? [
    w('upper', 'Góra', ['Wyciskanie na barki', 'Rozpiętki', 'Wiosłowanie', 'Prostowanie ramion na wyciągu', 'Uginanie na modlitewniku']),
    w('lower', 'Dół', ['Wspięcia na palce', 'Suwnica', 'Uginanie nóg', 'Brzuszki na maszynie', 'Przywodziciele']),
    w('push', 'Push', ['Wyciskanie na skosie', 'Wznosy bokiem', 'Prostowanie ramion na wyciągu']),
    w('pull', 'Pull', ['Wiosłowanie na kaptury', 'Wiosłowanie na najszersze', 'Uginanie na modlitewniku']),
    w('legs', 'Nogi', ['Wspięcia na palce', 'Uginanie nóg', 'Prostowanie nóg', 'Przywodziciele', 'Brzuszki na maszynie']),
  ] : [
    w('upper', 'Upper', ['Shoulder press', 'Chest fly', 'Row', 'Pushdown', 'Preacher curl']),
    w('lower', 'Lower', ['Calf raise', 'Leg press', 'Leg curl', 'Ab machine', 'Adductor machine']),
    w('push', 'Push', ['Incline press', 'Lateral raise', 'Pushdown']),
    w('pull', 'Pull', ['Trap row', 'Lat row', 'Preacher curl']),
    w('legs', 'Legs', ['Calf raise', 'Leg curl', 'Leg extension', 'Adductor machine', 'Ab machine']),
  ];
  const splits = [
    { id: 'ulppl', name: pl ? 'Góra, dół, push, pull, nogi' : 'Upper, lower, push, pull, legs', days: ['upper', 'lower', null, 'push', 'pull', 'legs', null] },
    { id: 'ulul', name: pl ? 'Góra, dół dwa razy' : 'Upper, lower twice', days: ['upper', 'lower', null, 'upper', 'lower', null, null] },
  ];
  return {
    workouts, splits, activeSplit: 'ulppl', pos: 0,
    cardio: {
      pre: { on: true, min: 10, speed: 5.5, incline: 5.5 },
      post: { on: true, min: 30, speed: 5.5, incline: 5.5 },
    },
  };
}

// ---------- helpers ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => {
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const kg = (n) => n == null || n === '' ? '' : String(Math.round(n * 100) / 100).replace('.', ',');
const roundKg = (n) => Math.round(n / KG_STEP) * KG_STEP;
const clock = (sec) => {
  sec = Math.max(0, Math.round(sec));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
};
const workoutById = (id) => S.workouts.find((w) => w.id === id);
const splitById = (id) => S.splits.find((s) => s.id === id);
const activeSession = () => S.sessions.find((s) => s.id === S.active);
const dayName = (id) => id ? (workoutById(id)?.name ?? L('deleted')) : L('rest');
const fmtDate = (iso, opts) => new Date(iso).toLocaleDateString('en-GB', opts ?? { weekday: 'long', day: 'numeric', month: 'long' });

// "2" or "2,5" reads as minutes, "90" as seconds, "2:30" as m:ss
function parseDuration(text) {
  text = String(text).trim();
  if (text.includes(':')) {
    const [m, s] = text.split(':');
    return (parseInt(m, 10) || 0) * 60 + (parseInt(s, 10) || 0);
  }
  const n = num(text);
  if (n == null) return null;
  return n <= 15 ? Math.round(n * 60) : Math.round(n);
}

function lastSetsFor(name) {
  const key = name.trim().toLowerCase();
  for (let i = S.sessions.length - 1; i >= 0; i--) {
    const s = S.sessions[i];
    if (!s.finished) continue;
    const ex = s.ex.find((e) => e.name.trim().toLowerCase() === key);
    const done = ex?.sets.filter((x) => x.done);
    if (done?.length) return done;
  }
  return null;
}

function knownNames() {
  const names = new Set();
  S.workouts.forEach((w) => w.exercises.forEach((e) => e.name && names.add(e.name.trim())));
  S.sessions.forEach((s) => s.ex.forEach((e) => names.add(e.name.trim())));
  return [...names].sort((a, b) => a.localeCompare(b));
}

function refreshNameList() {
  document.getElementById('exercise-names').innerHTML = knownNames().map((n) => `<option value="${esc(n)}">`).join('');
}


// In-page replacement for confirm/alert: those look out of place in a Home Screen app.
function ask(text, ok = 'OK', opts = {}) {
  return new Promise((done) => {
    const box = document.createElement('div');
    box.className = 'sheet';
    box.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true">
      <p>${esc(text).replace(/\n/g, '<br>')}</p>
      <div class="sheet-btns">
        ${opts.only ? '' : `<button data-r="0">${L('back')}</button>`}
        <button data-r="1" class="${opts.danger ? 'danger' : 'ok'}">${esc(ok)}</button>
      </div></div>`;
    box.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-r]');
      if (!b && ev.target !== box) return;
      ev.stopPropagation();
      box.remove();
      done(b?.dataset.r === '1');
    });
    document.body.append(box);
    box.querySelector('[data-r="1"]').focus();
  });
}
const tell = (text) => ask(text, 'OK', { only: true });

// ---------- language ----------

const TEXT = {
  en: {
    tabToday: 'Today', tabPlan: 'Plan', tabProgress: 'Progress', tabSettings: 'Settings',
    obIntro: 'Log your gym workouts and watch the weights go up. Everything stays on this phone.',
    obSample: 'Use the example plan', obEmpty: 'Make my own plan', obFile: 'I have a plan file',
    noWorkouts: 'No workouts yet', makeWorkout: 'Add a workout',
    pick: 'Pick a workout', back: 'Back', noExercises: 'No exercises yet',
    start: 'Start workout', different: 'Do a different workout',
    restDay: 'Rest day', next: 'Next: {0}', skipRest: 'Skip rest day', trainAnyway: 'Train anyway',
    walk: 'Walk {0} min', walkShort: 'Walk', speedIncline: 'Speed {0} · incline {1}', timer: 'Timer',
    firstHint: 'Tap the circle after each set. The rest timer starts from there.',
    repRange: '{0}–{1} reps', lastTime: 'Last time {0}', firstTime: 'First time',
    warmup: 'Warm-up', reps: 'reps',
    finish: 'Finish workout', cancelWorkout: 'Cancel workout', deleteSession: 'Delete this workout',
    workouts: 'Workouts', addWorkout: 'Add workout', order: 'Order of days', addOrder: 'Add order', noDays: 'No days',
    treadmill: 'Treadmill', before: 'Before workout', after: 'After workout', min: 'min', speed: 'Speed', incline: 'Incline',
    rest: 'Rest', inUse: 'In use', useThis: 'Use this', name: 'Name',
    orderHint: 'The app goes through these days one by one, then starts again from day 1.', addDay: 'Add day', day: 'Day {0}', delete: 'Delete',
    workoutName: 'Workout name', exSub: '{0} · {1}–{2} reps · rest {3}', noName: 'No name', addExercise: 'Add exercise', deleteWorkout: 'Delete workout',
    exName: 'Exercise name', sets: 'Sets', repsLabel: 'Reps', to: 'to', warmFirst: 'Warm up first', warmHint: '10 reps at 50%, then 5 at 80%', moveUp: 'Move up',
    progress: 'Progress', progressEmpty: 'Finish a workout and your progress shows up here.',
    bestWeek: 'Best set this week. {0} kg since {1}.', bestOne: 'Best set. Do it again next week and a line appears.',
    past: 'Past workouts', weekOf: 'Week of {0}', exercise: 'Exercise',
    restTimer: 'Rest timer', autoStart: 'Start on its own', sound: 'Sound at the end', notify: 'Notification at the end', awake: 'Keep the screen on',
    timerNote: 'Keep the app open. When the phone locks, the timer stops.',
    data: 'Your data', backup: 'Save a backup', share: 'Send my plan to someone', open: 'Open a backup or plan', csv: 'Export for Excel',
    onlyHere: 'Your data is only on this phone.', cantSave: 'This browser can’t save. Add Sets to your Home Screen.',
    deleteAll: 'Delete everything', language: 'Language',
    restLabel: 'Rest', nextSet: 'Next: set {0}', nextEx: 'Next: {0}', nextWarm: 'Next: warm-up 2',
    timeUp: 'Time’s up', hide: 'Hide', pause: 'Pause', resume: 'Resume', startBtn: 'Start', done: 'Done', restOver: 'Rest is over',
    finishQ: 'Finish and save this workout?', noTicks: 'No sets are ticked. Finish anyway?',
    loose: 'Sets without a tick won’t be saved ({0}).', finishBtn: 'Finish',
    cancelQ: 'Cancel this workout? Nothing will be saved.', cancelBtn: 'Cancel workout',
    deleteSessionQ: 'Delete this workout from your history?', deleteOrderQ: 'Delete this order of days? Your workouts stay.',
    deleteWorkoutQ: 'Delete this workout? Your history stays.',
    eraseQ: 'Delete your plan and all your workouts from this phone?', eraseQ2: 'Are you sure? Without a backup there’s no way back.',
    usePlanQ: 'Use this plan? It replaces your plan. Your history stays.', usePlan: 'Use plan',
    openQ: 'Open this backup? It replaces everything on this phone.', openBtn: 'Open',
    notSets: 'This file isn’t from Sets.', notifOff: 'Notifications are off for Sets. Turn them on in Settings > Notifications.',
    newWorkout: 'New workout', workout: 'Workout', deleted: 'Deleted',
    whichPlan: 'Which plan are you doing?', addPlan: 'Add a plan', yourDays: 'Your days', changeDays: 'Change',
    more: 'More', allWorkouts: 'All workouts', minutes: 'Minutes', newPlan: 'New plan', deletePlanQ: 'Delete this plan? Your workouts stay.',
    timeLeft: 'Time left',
  },
  pl: {
    tabToday: 'Dziś', tabPlan: 'Plan', tabProgress: 'Postępy', tabSettings: 'Ustawienia',
    obIntro: 'Zapisuj treningi i patrz, jak rosną ciężary. Wszystko zostaje na tym telefonie.',
    obSample: 'Użyj przykładowego planu', obEmpty: 'Ułożę własny plan', obFile: 'Mam plik z planem',
    noWorkouts: 'Nie masz jeszcze treningów', makeWorkout: 'Dodaj trening',
    pick: 'Wybierz trening', back: 'Wróć', noExercises: 'Brak ćwiczeń',
    start: 'Zacznij trening', different: 'Inny trening',
    restDay: 'Dzień przerwy', next: 'Następny: {0}', skipRest: 'Pomiń przerwę', trainAnyway: 'Trenuj mimo to',
    walk: 'Marsz {0} min', walkShort: 'Marsz', speedIncline: 'Prędkość {0} · nachylenie {1}', timer: 'Minutnik',
    firstHint: 'Po każdej serii stuknij kółko. Wtedy rusza minutnik przerwy.',
    repRange: '{0}–{1} powt.', lastTime: 'Ostatnio {0}', firstTime: 'Pierwszy raz',
    warmup: 'Rozgrzewka', reps: 'powt.',
    finish: 'Zakończ trening', cancelWorkout: 'Przerwij trening', deleteSession: 'Usuń ten trening',
    workouts: 'Treningi', addWorkout: 'Dodaj trening', order: 'Kolejność dni', addOrder: 'Dodaj kolejność', noDays: 'Brak dni',
    treadmill: 'Bieżnia', before: 'Przed treningiem', after: 'Po treningu', min: 'min', speed: 'Prędkość', incline: 'Nachylenie',
    rest: 'Przerwa', inUse: 'W użyciu', useThis: 'Wybierz', name: 'Nazwa',
    orderHint: 'Aplikacja idzie przez te dni po kolei, a potem wraca do dnia 1.', addDay: 'Dodaj dzień', day: 'Dzień {0}', delete: 'Usuń',
    workoutName: 'Nazwa treningu', exSub: '{0} · {1}–{2} powt. · przerwa {3}', noName: 'Bez nazwy', addExercise: 'Dodaj ćwiczenie', deleteWorkout: 'Usuń trening',
    exName: 'Nazwa ćwiczenia', sets: 'Serie', repsLabel: 'Powtórzenia', to: 'do', warmFirst: 'Najpierw rozgrzewka', warmHint: '10 powt. na 50%, potem 5 na 80%', moveUp: 'Przesuń wyżej',
    progress: 'Postępy', progressEmpty: 'Skończ pierwszy trening, a tu zobaczysz postępy.',
    bestWeek: 'Najlepsza seria w tym tygodniu. {0} kg od {1}.', bestOne: 'Najlepsza seria. Zrób to ćwiczenie w przyszłym tygodniu, a pojawi się wykres.',
    past: 'Poprzednie treningi', weekOf: 'Tydzień od {0}', exercise: 'Ćwiczenie',
    restTimer: 'Minutnik przerwy', autoStart: 'Rusza sam', sound: 'Dźwięk na koniec', notify: 'Powiadomienie na koniec', awake: 'Nie wygaszaj ekranu',
    timerNote: 'Nie zamykaj aplikacji. Gdy telefon się zablokuje, minutnik staje.',
    data: 'Twoje dane', backup: 'Zrób kopię zapasową', share: 'Wyślij komuś swój plan', open: 'Otwórz kopię lub plan', csv: 'Eksport do Excela',
    onlyHere: 'Twoje dane są tylko na tym telefonie.', cantSave: 'Ta przeglądarka nie zapisuje danych. Dodaj Sets do ekranu początkowego.',
    deleteAll: 'Usuń wszystko', language: 'Język',
    restLabel: 'Przerwa', nextSet: 'Teraz seria {0}', nextEx: 'Teraz: {0}', nextWarm: 'Teraz rozgrzewka 2',
    timeUp: 'Koniec przerwy', hide: 'Ukryj', pause: 'Pauza', resume: 'Wznów', startBtn: 'Start', done: 'Gotowe', restOver: 'Koniec przerwy',
    finishQ: 'Zakończyć i zapisać trening?', noTicks: 'Żadna seria nie jest zaznaczona. Zakończyć mimo to?',
    loose: 'Serie bez zaznaczenia nie zostaną zapisane ({0}).', finishBtn: 'Zakończ',
    cancelQ: 'Przerwać trening? Nic nie zostanie zapisane.', cancelBtn: 'Przerwij',
    deleteSessionQ: 'Usunąć ten trening z historii?', deleteOrderQ: 'Usunąć tę kolejność dni? Treningi zostaną.',
    deleteWorkoutQ: 'Usunąć ten trening z planu? Historia zostanie.',
    eraseQ: 'Usunąć plan i wszystkie treningi z tego telefonu?', eraseQ2: 'Na pewno? Bez kopii zapasowej nie da się tego odzyskać.',
    usePlanQ: 'Użyć tego planu? Zastąpi obecny plan, historia zostanie.', usePlan: 'Użyj planu',
    openQ: 'Otworzyć kopię? Zastąpi wszystko na tym telefonie.', openBtn: 'Otwórz',
    notSets: 'Ten plik nie pochodzi z Sets.', notifOff: 'Powiadomienia dla Sets są wyłączone. Włącz je w Ustawieniach > Powiadomienia.',
    newWorkout: 'Nowy trening', workout: 'Trening', deleted: 'Usunięty',
    whichPlan: 'Który plan robisz?', addPlan: 'Dodaj plan', yourDays: 'Twoje dni', changeDays: 'Zmień',
    more: 'Więcej', allWorkouts: 'Wszystkie treningi', minutes: 'Minuty', newPlan: 'Nowy plan', deletePlanQ: 'Usunąć ten plan? Treningi zostaną.',
    timeLeft: 'Pozostały czas',
  },
};

let lang = (() => {
  try { const v = localStorage.getItem('sets.lang'); if (v) return v; } catch {}
  return (navigator.language || '').toLowerCase().startsWith('pl') ? 'pl' : 'en';
})();

function L(key, ...args) {
  const s = TEXT[lang][key] ?? TEXT.en[key] ?? key;
  return s.replace(/\{(\d)\}/g, (_, i) => args[i]);
}

// 1 seria, 2–4 serie, 5+ serii (but 12–14 serii)
function setsWord(n) {
  if (lang === 'en') return n === 1 ? '1 set' : `${n} sets`;
  const last = n % 10, lastTwo = n % 100;
  if (n === 1) return '1 seria';
  if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return `${n} serie`;
  return `${n} serii`;
}

const locale = () => lang === 'pl' ? 'pl-PL' : 'en-GB';

function setLang(next) {
  lang = next;
  try { localStorage.setItem('sets.lang', next); } catch {}
  document.documentElement.lang = next;
  render();
}

// ---------- rotation ----------

function currentSplit() { return splitById(S.activeSplit) ?? S.splits[0] ?? null; }

function advanceAfter(workoutId) {
  const split = currentSplit();
  if (!split || !split.days.length) return;
  const n = split.days.length;
  for (let k = 0; k < n; k++) {
    const i = (S.pos + k) % n;
    if (split.days[i] === workoutId) { S.pos = (i + 1) % n; return; }
  }
}

// ---------- sessions ----------

function startWorkout(workoutId) {
  const w = workoutById(workoutId);
  if (!w) return;
  const session = {
    id: uid(),
    date: new Date().toISOString(),
    workoutId: w.id,
    name: w.name,
    cardio: {
      pre: S.cardio.pre.on ? { ...S.cardio.pre, done: false } : null,
      post: S.cardio.post.on ? { ...S.cardio.post, done: false } : null,
    },
    ex: w.exercises.map((e) => {
      const last = lastSetsFor(e.name);
      return {
        name: e.name, rest: e.rest, repMin: e.repMin, repMax: e.repMax, warmup: e.warmup,
        last: last ? last.map((x) => ({ w: x.w, r: x.r })) : null,
        warm: WARMUP.map(() => false),
        sets: Array.from({ length: e.sets }, (_, i) => ({
          w: last ? (last[i] ?? last[last.length - 1]).w : null,
          r: null,
          done: false,
        })),
      };
    }),
    finished: false,
  };
  S.sessions.push(session);
  S.active = session.id;
  save();
  nav = { tab: 'today' };
  render();
  keepAwake();
}

async function finishWorkout() {
  const s = activeSession();
  const loose = s.ex.reduce((n, e) => n + e.sets.filter((x) => !x.done && x.w != null && x.r != null).length, 0);
  const doneCount = s.ex.reduce((n, e) => n + e.sets.filter((x) => x.done).length, 0);
  let msg = L(doneCount ? 'finishQ' : 'noTicks');
  if (loose) msg += '\n\n' + L('loose', loose);
  if (!await ask(msg, L('finishBtn'))) return;
  s.finished = true;
  s.end = new Date().toISOString();
  S.active = null;
  advanceAfter(s.workoutId);
  stopTimer();
  save();
  releaseAwake();
  render();
}

async function discardWorkout() {
  if (!await ask(L('cancelQ'), L('cancelBtn'), { danger: true })) return;
  S.sessions = S.sessions.filter((s) => s.id !== S.active);
  S.active = null;
  stopTimer();
  save();
  releaseAwake();
  render();
}

function warmWeight(ex, k) {
  const top = ex.sets[0]?.w;
  return top ? roundKg(top * WARMUP[k].pct) : null;
}

// ---------- timer ----------
// S.timer = { label, sub, total, endAt (ms, when running), left (sec, when paused), rang }

function setTimer(label, sub, seconds, run) {
  S.timer = { label, sub, total: seconds, left: seconds, endAt: null, rang: false, big: false };
  if (run) startTimer();
  save();
  drawTimer();
}

function timeLeft() {
  const t = S.timer;
  if (!t) return 0;
  return t.endAt ? Math.max(0, (t.endAt - Date.now()) / 1000) : t.left;
}

function startTimer() {
  const t = S.timer;
  if (!t) return;
  if (t.rang || t.left <= 0) { t.left = t.total; t.rang = false; }
  t.endAt = Date.now() + t.left * 1000;
  t.big = true;
  unlockAudio();
  save();
  drawTimer();
}

function pauseTimer() {
  const t = S.timer;
  t.left = timeLeft();
  t.endAt = null;
  save();
  drawTimer();
}

function nudgeTimer(delta) {
  const t = S.timer;
  if (t.rang) { t.rang = false; t.left = 0; }
  if (t.endAt) t.endAt = Math.max(Date.now(), t.endAt + delta * 1000);
  else t.left = Math.max(0, t.left + delta);
  t.total = Math.max(0, t.total + delta);
  save();
  drawTimer();
}

function stopTimer() {
  S.timer = null;
  save();
  drawTimer();
}

function drawTimer() {
  const t = S?.timer;
  document.body.classList.toggle('timer-big', !!t?.big);
  if (!t) { timerEl.hidden = true; timerEl.className = ''; timerEl.innerHTML = ''; return; }
  timerEl.hidden = false;
  const running = !!t.endAt;
  const caption = t.rang ? L('timeUp') : t.label;
  timerEl.className = (t.big ? 'big' : 'bar') + (t.rang ? ' ring' : '');
  const playAct = running ? 'timer-pause' : 'timer-start';
  if (t.big) {
    const playText = running ? L('pause') : !t.rang && t.left > 0 && t.left < t.total ? L('resume') : L('startBtn');
    timerEl.innerHTML = `
      <p class="cap">${esc(caption)}</p>
      <input class="time" inputmode="decimal" value="${clock(timeLeft())}" aria-label="${L('timeLeft')}" data-act="timer-edit">
      <p class="sub">${esc(t.sub || '')}</p>
      <div class="adjs">
        <button data-act="timer-minus" aria-label="−30 s">−30 s</button>
        <button data-act="timer-plus" aria-label="+30 s">+30 s</button>
      </div>
      <div class="circles">
        <button class="circle gray" data-act="${t.rang ? 'timer-close' : 'timer-hide'}">${t.rang ? L('done') : L('hide')}</button>
        <button class="circle go ${running ? 'pause' : ''}" data-act="${playAct}">${playText}</button>
      </div>`;
  } else {
    timerEl.innerHTML = `
      <button class="open" data-act="timer-open"><span class="time-s">${clock(timeLeft())}</span><span class="cap">${esc([caption, t.sub].filter(Boolean).join(' · '))}</span></button>
      <button class="play" data-act="${playAct}" aria-label="${running ? L('pause') : L('startBtn')}">${running ? '❚❚' : '▶'}</button>
      <button class="x" data-act="timer-close" aria-label="${L('done')}">×</button>`;
  }
}

function tick() {
  const t = S?.timer;
  if (!t || !t.endAt) return;
  const left = timeLeft();
  const field = timerEl.querySelector('.time');
  if (field && document.activeElement !== field) field.value = clock(left);
  const small = timerEl.querySelector('.time-s');
  if (small) small.textContent = clock(left);
  if (left <= 0) {
    t.endAt = null;
    t.left = 0;
    t.rang = true;
    t.big = true;
    save();
    drawTimer();
    alarm(t);
  }
}

// ---------- alarm: sound, notification, screen ----------

let beep = null;
let audioReady = false;

function beepUrl() {
  const rate = 22050;
  const tones = [0, 0.32, 0.64];
  const len = Math.floor(rate * 1.1);
  const buf = new ArrayBuffer(44 + len * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    const on = tones.some((s) => t >= s && t < s + 0.2);
    const sample = on ? Math.sin(2 * Math.PI * 1046 * t) * 0.6 : 0;
    v.setInt16(44 + i * 2, sample * 32767, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

// iOS only lets a page play sound after a tap, so prime the element on the tap
// that starts a timer. "ambient" mixes with music, so priming doesn't stop it.
function unlockAudio() {
  if (audioReady || !S.settings.sound) return;
  beep = beep || new Audio(beepUrl());
  if (navigator.audioSession) navigator.audioSession.type = 'ambient';
  beep.muted = true;
  beep.play().then(() => { beep.pause(); beep.currentTime = 0; beep.muted = false; audioReady = true; }).catch(() => {});
}

// "playback" is a non-mixing session, which is what makes iOS pause other apps' music.
function alarm(t) {
  if (S.settings.sound && beep) {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    beep.currentTime = 0;
    beep.play().catch(() => {});
  }
  if (S.settings.notify && 'Notification' in window && Notification.permission === 'granted') {
    navigator.serviceWorker?.ready.then((reg) =>
      reg.showNotification(L('restOver'), { body: t.sub ? `${t.label} · ${t.sub}` : t.label, tag: 'sets-timer' })
    ).catch(() => {});
  }
}

let wakeLock = null;
async function keepAwake() {
  if (!S.settings.awake || !S.active || !('wakeLock' in navigator) || document.hidden) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { wakeLock = null; }
}
function releaseAwake() { wakeLock?.release().catch(() => {}); wakeLock = null; }

// ---------- views ----------

const ICONS = {
  today: '<path d="M6.5 9v6M17.5 9v6M4 10.5v3M20 10.5v3M6.5 12h11"/>',
  plan: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  progress: '<path d="M3 18l6-6 4 4 8-9"/><path d="M15 7h6v6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
};

function renderTabs() {
  tabsEl.innerHTML = Object.keys(ICONS).map((k) => `<button data-tab="${k}" class="${nav.tab === k ? 'on' : ''}">
    <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg><span>${L('tab' + k[0].toUpperCase() + k.slice(1))}</span></button>`).join('');
}

function render() {
  document.documentElement.lang = lang;
  if (!S) { renderOnboarding(); return; }
  const working = !!S.active;
  document.body.classList.toggle('working', working);
  tabsEl.hidden = working;
  renderTabs();
  refreshNameList();
  const views = {
    today: renderToday,
    plan: renderPlan,
    split: renderSplitEdit,
    workout: renderWorkoutEdit,
    exercise: renderExerciseEdit,
    workouts: renderAllWorkouts,
    treadmill: renderTreadmill,
    history: renderHistoryItem,
    progress: renderProgress,
    settings: renderSettings,
  };
  if (working) renderSession();
  else (views[nav.view || nav.tab] || renderToday)();
  drawTimer();
}

function go(tab, view, id, extra) {
  nav = { tab, view, id, ...extra };
  render();
  window.scrollTo(0, 0);
}

const langButton = () => `<button class="pill" data-act="lang" aria-label="${L('language')}">${lang === 'pl' ? 'English' : 'Polski'}</button>`;
const fmtDay = (iso) => {
  const s = new Date(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  return s[0].toUpperCase() + s.slice(1);
};

function renderOnboarding() {
  tabsEl.hidden = true;
  app.innerHTML = `<div class="topbar"><span></span>${langButton()}</div>
    <div class="onboard">
      <h1>Sets</h1>
      <p>${L('obIntro')}</p>
      <button class="primary" data-act="ob-sample">${L('obSample')}</button>
      <button class="link" data-act="ob-empty">${L('obEmpty')}</button>
      <button class="link" data-act="import">${L('obFile')}</button>
    </div>`;
}

function renderToday() {
  const split = currentSplit();
  const today = `<p class="date">${fmtDay(new Date().toISOString())}</p>`;

  if (!S.workouts.length) {
    app.innerHTML = `${today}<h1>${L('noWorkouts')}</h1>
      <button class="primary" data-act="go-plan">${L('makeWorkout')}</button>`;
    return;
  }

  if (nav.pick) {
    app.innerHTML = `<div class="topbar"><button class="pill" data-act="pick-cancel">${L('back')}</button></div>
      <h1>${L('pick')}</h1>
      <div class="list">${S.workouts.map((w) => `<button class="chev" data-act="start" data-id="${w.id}"><span class="grow">${esc(w.name)}</span></button>`).join('')}</div>`;
    return;
  }

  const id = split?.days.length ? split.days[Math.min(S.pos, split.days.length - 1)] : S.workouts[0].id;
  const w = id && workoutById(id);
  if (w) {
    app.innerHTML = `${today}<h1>${esc(w.name)}</h1>
      <p class="lines">${w.exercises.map((e) => esc(e.name)).join('<br>') || L('noExercises')}</p>
      <button class="primary" data-act="start" data-id="${w.id}">${L('start')}</button>
      <p class="center"><button class="link quiet" data-act="pick">${L('different')}</button></p>`;
  } else {
    const after = split.days.slice(S.pos + 1).find((d) => d) ?? split.days.find((d) => d);
    app.innerHTML = `${today}<h1>${L('restDay')}</h1>
      <p class="lines">${after ? L('next', esc(dayName(after))) : ''}</p>
      <button class="primary" data-act="skip-rest">${L('skipRest')}</button>
      <p class="center"><button class="link quiet" data-act="pick">${L('trainAnyway')}</button></p>`;
  }
}

function cardioRow(c, which) {
  if (!c) return '';
  return `<div class="cardio">
    <div class="grow"><p>${L('walk', kg(c.min))}</p><p class="meta">${L('speedIncline', kg(c.speed), kg(c.incline))}</p></div>
    <button class="go" data-act="cardio-timer" data-k="${which}">${L('timer')}</button>
    <button class="check ${c.done ? 'on' : ''}" data-act="cardio-done" data-k="${which}" aria-label="${L('done')}"></button>
  </div>`;
}

function renderSession() {
  const s = activeSession();
  const firstTime = !S.sessions.some((x) => x.finished);
  let html = `<h1>${esc(s.name)}</h1>`;
  if (firstTime) html += `<p class="meta">${L('firstHint')}</p>`;
  html += cardioRow(s.cardio.pre, 'pre');

  s.ex.forEach((e, i) => {
    const last = e.last ? L('lastTime', e.last.map((x) => `${kg(x.w)} × ${x.r}`).join(', ')) : L('firstTime');
    html += `<section class="ex">
      <h2>${esc(e.name)}</h2>
      <p class="meta">${L('repRange', e.repMin, e.repMax)} · ${last}</p>
      <div class="sets">`;
    if (e.warmup) {
      WARMUP.forEach((wu, k) => {
        const w = warmWeight(e, k);
        html += `<div class="row warm ${e.warm[k] ? 'done' : ''}">
          <span class="n"></span>
          <span class="val">${L('warmup')} <span data-wv="${i}-${k}">${w != null ? kg(w) : '–'} kg × ${wu.reps}</span></span>
          <button class="check" data-act="warm" data-i="${i}" data-k="${k}" aria-label="${L('warmup')}"></button>
        </div>`;
      });
    }
    e.sets.forEach((x, k) => {
      html += `<div class="row ${x.done ? 'done' : ''}">
        <span class="n">${k + 1}</span>
        <div class="step"><button data-act="w-" data-i="${i}" data-k="${k}" aria-label="−2,5 kg">−</button><label><input data-f="w" data-i="${i}" data-k="${k}" inputmode="decimal" value="${kg(x.w)}" placeholder="0"><span class="unit">kg</span></label><button data-act="w+" data-i="${i}" data-k="${k}" aria-label="+2,5 kg">+</button></div>
        <label class="box"><input data-f="r" data-i="${i}" data-k="${k}" inputmode="numeric" value="${x.r ?? ''}" placeholder="${e.last?.[k]?.r ?? ''}"><span class="unit">${L('reps')}</span></label>
        <button class="check" data-act="set" data-i="${i}" data-k="${k}" aria-label="${L('done')}"></button>
      </div>`;
    });
    html += `</div></section>`;
  });

  html += cardioRow(s.cardio.post, 'post');
  html += `<button class="primary finish" data-act="finish">${L('finish')}</button>
    <p class="center"><button class="link quiet" data-act="discard">${L('cancelWorkout')}</button></p>`;
  app.innerHTML = html;
}

function renderHistoryItem() {
  const s = S.sessions.find((x) => x.id === nav.id);
  if (!s) { go('progress'); return; }
  let html = `<div class="topbar"><button class="pill" data-act="back-progress">${L('back')}</button></div>
    <p class="date">${fmtDay(s.date)}</p><h1>${esc(s.name)}</h1>`;
  s.ex.forEach((e) => {
    const done = e.sets.filter((x) => x.done);
    if (done.length) html += `<h2 class="hist">${esc(e.name)}</h2><p class="lines">${done.map((x) => `${kg(x.w)} kg × ${x.r}`).join('<br>')}</p>`;
  });
  html += `<p class="center"><button class="link quiet" data-act="delete-history" data-id="${s.id}">${L('deleteSession')}</button></p>`;
  app.innerHTML = html;
}

function renderPlan() {
  const split = currentSplit();
  app.innerHTML = `<h1>${L('tabPlan')}</h1>
    <p class="label">${L('whichPlan')}</p>
    <div class="list">
      ${S.splits.map((s) => `<button data-act="use-split" data-id="${s.id}"><span class="grow">${esc(s.name)}</span>${s.id === split?.id ? '<span class="tick"></span>' : ''}</button>`).join('')}
      <button data-act="new-split"><span class="link">${L('addPlan')}</span></button>
    </div>
    ${split ? `<div class="label-row"><p class="label">${L('yourDays')}</p><button class="link" data-act="edit-split" data-id="${split.id}">${L('changeDays')}</button></div>
    <div class="list days">
      ${split.days.map((d, i) => d && workoutById(d)
        ? `<button class="chev" data-act="edit-workout" data-id="${d}"><span class="n">${i + 1}</span><span class="grow">${esc(dayName(d))}</span></button>`
        : `<div><span class="n">${i + 1}</span><span class="grow meta">${L('rest')}</span></div>`).join('') || `<div><span class="meta">${L('noDays')}</span></div>`}
    </div>` : ''}
    <p class="label">${L('more')}</p>
    <div class="list">
      <button class="chev" data-act="all-workouts"><span class="grow">${L('allWorkouts')}</span></button>
      <button class="chev" data-act="treadmill"><span class="grow">${L('treadmill')}</span></button>
    </div>`;
}

function renderAllWorkouts() {
  app.innerHTML = `<div class="topbar"><button class="pill" data-act="back-plan">${L('back')}</button></div>
    <h1>${L('allWorkouts')}</h1>
    <div class="list">
      ${S.workouts.map((w) => `<button class="chev" data-act="edit-workout" data-id="${w.id}"><span class="grow">${esc(w.name)}</span><span class="sub">${w.exercises.length}</span></button>`).join('')}
      <button data-act="new-workout"><span class="link">${L('addWorkout')}</span></button>
    </div>`;
}

function renderTreadmill() {
  app.innerHTML = `<div class="topbar"><button class="pill" data-act="back-plan">${L('back')}</button></div>
    <h1>${L('treadmill')}</h1>
    ${['pre', 'post'].map((k) => {
      const c = S.cardio[k];
      const label = L(k === 'pre' ? 'before' : 'after');
      return `<div class="list" style="margin-top:20px">
        <div><span class="grow">${label}</span><button class="toggle ${c.on ? 'on' : ''}" data-act="cardio-on" data-k="${k}" aria-label="${label}"></button></div>
        ${c.on ? ['min', 'speed', 'incline'].map((p) => `<div><span class="grow">${L(p === 'min' ? 'minutes' : p)}</span>
          <input class="mini" data-f="cardio" data-k="${k}" data-p="${p}" inputmode="decimal" value="${kg(c[p])}" aria-label="${L(p === 'min' ? 'minutes' : p)}"></div>`).join('') : ''}
      </div>`;
    }).join('')}`;
}

function renderSplitEdit() {
  const s = splitById(nav.id);
  if (!s) { go('plan'); return; }
  const options = (sel) => `<option value="" ${sel ? '' : 'selected'}>${L('rest')}</option>` +
    S.workouts.map((w) => `<option value="${w.id}" ${w.id === sel ? 'selected' : ''}>${esc(w.name)}</option>`).join('');
  app.innerHTML = `<div class="topbar"><button class="pill" data-act="back-plan">${L('back')}</button>
</div>
    <input class="big-input" data-f="split-name" value="${esc(s.name)}" placeholder="${L('name')}">
    <p class="meta">${L('orderHint')}</p>
    <div class="list days">
      ${s.days.map((d, i) => `<div><span class="n">${i + 1}</span>
        <select class="day" data-f="split-day" data-i="${i}" aria-label="${L('day', i + 1)}">${options(d)}</select>
        <button class="x" data-act="split-del-day" data-i="${i}" aria-label="${L('delete')} ${i + 1}">×</button></div>`).join('')}
      <button data-act="split-add-day"><span class="link">${L('addDay')}</span></button>
    </div>
    <p class="center"><button class="link quiet" data-act="delete-split">${L('delete')}</button></p>`;
}

function renderWorkoutEdit() {
  const w = workoutById(nav.id);
  if (!w) { go('plan'); return; }
  app.innerHTML = `<div class="topbar"><button class="pill" data-act="back-plan">${L('back')}</button></div>
    <input class="big-input" data-f="workout-name" value="${esc(w.name)}" placeholder="${L('workoutName')}">
    <div class="list">
      ${w.exercises.map((e, i) => `<button class="chev" data-act="edit-ex" data-i="${i}">
        <span class="grow">${esc(e.name) || `<span class="meta">${L('noName')}</span>`}<div class="sub">${L('exSub', setsWord(e.sets), e.repMin, e.repMax, clock(e.rest))}</div></span></button>`).join('')}
      <button data-act="ex-add"><span class="link">${L('addExercise')}</span></button>
    </div>
    <p class="center"><button class="link quiet" data-act="delete-workout">${L('deleteWorkout')}</button></p>`;
}

function renderExerciseEdit() {
  const w = workoutById(nav.id);
  const e = w?.exercises[nav.ex];
  if (!e) { go('plan', 'workout', nav.id); return; }
  const i = nav.ex;
  app.innerHTML = `<div class="topbar"><button class="pill" data-act="back-workout">${esc(w.name)}</button></div>
    <input class="big-input" data-f="ex-name" data-i="${i}" value="${esc(e.name)}" placeholder="${L('exName')}" list="exercise-names" autocapitalize="sentences">
    <div class="list">
      <div><span class="grow">${L('sets')}</span>
        <div class="step"><button data-act="ex-sets-" data-i="${i}" aria-label="−1">−</button><input data-f="ex-sets" data-i="${i}" inputmode="numeric" value="${e.sets}"><button data-act="ex-sets+" data-i="${i}" aria-label="+1">+</button></div></div>
      <div><span class="grow">${L('repsLabel')}</span>
        <input class="mini" data-f="ex-repMin" data-i="${i}" inputmode="numeric" value="${e.repMin}" aria-label="${L('repsLabel')}"><span class="meta">${L('to')}</span>
        <input class="mini" data-f="ex-repMax" data-i="${i}" inputmode="numeric" value="${e.repMax}" aria-label="${L('repsLabel')}"></div>
      <div><span class="grow">${L('rest')}</span>
        <div class="step"><button data-act="ex-rest-" data-i="${i}" aria-label="−30 s">−</button><input data-f="ex-rest" data-i="${i}" inputmode="decimal" value="${clock(e.rest)}"><button data-act="ex-rest+" data-i="${i}" aria-label="+30 s">+</button></div></div>
      <div><span class="grow">${L('warmFirst')}<div class="sub">${L('warmHint')}</div></span>
        <button class="toggle ${e.warmup ? 'on' : ''}" data-act="ex-warm" data-i="${i}" aria-label="${L('warmFirst')}"></button></div>
    </div>
    <p class="center">
      ${i > 0 ? `<button class="link quiet" data-act="ex-up" data-i="${i}">${L('moveUp')}</button>` : ''}
      <button class="link quiet" data-act="ex-del" data-i="${i}">${L('delete')}</button>
    </p>`;
}

// ---------- progress ----------

function weekStart(iso) {
  const d = new Date(iso);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function weeklySeries(name) {
  const key = name.toLowerCase();
  const weeks = new Map();
  for (const s of S.sessions) {
    if (!s.finished) continue;
    for (const e of s.ex) {
      if (e.name.trim().toLowerCase() !== key) continue;
      const done = e.sets.filter((x) => x.done && x.w != null && x.r);
      if (!done.length) continue;
      const wk = weekStart(s.date);
      const cur = weeks.get(wk) ?? { week: wk, top: null };
      for (const x of done) {
        if (!cur.top || x.w > cur.top.w || (x.w === cur.top.w && x.r > cur.top.r)) cur.top = { w: x.w, r: x.r };
      }
      weeks.set(wk, cur);
    }
  }
  return [...weeks.values()].sort((a, b) => a.week - b.week)
    .map((p) => ({ ...p, value: p.top.w }));
}

function renderProgress() {
  const finished = S.sessions.filter((s) => s.finished);
  const names = [...new Set(finished.flatMap((s) => s.ex.filter((e) => e.sets.some((x) => x.done)).map((e) => e.name.trim())))].sort((a, b) => a.localeCompare(b, locale()));
  if (!names.length) {
    app.innerHTML = `<h1>${L('progress')}</h1><p class="lines">${L('progressEmpty')}</p>`;
    return;
  }
  const recent = finished.at(-1)?.ex.find((e) => e.sets.some((x) => x.done))?.name.trim();
  const name = names.includes(nav.exercise) ? nav.exercise : names.includes(recent) ? recent : names[0];
  const pts = weeklySeries(name);
  const latest = pts[pts.length - 1];
  const diff = latest.value - pts[0].value;
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';

  app.innerHTML = `<h1>${L('progress')}</h1>
    <select class="picker" data-f="progress-ex" aria-label="${L('exercise')}">${names.map((n) => `<option ${n === name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    <p class="headline">${kg(latest.top.w)} kg × ${latest.top.r}</p>
    <p class="meta">${pts.length > 1 ? L('bestWeek', sign + kg(Math.abs(diff)), shortDate(pts[0].week)) : L('bestOne')}</p>
    <div class="chart" id="chart"></div>
    <p class="label">${L('past')}</p>
    <div class="list">
      ${finished.slice(-20).reverse().map((s) => `<button class="chev" data-act="open-history" data-id="${s.id}"><span class="grow">${esc(s.name)}</span><span class="sub">${shortDate(s.date)}</span></button>`).join('')}
    </div>`;
  drawChart(document.getElementById('chart'), pts);
}

const shortDate = (t) => new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });

function drawChart(box, pts) {
  const W = box.clientWidth || 340;
  const H = 190;
  const pad = { l: 40, r: 12, t: 30, b: 24 };
  const xs = pts.map((p) => p.week);
  const ys = pts.map((p) => p.value);
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 7 * 864e5; x1 += 7 * 864e5; }
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const span = (y1 - y0) || Math.max(5, y1 * 0.1);
  const step = KG_STEP;
  y0 = Math.max(0, Math.floor((y0 - span * 0.25) / step) * step);
  y1 = Math.ceil((y1 + span * 0.25) / step) * step;
  const X = (v) => pad.l + (v - x0) / (x1 - x0) * (W - pad.l - pad.r);
  const Y = (v) => H - pad.b - (v - y0) / (y1 - y0) * (H - pad.t - pad.b);
  const ticks = [...new Set([y0, Math.round((y0 + y1) / 2 / step) * step, y1])];
  const short = shortDate;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.week).toFixed(1)},${Y(p.value).toFixed(1)}`).join('');
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${L('progress')}">
      ${ticks.map((t) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="axis" x="${pad.l - 8}" y="${Y(t) + 4}" text-anchor="end">${kg(t)}</text>`).join('')}
      <text class="axis" x="${X(pts[0].week)}" y="${H - 6}" text-anchor="start">${short(pts[0].week)}</text>
      ${pts.length > 1 ? `<text class="axis" x="${X(pts[pts.length - 1].week)}" y="${H - 6}" text-anchor="end">${short(pts[pts.length - 1].week)}</text>` : ''}
      <line id="cross" x1="0" x2="0" y1="${pad.t - 6}" y2="${H - pad.b}" stroke="#8e8e93" stroke-width="1" visibility="hidden"/>
      <path d="${line}" fill="none" stroke="#ffd60a" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map((p) => `<circle cx="${X(p.week)}" cy="${Y(p.value)}" r="4.5" fill="#ffd60a" stroke="#000" stroke-width="2"/>`).join('')}
      <rect x="0" y="0" width="${W}" height="${H}" fill="transparent" id="hit"/>
    </svg><div class="tip" hidden></div>`;
  const svg = box.querySelector('svg');
  const tip = box.querySelector('.tip');
  const cross = box.querySelector('#cross');
  const show = (ev) => {
    const r = svg.getBoundingClientRect();
    const mx = (ev.clientX - r.left) * (W / r.width);
    let best = pts[0];
    for (const p of pts) if (Math.abs(X(p.week) - mx) < Math.abs(X(best.week) - mx)) best = p;
    const cx = X(best.week);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.innerHTML = `${L('weekOf', short(best.week))}<br><b>${kg(best.top.w)} kg × ${best.top.r}</b>`;
    const px = cx * (r.width / W);
    tip.style.left = Math.min(Math.max(px, 60), r.width - 60) + 'px';
    tip.style.top = '-8px';
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', hide);
}

// ---------- settings & data ----------

function renderSettings() {
  const row = (k) => `<div><span class="grow">${L(k)}</span><button class="toggle ${S.settings[k] ? 'on' : ''}" data-act="setting" data-k="${k}" aria-label="${L(k)}"></button></div>`;
  app.innerHTML = `<h1>${L('tabSettings')}</h1>
    <div class="list" style="margin-top:20px">
      <div><span class="grow">${L('language')}</span>
        <div class="seg">
          <button class="${lang === 'pl' ? 'on' : ''}" data-act="lang-set" data-k="pl">Polski</button>
          <button class="${lang === 'en' ? 'on' : ''}" data-act="lang-set" data-k="en">English</button>
        </div></div>
    </div>
    <p class="label">${L('restTimer')}</p>
    <div class="list">${row('autoStart')}${row('sound')}${row('notify')}${row('awake')}</div>
    <p class="note">${L('timerNote')}</p>
    <p class="label">${L('data')}</p>
    <div class="list">
      <button class="chev" data-act="backup"><span class="grow">${L('backup')}</span></button>
      <button class="chev" data-act="share-plan"><span class="grow">${L('share')}</span></button>
      <button class="chev" data-act="import"><span class="grow">${L('open')}</span></button>
    </div>
    <p class="note">${L(memoryOnly ? 'cantSave' : 'onlyHere')}</p>
    <p class="center"><button class="link quiet" data-act="erase">${L('deleteAll')}</button></p>`;
}

function download(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file] }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

function backup() {
  const copy = { ...S, kind: 'backup', timer: null };
  download(`sets-backup-${stamp()}.json`, JSON.stringify(copy, null, 1), 'application/json');
}

function sharePlan() {
  const plan = { kind: 'plan', v: 1, workouts: S.workouts, splits: S.splits, activeSplit: S.activeSplit, cardio: S.cardio };
  download(`sets-plan-${stamp()}.json`, JSON.stringify(plan, null, 1), 'application/json');
}

function importFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { tell(L('notSets')); return; }
    if (!Array.isArray(data.workouts) || !Array.isArray(data.splits)) { tell(L('notSets')); return; }
    if (data.kind === 'plan') {
      if (S && !await ask(L('usePlanQ'), L('usePlan'))) return;
      S = S ? Object.assign(S, { workouts: data.workouts, splits: data.splits, activeSplit: data.activeSplit, cardio: data.cardio ?? S.cardio, pos: 0 }) : fresh({ workouts: data.workouts, splits: data.splits, activeSplit: data.activeSplit, cardio: data.cardio });
    } else {
      if (S && !await ask(L('openQ'), L('openBtn'), { danger: true })) return;
      const restored = fresh(data);
      delete restored.kind;
      restored.timer = null;
      S = restored;
    }
    save();
    go('today');
  };
  input.click();
}

// ---------- events ----------

function sessionSet(el) {
  const e = activeSession().ex[+el.dataset.i];
  return { e, x: e.sets[+el.dataset.k], k: +el.dataset.k };
}

function flag(el) {
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
}

const actions = {
  'ob-sample'() { S = fresh(samplePlan()); save(); render(); },
  'ob-empty'() { S = fresh({}); save(); go('plan'); },
  import: importFile,
  'go-plan'() { go('plan'); },
  start(el) {
    if (S.active) { go('today'); return; }
    startWorkout(el.dataset.id);
  },
  'skip-rest'() { const s = currentSplit(); S.pos = (S.pos + 1) % s.days.length; save(); render(); },
  pick() { nav.pick = true; render(); },
  'pick-cancel'() { nav.pick = false; render(); },
  'open-history'(el) { go('progress', 'history', el.dataset.id); },
  'back-progress'() { go('progress'); },
  async 'delete-history'(el) {
    if (!await ask(L('deleteSessionQ'), L('delete'), { danger: true })) return;
    S.sessions = S.sessions.filter((s) => s.id !== el.dataset.id);
    save(); go('progress');
  },
  finish: finishWorkout,
  discard: discardWorkout,

  'w-'(el) { const { x } = sessionSet(el); x.w = Math.max(0, (x.w ?? 0) - KG_STEP); save(); render(); },
  'w+'(el) { const { x } = sessionSet(el); x.w = (x.w ?? 0) + KG_STEP; save(); render(); },
  set(el) {
    const { e, x, k } = sessionSet(el);
    if (!x.done && (x.w == null || x.r == null)) {
      const row = el.closest('.row');
      flag(row.querySelector(x.w == null ? '[data-f=w]' : '[data-f=r]').closest('.step, .box'));
      return;
    }
    x.done = !x.done;
    if (x.done) {
      const s = activeSession();
      const i = +el.dataset.i;
      const lastOfWorkout = i === s.ex.length - 1 && k === e.sets.length - 1;
      if (!lastOfWorkout) {
        const nextUp = k < e.sets.length - 1 ? L('nextSet', k + 2) : L('nextEx', s.ex[i + 1].name);
        setTimer(L('restLabel'), nextUp, e.rest, S.settings.autoStart);
      }
    }
    save(); render();
  },
  warm(el) {
    const s = activeSession();
    const e = s.ex[+el.dataset.i];
    const k = +el.dataset.k;
    e.warm[k] = !e.warm[k];
    if (e.warm[k]) {
      const nextUp = k < WARMUP.length - 1 ? L('nextWarm') : L('nextSet', 1);
      setTimer(L('restLabel'), nextUp, WARMUP_REST, S.settings.autoStart);
    }
    save(); render();
  },
  'cardio-timer'(el) {
    const c = activeSession().cardio[el.dataset.k];
    setTimer(L('walkShort'), L('speedIncline', kg(c.speed), kg(c.incline)), c.min * 60, true);
  },
  'cardio-done'(el) { const c = activeSession().cardio[el.dataset.k]; c.done = !c.done; save(); render(); },

  'timer-start': startTimer,
  'timer-pause': pauseTimer,
  'timer-minus'() { nudgeTimer(-TIME_STEP); },
  'timer-plus'() { nudgeTimer(TIME_STEP); },
  'timer-close': stopTimer,
  'timer-hide'() { S.timer.big = false; save(); drawTimer(); },
  'timer-open'() { S.timer.big = true; save(); drawTimer(); },
  lang() { setLang(lang === 'pl' ? 'en' : 'pl'); },
  'lang-set'(el) { setLang(el.dataset.k); },

  'edit-split'(el) { go('plan', 'split', el.dataset.id); },
  'edit-workout'(el) { go('plan', 'workout', el.dataset.id); },
  'back-plan'() { go('plan'); },
  'new-split'() {
    const s = { id: uid(), name: L('newPlan'), days: [] };
    S.splits.push(s);
    S.activeSplit = s.id;
    S.pos = 0;
    save(); go('plan', 'split', s.id);
  },
  'new-workout'() {
    const w = { id: uid(), name: L('newWorkout'), exercises: [] };
    S.workouts.push(w);
    save(); go('plan', 'workout', w.id);
  },
  'use-split'(el) { if (S.activeSplit !== el.dataset.id) { S.activeSplit = el.dataset.id; S.pos = 0; save(); } render(); },
  'all-workouts'() { go('plan', 'workouts'); },
  treadmill() { go('plan', 'treadmill'); },
  'split-add-day'() { splitById(nav.id).days.push(S.workouts[0]?.id ?? null); save(); render(); },
  'split-del-day'(el) {
    const s = splitById(nav.id);
    s.days.splice(+el.dataset.i, 1);
    if (S.pos >= s.days.length) S.pos = 0;
    save(); render();
  },
  async 'delete-split'() {
    if (!await ask(L('deletePlanQ'), L('delete'), { danger: true })) return;
    S.splits = S.splits.filter((s) => s.id !== nav.id);
    if (S.activeSplit === nav.id) { S.activeSplit = S.splits[0]?.id ?? null; S.pos = 0; }
    save(); go('plan');
  },
  async 'delete-workout'() {
    if (!await ask(L('deleteWorkoutQ'), L('delete'), { danger: true })) return;
    S.workouts = S.workouts.filter((w) => w.id !== nav.id);
    S.splits.forEach((s) => { s.days = s.days.map((d) => d === nav.id ? null : d); });
    save(); go('plan');
  },
  'edit-ex'(el) { go('plan', 'exercise', nav.id, { ex: +el.dataset.i }); },
  'back-workout'() { go('plan', 'workout', nav.id); },
  'ex-add'() {
    const list = workoutById(nav.id).exercises;
    list.push({ id: uid(), name: '', sets: 2, repMin: 4, repMax: 8, rest: 120, warmup: true });
    save();
    go('plan', 'exercise', nav.id, { ex: list.length - 1 });
    app.querySelector('.big-input')?.focus();
  },
  'ex-del'(el) { workoutById(nav.id).exercises.splice(+el.dataset.i, 1); save(); go('plan', 'workout', nav.id); },
  'ex-up'(el) {
    const list = workoutById(nav.id).exercises;
    const i = +el.dataset.i;
    [list[i - 1], list[i]] = [list[i], list[i - 1]];
    nav.ex = i - 1;
    save(); render();
  },
  'ex-warm'(el) { const e = workoutById(nav.id).exercises[+el.dataset.i]; e.warmup = !e.warmup; save(); render(); },
  'ex-sets-'(el) { const e = workoutById(nav.id).exercises[+el.dataset.i]; e.sets = Math.max(1, e.sets - 1); save(); render(); },
  'ex-sets+'(el) { const e = workoutById(nav.id).exercises[+el.dataset.i]; e.sets = Math.min(10, e.sets + 1); save(); render(); },
  'ex-rest-'(el) { const e = workoutById(nav.id).exercises[+el.dataset.i]; e.rest = Math.max(0, e.rest - TIME_STEP); save(); render(); },
  'ex-rest+'(el) { const e = workoutById(nav.id).exercises[+el.dataset.i]; e.rest += TIME_STEP; save(); render(); },
  'cardio-on'(el) { const c = S.cardio[el.dataset.k]; c.on = !c.on; save(); render(); },

  setting(el) {
    const k = el.dataset.k;
    S.settings[k] = !S.settings[k];
    if (k === 'notify' && S.settings.notify && 'Notification' in window && Notification.permission !== 'granted') {
      Notification.requestPermission().then((p) => {
        if (p !== 'granted') { S.settings.notify = false; save(); render(); tell(L('notifOff')); }
      });
    }
    if (k === 'sound' && S.settings.sound) unlockAudio();
    save(); render();
  },
  backup, 'share-plan': sharePlan,
  async erase() {
    if (!await ask(L('eraseQ'), L('delete'), { danger: true })) return;
    if (!await ask(L('eraseQ2'), L('delete'), { danger: true })) return;
    localStorage.removeItem(KEY);
    S = null;
    nav = { tab: 'today' };
    drawTimer();
    render();
  },
};


document.addEventListener('click', (ev) => {
  const tab = ev.target.closest('[data-tab]');
  if (tab) { go(tab.dataset.tab); return; }
  const el = ev.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  actions[el.dataset.act]?.(el);
});

document.addEventListener('change', (ev) => {
  const el = ev.target;
  const f = el.dataset.f;
  if (!f && el.dataset.act !== 'timer-edit') return;
  const i = +el.dataset.i;

  if (el.dataset.act === 'timer-edit') {
    const sec = parseDuration(el.value);
    if (sec != null && S.timer) {
      S.timer.total = sec;
      S.timer.left = sec;
      S.timer.rang = false;
      if (S.timer.endAt) S.timer.endAt = Date.now() + sec * 1000;
      save();
    }
    drawTimer();
    return;
  }

  if (f === 'w' || f === 'r') {
    const { x } = sessionSet(el);
    const v = num(el.value);
    x[f] = v == null ? null : f === 'r' ? Math.round(v) : v;
    el.value = f === 'w' ? kg(x[f]) : (x[f] ?? '');
    save();
    // re-rendering here would steal focus from the field the user tapped next
    if (f === 'w' && +el.dataset.k === 0) {
      const e = activeSession().ex[i];
      WARMUP.forEach((wu, k) => {
        const span = app.querySelector(`[data-wv="${i}-${k}"]`);
        const w = warmWeight(e, k);
        if (span) span.textContent = `${w != null ? kg(w) : '–'} kg × ${wu.reps}`;
      });
    }
    return;
  }
  if (f === 'progress-ex') { nav.exercise = el.value; render(); return; }
  if (f === 'cardio') {
    const v = num(el.value);
    if (v != null) S.cardio[el.dataset.k][el.dataset.p] = v;
    el.value = kg(S.cardio[el.dataset.k][el.dataset.p]);
    save();
    return;
  }

  if (f === 'split-name') splitById(nav.id).name = el.value.trim() || L('newPlan');
  if (f === 'split-day') splitById(nav.id).days[i] = el.value || null;
  if (f === 'workout-name') workoutById(nav.id).name = el.value.trim() || L('workout');
  if (f.startsWith('ex-')) {
    const e = workoutById(nav.id).exercises[i];
    const v = num(el.value);
    if (f === 'ex-name') e.name = el.value.trim();
    if (f === 'ex-sets' && v) e.sets = Math.min(10, Math.max(1, Math.round(v)));
    if (f === 'ex-repMin' && v != null) e.repMin = Math.round(v);
    if (f === 'ex-repMax' && v != null) e.repMax = Math.round(v);
    if (f === 'ex-rest') { const sec = parseDuration(el.value); if (sec != null) e.rest = sec; el.value = clock(e.rest); }
  }
  save();
  refreshNameList();
});

// Select the whole number on focus so typing replaces it.
document.addEventListener('focusin', (ev) => {
  if (ev.target.matches('input[inputmode]')) setTimeout(() => ev.target.select(), 0);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  tick();
  keepAwake();
});

// ---------- boot ----------

S = load();
if (S) {
  S = fresh(S);
  if (S.active && !activeSession()) S.active = null;
}
render();
if (S?.active) keepAwake();
setInterval(tick, 250);
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
