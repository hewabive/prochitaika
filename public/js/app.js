import { WORDS, MAX_LENGTH, pickWords } from './words.js';
import { fusions, hasVowel, forSpeech } from './split.js';
import { isMatch, normalize } from './match.js';
import { canRecognize, listen } from './speech.js';
import { canSpeak, speak, stopSpeaking } from './tts.js';
import { confetti, jingle, stopConfetti, unlockAudio } from './effects.js';

// Звуки, которые дети часто ещё не выговаривают. Слова с ними можно отключить в настройках.
const HARD_LETTERS = ['р', 'л', 'ш', 'ж', 'ч', 'щ', 'с', 'з', 'ц'];
// Длинный раунд показываем десятками: точки — слова текущего десятка, полоска — все десятки.
const TEN = 10;
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TIPS = {
  tiles: 'Нажми на слог — я его прочитаю',
  arcs: 'Нажми на слог, чтобы его услышать',
  plain: 'Прочитай слово целиком',
};
const REST_TIP = 'Твоя очередь читать!';
const NO_HINTS_TIP = 'Подсказок больше нет. Читай!';
const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.47 4.47 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z"/></svg>';

const PRAISE = ['Молодец!', 'Отлично!', 'Здорово!', 'Умница!', 'Супер!', 'Так держать!'];

const ERRORS = {
  'not-allowed': 'Нет доступа к микрофону. Разрешите микрофон для этого сайта в настройках браузера.',
  'service-not-allowed': 'Нет доступа к микрофону. Разрешите микрофон для этого сайта в настройках браузера.',
  'audio-capture': 'Микрофон не найден или занят другим приложением.',
  network: 'Для распознавания речи нужен интернет.',
  'language-not-supported': 'Браузер не умеет распознавать русскую речь.',
  'start-failed': 'Не получилось включить микрофон. Попробуйте ещё раз.',
};

// Хранилище прогресса. В приватном режиме localStorage может быть недоступен, тогда просто не запоминаем.
const store = {
  get(key, fallback) {
    try {
      const value = localStorage.getItem('prochitaika:' + key);
      return value === null ? fallback : JSON.parse(value);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('prochitaika:' + key, JSON.stringify(value));
    } catch { /* не страшно */ }
  },
};

// Уровней нет: взрослый сам подбирает под ребёнка вид слова, паузу и набор слов.
const settings = {
  // Как показывать слово:
  //   tiles — каждый слог на отдельной плашке, нажатие озвучивает слог;
  //   arcs  — слово целиком, слоги разного цвета с дужками, нажатие озвучивает слог;
  //   plain — просто слово; кнопка «Подсказка» включает дужки.
  display: 'arcs',
  split: 'fusions',              // 'fusions' (ко-ш-ка) или 'syllables' (кош-ка)
  upper: store.get('upper', true),
  pause: 3,                      // сколько секунд после озвучки слога нельзя озвучить следующий
  hintLimit: null,               // сколько раз можно озвучить слоги одного слова, null — без ограничений
  roundSize: 10,                 // сколько слов за один раз (если подходящих меньше, то все)
  lengths: [1, 2, 3],            // сколько слогов в слове, MAX_LENGTH — «столько и больше»
  kinds: ['open', 'closed'],     // строение слова, см. wordKind в split.js
  skip: [],                      // буквы, слова с которыми пропускаем
  ...store.get('settings', {}),
};

const saveSettings = () => store.set('settings', settings);

const KNOWN = new Set(WORDS.map((word) => normalize(word.text))); // см. isMatch

let deck = []; // перемешанная колода, чтобы слова не повторялись, пока не пройдены все

// Прочитанные слова за всё время. Раньше звёздочки считались по уровням
// (ключ stars: { 1: 12, 2: 30 }), складываем их, чтобы они не пропали.
const getStars = () => store.get('starCount', null)
  ?? Object.values(store.get('stars', {})).reduce((sum, n) => sum + n, 0);

const state = {
  round: [],       // слова текущего раунда
  results: [],     // 'win' | 'skip' по каждому слову
  index: 0,
  fails: 0,
  hint: false,     // включены ли дужки в режиме «Просто слово»
  hintsUsed: 0,    // сколько раз озвучены слоги текущего слова
  listening: null, // активная сессия распознавания
};
let speechRun = 0; // номер текущей озвучки, чтобы новая прерывала старую

const currentWord = () => state.round[state.index];
const partsOf = (word) => (settings.split === 'fusions' ? fusions(word.text) : word.syllables);

// ---------- Экраны ----------
// Ребёнок иногда случайно нажимает системную кнопку «Назад». Поэтому, пока открыт не главный
// экран, в истории браузера лежит лишняя запись (INNER). «Назад» снимает её, а не закрывает
// приложение (см. обработчик popstate). В меню записи нет, и «Назад» работает как обычно.

const INNER = 'prochitaika-inner';
const hasInnerEntry = () => history.state === INNER;

function show(screen) {
  for (const id of ['menu', 'settings', 'game', 'done']) $(id).hidden = id !== screen;
  window.scrollTo(0, 0);
  if (screen !== 'menu' && !hasInnerEntry()) history.pushState(INNER, '');
}

function goMenu() {
  dropRound();
  state.listening?.stop(true);
  endRest();
  stopSpeaking();
  stopConfetti();
  renderMenu();
  show('menu');
  if (hasInnerEntry()) history.back(); // в меню «Назад» снова должен закрывать приложение
}

// Системная «Назад»: из настроек ведёт в меню, а в игре и на итогах раунда ничего не делает,
// чтобы случайное нажатие не сбило раунд. Взрослый выходит в меню кнопкой ← на экране.
window.addEventListener('popstate', () => {
  if (!$('settings').hidden) goMenu();
  else if (!$('game').hidden || !$('done').hidden) history.pushState(INNER, '');
});

// На телефоне разворачиваемся на весь экран, так системные кнопки спрятаны и их труднее задеть.
// Установленное приложение и так открывается на весь экран (display в manifest.webmanifest).
// В обычной вкладке Chrome или пока телефон не обновил установленное приложение, просим
// полноэкранный режим при нажатии: без нажатия браузер его не включает. Если ребёнок из него
// вышел, следующее нажатие включит его снова.
function enterFullscreen() {
  if (!matchMedia('(pointer: coarse)').matches) return; // на компьютере не мешаем
  if (document.fullscreenElement || !document.fullscreenEnabled) return;
  if (matchMedia('(display-mode: fullscreen)').matches) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => { /* не страшно */ });
}

// ---------- Меню ----------

function renderMenu() {
  const words = pickWords(settings);
  const ready = words.length > 0;
  $('stars').textContent = getStars();
  $('play').disabled = !ready;
  // Пример показывает, как слова будут выглядеть с текущими настройками.
  $('preview').hidden = !ready;
  if (ready) fillWord($('preview'), words[0], settings.display);
  const lengths = [...settings.lengths].sort().map((n) => (n === MAX_LENGTH ? `${n}+` : n));
  const facts = [`Слогов: ${lengths.join(', ')}`, `Пауза: ${settings.pause ? `${settings.pause} с` : 'нет'}`];
  if (settings.hintLimit !== null) facts.push(`Подсказок: ${settings.hintLimit || 'нет'}`);
  facts.push(`Слов за раз: ${Math.min(settings.roundSize, words.length)} из ${words.length}`);
  $('summary').textContent = ready
    ? facts.join(' · ')
    : 'С такими настройками не осталось ни одного слова. Отметьте другую длину или другие слова.';
  $('filter-note').hidden = settings.skip.length === 0;
  $('filter-note').textContent = 'Пропускаем слова с буквами: ' + settings.skip.map((l) => l.toUpperCase()).join(', ');
}

function applyCase() {
  document.body.classList.toggle('upper', settings.upper);
}

function checkSupport() {
  const problems = [];
  if (!window.isSecureContext) {
    problems.push('Страница открыта не по HTTPS, поэтому браузер не даст доступ к микрофону. Откройте её по адресу https://… или на localhost.');
  } else if (!canRecognize) {
    problems.push('Этот браузер не умеет распознавать речь. Откройте Прочитайку в Google Chrome. Пока можно играть с кнопкой «Засчитать».');
  }
  if (!canSpeak) problems.push('Браузер не умеет произносить слоги вслух.');
  $('warning').textContent = problems.join(' ');
  $('warning').hidden = problems.length === 0;
}

// ---------- Настройки ----------

const optionRefreshers = [];

// Кнопка настройки: на экране отмечена, если выбрана; после нажатия всё сохраняется сразу.
function bindOption(button, isOn, change) {
  const refresh = () => button.setAttribute('aria-pressed', String(isOn()));
  button.addEventListener('click', () => {
    change();
    saveSettings();
    applyCase();
    renderSettings();
  });
  optionRefreshers.push(refresh);
}

const toggled = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

// Один вариант из нескольких.
function bindChoice(button, key, value) {
  bindOption(button, () => settings[key] === value, () => { settings[key] = value; });
}

// Можно отметить несколько. Все такие настройки отбирают слова, поэтому колода собирается заново.
function bindToggle(button, key, value) {
  bindOption(button, () => settings[key].includes(value), () => {
    settings[key] = toggled(settings[key], value);
    deck = [];
  });
}

// Число с кнопками «−» и «+», можно вписать и своё. Границы берутся из min и max поля.
// Если числа ещё нет (null), кнопки начинают с data-start. Кнопки с шагом 5 ведут к круглым
// числам: 12 → 15 или 10.
function bindNumber(box) {
  const key = box.dataset.number;
  const input = box.querySelector('input');
  const min = Number(input.min);
  const max = Number(input.max);
  const set = (value) => {
    settings[key] = Math.min(max, Math.max(min, Math.round(value)));
    saveSettings();
    renderSettings();
  };
  const refresh = () => {
    if (document.activeElement !== input) input.value = settings[key] ?? ''; // не мешаем печатать
    for (const button of box.querySelectorAll('[data-step]')) {
      button.disabled = settings[key] === (button.dataset.step > 0 ? max : min);
    }
  };
  for (const button of box.querySelectorAll('[data-step]')) {
    button.addEventListener('click', () => {
      input.blur();
      const step = Number(button.dataset.step);
      const size = Math.abs(step);
      const value = settings[key];
      if (value === null) set(Number(box.dataset.start));
      else set(step > 0 ? (Math.floor(value / size) + 1) * size : (Math.ceil(value / size) - 1) * size);
    });
  }
  // Сохраняем сразу при вводе, а не при уходе из поля: из настроек могут выйти кнопкой «Назад».
  input.addEventListener('input', () => { if (input.value !== '') set(Number(input.value)); });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', refresh);
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
  optionRefreshers.push(refresh);
}

function makeButton(className, text) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = text;
  return button;
}

function setupSettings() {
  for (const button of document.querySelectorAll('[data-display]')) bindChoice(button, 'display', button.dataset.display);
  for (const button of document.querySelectorAll('[data-split]')) bindChoice(button, 'split', button.dataset.split);
  for (const button of document.querySelectorAll('[data-case]')) bindChoice(button, 'upper', button.dataset.case === 'upper');
  for (const button of document.querySelectorAll('[data-kind]')) bindToggle(button, 'kinds', button.dataset.kind);

  for (const box of document.querySelectorAll('[data-number]')) bindNumber(box);
  bindChoice($('no-limit'), 'hintLimit', null);

  $('lengths').replaceChildren(...Array.from({ length: MAX_LENGTH }, (_, i) => {
    const button = makeButton('option option--num', i + 1 === MAX_LENGTH ? `${i + 1}+` : i + 1);
    bindToggle(button, 'lengths', i + 1);
    return button;
  }));
  $('skip-letters').replaceChildren(...HARD_LETTERS.map((letter) => {
    const button = makeButton('letter cased', letter);
    bindToggle(button, 'skip', letter);
    return button;
  }));

  for (const mode of ['tiles', 'arcs', 'plain']) {
    const example = WORDS.find((word) => word.text === 'лиса');
    fillWord($(`example-${mode}`), example, mode);
  }
  $('example-fusions').replaceChildren(...renderParts(fusions('кошка')));
  $('example-syllables').replaceChildren(...renderParts(['кош', 'ка']));
}

function renderSettings() {
  for (const refresh of optionRefreshers) refresh();
  const left = pickWords(settings).length;
  $('words-left').textContent = left ? `Слов в игре: ${left} из ${WORDS.length}` : 'Не осталось ни одного слова!';
  $('words-left').dataset.tone = left ? '' : 'warn';
  $('round-note').hidden = !left || left >= settings.roundSize;
  $('round-note').textContent = `Подходящих слов сейчас только ${left}, столько и будет за раз.`;
}

// ---------- Раунд ----------

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function drawWords() {
  const words = pickWords(settings);
  const count = Math.min(settings.roundSize, words.length);
  const picked = [];
  while (picked.length < count) {
    if (!deck.length) deck = shuffle([...words]);
    const word = deck.pop();
    if (!picked.includes(word)) picked.push(word);
  }
  return picked;
}

const isRoundOver = () => state.index >= state.round.length;

// Раунд бросили на середине: непрочитанные слова возвращаются в колоду и попадутся первыми.
function dropRound() {
  const unread = state.round.slice(state.index);
  deck = [...deck.filter((word) => !unread.includes(word)), ...unread.reverse()];
  state.round = [];
  state.index = 0;
}

// «←» в игре. Если хоть одно слово пройдено, сначала показываем итог: там видно звёздочки
// и можно вернуться к тому же слову, если нажали случайно.
function pauseRound() {
  if (state.index === 0) return goMenu();
  state.listening?.stop(true);
  speechRun++;
  stopSpeaking();
  showDone();
}

function startRound() {
  state.round = drawWords();
  state.results = [];
  state.index = 0;
  if (!state.round.length) return goMenu();
  renderTurn();
  show('game');
}

function renderTurn() {
  state.fails = 0;
  state.hint = false;
  state.hintsUsed = 0;
  endRest();
  renderProgress();
  renderWord();
  setStatus('');
  $('heard').textContent = '';
  $('helpers').hidden = true;
  $('listen-word').hidden = true;
}

function renderProgress() {
  const total = state.round.length;
  const start = Math.floor(state.index / TEN) * TEN;
  $('dots').replaceChildren(...state.round.slice(start, start + TEN).map((_, k) => {
    const i = start + k;
    const dot = document.createElement('span');
    const result = state.results[i];
    dot.className = 'dot' + (result === 'win' ? ' is-win' : result === 'skip' ? ' is-skip' : i === state.index ? ' is-current' : '');
    return dot;
  }));

  const long = total > TEN;
  $('tens').hidden = !long;
  $('count').textContent = long ? `${state.index + 1}/${total}` : '';
  if (!long) return;
  $('tens').replaceChildren(...Array.from({ length: Math.ceil(total / TEN) }, (_, n) => {
    const size = Math.min(TEN, total - n * TEN);
    const done = Math.min(size, Math.max(0, state.results.length - n * TEN));
    const part = document.createElement('span');
    part.className = 'ten';
    part.style.flexGrow = size;
    part.style.setProperty('--done', `${(done / size) * 100}%`);
    return part;
  }));
}

// Слоги и слияния (с гласной) — цветные, под дужкой, озвучиваются по нажатию.
// Отдельные согласные — с точкой и без звука: синтезатор не умеет произносить
// одиночный звук и вместо [ш] сказал бы «ша».
function renderParts(parts, onTap) {
  let colored = 0;
  return parts.map((part) => {
    const voiced = hasVowel(part);
    const element = document.createElement(onTap && voiced ? 'button' : 'span');
    element.className = 'syl ' + (voiced ? (colored++ % 2 ? 'syl--b' : 'syl--a') : 'syl--single');
    element.textContent = part;
    if (onTap && voiced) {
      element.type = 'button';
      element.addEventListener('click', () => onTap(part, element));
    }
    return element;
  });
}

// Показывает слово в нужном виде. Классы размера (word--mini и т. п.) у блока не трогает.
function fillWord(box, word, mode, onTap) {
  for (const name of ['tiles', 'arcs', 'plain']) box.classList.toggle(`word--${name}`, name === mode);
  box.style.setProperty('--len', word.text.length); // чем длиннее слово, тем мельче буквы
  if (mode === 'plain') box.textContent = word.text;
  else box.replaceChildren(...renderParts(partsOf(word), onTap));
}

// «Подсказка» в режиме «Просто слово» включает дужки.
const canHint = () => settings.display === 'plain' && !state.hint;
const displayMode = () => (settings.display === 'plain' && state.hint ? 'arcs' : settings.display);

function showHint() {
  if (!canHint()) return;
  state.hint = true;
  renderWord();
}

function renderWord() {
  fillWord($('word'), currentWord(), displayMode(), saySyllable);
  renderHintsLeft();
  renderTip();
  $('hint').hidden = !canHint();
}

function renderTip() {
  const mode = displayMode();
  let tip = TIPS[mode];
  if (isResting()) tip = REST_TIP;
  else if (mode !== 'plain' && hintsLeft() === 0) tip = settings.hintLimit ? NO_HINTS_TIP : 'Прочитай слово по слогам';
  $('tip-text').textContent = tip;
}

// ---------- Ограничение подсказок ----------
// Под словом столько динамиков, сколько раз можно послушать слоги. Использованные бледнеют,
// а когда подсказки кончились, бледнеют и дужки: слоги больше не озвучиваются.

const hintsLeft = () => (settings.hintLimit === null ? Infinity : Math.max(0, settings.hintLimit - state.hintsUsed));

function renderHintsLeft() {
  const left = hintsLeft();
  $('game').classList.toggle('is-out', left === 0);
  const box = $('hints-left');
  box.hidden = !settings.hintLimit || displayMode() === 'plain'; // пока слогов не видно, слушать нечего
  if (box.hidden) return;
  box.setAttribute('aria-label', `Осталось подсказок: ${left}`);
  box.replaceChildren(...Array.from({ length: settings.hintLimit }, (_, i) => {
    const pip = document.createElement('span');
    pip.className = 'pip' + (i < left ? '' : ' is-used');
    pip.innerHTML = SPEAKER;
    return pip;
  }));
}

function restartAnimation(element, className) {
  if (!element) return;
  element.classList.remove(className);
  void element.offsetWidth; // перезапуск CSS-анимации
  element.classList.add(className);
}

const pulse = (element) => restartAnimation(element, 'is-speaking');

// ---------- Пауза между озвучками ----------
// Чтобы ребёнок не нажимал слог за слогом, а пробовал читать сам, после озвучки слоги
// «отдыхают» (настройка pause, 0 — без паузы). Пока идёт пауза, рядом с подсказкой
// заполняется кружок с динамиком, дужки бледнеют и постепенно наливаются цветом,
// а плашки остаются вдавленными.
// Нажатие на слог в это время только покачивает его и кружок.

let restTimer = 0;
let restRun = 0;

const isResting = () => $('game').classList.contains('is-resting');

function startRest(seconds, spoken) {
  const run = ++restRun;
  clearTimeout(restTimer);
  const game = $('game');
  game.classList.remove('is-counting');
  game.classList.add('is-resting');
  game.style.setProperty('--rest', `${seconds}s`);
  renderTip();
  // Отсчёт начинаем, когда слог договорён, иначе длинная озвучка съест паузу.
  spoken.then(() => {
    if (run !== restRun) return;
    restartAnimation(game, 'is-counting');
    restTimer = setTimeout(() => endRest(true), seconds * 1000);
  });
}

function endRest(ready = false) {
  restRun++;
  clearTimeout(restTimer);
  if (!isResting()) return;
  $('game').classList.remove('is-resting', 'is-counting');
  renderTip();
  if (ready) $('word').querySelectorAll('button.syl').forEach(pulse); // слоги «проснулись»
}

function saySyllable(syllable, element) {
  if (isResting() || hintsLeft() === 0) {
    restartAnimation(element, 'is-waiting');
    restartAnimation($('rest'), 'is-waiting');
    return;
  }
  state.listening?.stop(true); // не слушаем сами себя
  speechRun++;
  pulse(element);
  const spoken = speak(forSpeech(syllable), { rate: 0.7 });
  state.hintsUsed++;
  renderHintsLeft();
  if (hintsLeft() === 0) renderTip(); // ждать больше нечего, пауза не нужна
  else if (settings.pause > 0) startRest(settings.pause, spoken);
}

async function listenWord() {
  state.listening?.stop(true);
  const run = ++speechRun;
  showHint();
  const word = currentWord();
  const parts = partsOf(word);
  const elements = $('word').querySelectorAll('.syl');
  for (let i = 0; i < parts.length; i++) {
    if (run !== speechRun) return;
    pulse(elements[i]);
    if (hasVowel(parts[i])) await speak(forSpeech(parts[i]), { rate: 0.7 });
    else await wait(450);
  }
  if (run === speechRun) speak(word.text);
}

// ---------- Микрофон ----------

function setStatus(text, tone = '') {
  $('status').textContent = text;
  $('status').dataset.tone = tone;
}

function setListening(on) {
  $('mic').classList.toggle('is-listening', on);
  $('mic').setAttribute('aria-label', on ? 'Остановить' : 'Нажми и прочитай слово');
  $('mic-label').textContent = on ? 'Слушаю… Нажми, чтобы остановить' : 'Нажми и прочитай';
}

async function onMic() {
  unlockAudio();
  if (state.listening) {
    state.listening.stop();
    return;
  }
  if (!canRecognize) {
    setStatus('Распознавание речи здесь недоступно. Взрослый может нажать «Засчитать».', 'warn');
    $('helpers').hidden = false;
    return;
  }
  speechRun++;
  stopSpeaking();
  const word = currentWord();
  setListening(true);
  setStatus('Читай вслух!');
  $('heard').textContent = '';

  const session = listen({
    check: (texts) => isMatch(word.text, texts, KNOWN),
    onHeard: (text) => { $('heard').textContent = text ? `Слышу: «${text}»` : ''; },
    maxMs: 6000 + word.syllables.length * 1500,
  });
  state.listening = session;
  const result = await session.done;
  if (state.listening === session) state.listening = null;
  setListening(false);

  if (result.cancelled || currentWord() !== word || $('game').hidden) return;
  if (result.matched) return win();
  if (result.error) {
    setStatus(ERRORS[result.error] || 'Что-то пошло не так с микрофоном.', 'warn');
    $('helpers').hidden = false;
    return;
  }
  fail(result.heard);
}

function fail(heard) {
  state.fails++;
  if (!heard) {
    setStatus('Ничего не слышно. Нажми и прочитай погромче 🙂');
    $('heard').textContent = '';
  } else {
    setStatus(state.fails === 1 ? 'Почти! Попробуй ещё раз 🙂' : 'Ещё разок! Читай по слогам, не спеши');
    $('heard').textContent = `Похоже на «${heard}»`;
  }
  $('helpers').hidden = false;
  $('listen-word').hidden = state.fails < 2;
  if (state.fails >= 2) showHint(); // после двух неудач сами показываем дужки
}

// ---------- Победа ----------

function win() {
  if (!$('win').hidden) return;
  state.listening?.stop(true);
  const word = currentWord();
  state.results[state.index] = 'win';
  store.set('starCount', getStars() + 1);
  renderProgress();
  setStatus('');
  $('heard').textContent = '';

  const praise = PRAISE[Math.floor(Math.random() * PRAISE.length)];
  $('win-emoji').textContent = word.emoji;
  $('win-word').textContent = word.text;
  $('win-word').style.setProperty('--len', word.text.length);
  const passed = state.index + 1;
  const isLast = passed === state.round.length;
  const isMilestone = passed % TEN === 0 && !isLast; // в длинном раунде отмечаем каждый десяток
  $('win-text').textContent = isMilestone ? `${praise}\nУже ${passed} слов!` : praise;
  $('next').textContent = isLast ? 'Готово! 🏆' : 'Дальше →';
  $('win').hidden = false;
  $('next').focus({ preventScroll: true });
  confetti();
  jingle();
  const run = ++speechRun;
  setTimeout(() => { if (run === speechRun) speak(`${praise} ${word.text}!`); }, 600);
}

function next() {
  $('win').hidden = true;
  speechRun++;
  stopSpeaking();
  stopConfetti(); // чтобы конфетти не мешало читать следующее слово
  state.index++;
  if (isRoundOver()) return showDone();
  renderTurn();
}

function skip() {
  state.listening?.stop(true);
  state.results[state.index] = 'skip';
  next();
}

// Итог: раунд пройден или его прервали кнопкой «←» (тогда «Продолжить» возвращает к тому же слову).
function showDone() {
  const total = state.round.length;
  const wins = state.results.filter((r) => r === 'win').length;
  $('done-emoji').textContent = wins === total ? '🏆' : wins > 0 ? '🎉' : '🙂';
  $('done-title').textContent = wins === total ? 'Ура! Все слова прочитаны!' : wins > 0 ? 'Хорошая работа!' : 'Попробуем ещё?';
  $('done-text').textContent = `Прочитано слов: ${wins} из ${total}`;
  $('done-stars').classList.toggle('done-stars--many', wins > TEN); // ряды по десять
  $('done-stars').replaceChildren(...Array.from({ length: wins }, () => {
    const star = document.createElement('span');
    star.textContent = '⭐';
    return star;
  }));
  show('done');
  if (wins && isRoundOver()) {
    confetti();
    jingle();
  }
}

// ---------- Запуск ----------

$('mic').addEventListener('click', onMic);
$('back').addEventListener('click', pauseRound);
$('hint').addEventListener('click', showHint);
$('listen-word').addEventListener('click', listenWord);
$('accept').addEventListener('click', win);
$('skip').addEventListener('click', skip);
$('next').addEventListener('click', next);
$('again').addEventListener('click', () => (isRoundOver() ? startRound() : show('game')));
$('play').addEventListener('click', () => { unlockAudio(); startRound(); });
$('to-menu').addEventListener('click', goMenu);
$('open-settings').addEventListener('click', () => { renderSettings(); show('settings'); });
$('settings-back').addEventListener('click', goMenu);
$('settings-done').addEventListener('click', goMenu);
// После обработчиков кнопок, чтобы смена размера экрана не мешала самому нажатию.
document.addEventListener('click', enterFullscreen);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) state.listening?.stop(true);
});

setupSettings();
applyCase();
renderMenu();
checkSupport();
// Со страницы проверки озвучки (voice-test.html) «Назад» возвращает в настройки, откуда её открыли.
const returned = hasInnerEntry() && performance.getEntriesByType('navigation')[0]?.type === 'back_forward';
if (returned) renderSettings();
show(returned ? 'settings' : 'menu');

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* офлайн-режим не обязателен */ });
}
