const $ = (id) => document.getElementById(id);
const tg = window.Telegram?.WebApp;
const query = new URLSearchParams(location.search);
tg?.ready(); tg?.expand(); tg?.disableVerticalSwipes?.();
try { tg?.setHeaderColor?.('#20140d'); tg?.setBackgroundColor?.('#20140d'); } catch {}

let ws, s = null, at = 0, retry = 500, stopped = false, managing = false, confirming = null;

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => ws.send(JSON.stringify({
    t: 'hello', initData: tg?.initData, game: tg?.initDataUnsafe?.start_param ?? query.get('game'),
    dev: { id: Number(query.get('id')), name: query.get('name') },
  }));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'error') { stopped ||= m.fatal; if (rolling && !rolling.result) stopRoll(); return toast(m.message, m.fatal); }
    if (m.t === 'move') return move(m.url);
    retry = 500; toast(''); receive(m);
  };
  ws.onclose = () => {
    if (rolling && !rolling.result) stopRoll();
    if (stopped) return;
    toast('Связь прервалась. Подключаюсь снова…', true); buttons();
    setTimeout(connect, retry); retry = Math.min(retry * 2, 8000);
  };
}
// The game started on a slow address and now has a fast one. Change to it only once this phone can open it.
// The part after # holds Telegram's sign-in, so it must come along.
let target = null;
async function move(url) {
  const to = new URL(url);
  if (to.protocol !== 'https:' || to.host === location.host || target === to.origin) return;
  target = to.origin;
  for (let i = 0; i < 10 && target === to.origin; i++) {
    const open = await fetch(`${to.origin}/health`, { mode: 'no-cors', cache: 'no-store' }).then(() => true, () => false);
    if (open && target === to.origin) return location.replace(to.origin + location.pathname + location.search + location.hash);
    await new Promise((r) => setTimeout(r, 15000));
  }
  if (target === to.origin) target = null;
}
const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

let toastTimer;
function toast(text, stay) {
  clearTimeout(toastTimer);
  if (text) $('toast').textContent = text;
  $('toast').classList.toggle('show', !!text);
  if (text && !stay) toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2500);
}

// Dice animation. The dice start spinning on tap, before the server answers. The new state is held
// back until they land, so the pot and the banner never give the result away early.
const SPIN_MS = 350, LAND_MS = 650, NO_ANSWER_MS = 5000;
let rolling = null; // { start, result, at, timer }
const still = matchMedia('(prefers-reduced-motion: reduce)');
const rollKey = (g) => (g.lastRoll ? `${g.round}.${g.rollNo}` : null);

function show(m, when) { s = m; at = when; render(); }
function receive(m) {
  const now = performance.now(), isNewRoll = s && rollKey(m) && rollKey(m) !== rollKey(s);
  if (!isNewRoll) {
    if (rolling?.result) stopRoll();
    return show(m, now);
  }
  startRoll();
  const first = !rolling.result;
  rolling.result = m; rolling.at = now;
  if (first) {
    clearTimeout(rolling.timer);
    rolling.timer = setTimeout(land, Math.max(0, rolling.start + SPIN_MS - now));
  }
}
function startRoll() {
  if (rolling) return;
  rolling = { start: performance.now(), result: null, timer: setTimeout(stopRoll, NO_ANSWER_MS) };
  dice.forEach((d) => d.spin());
  tg?.HapticFeedback?.impactOccurred?.('light');
  render();
}
function land() {
  dice.forEach((d, i) => d.land(rolling.result.lastRoll.dice[i]));
  rolling.timer = setTimeout(() => {
    const { result, at: when } = rolling;
    stopRoll(); show(result, when);
    if (result.lastRoll.effect === 'bust') tg?.HapticFeedback?.notificationOccurred?.('error');
    else tg?.HapticFeedback?.impactOccurred?.('medium');
    if (!still.matches) $(result.status === 'playing' ? 'pot' : 'note').animate([{ transform: 'scale(1.12)' }, { transform: 'none' }], { duration: 250, easing: 'ease-out' });
  }, LAND_MS);
}
function stopRoll() {
  if (!rolling) return;
  clearTimeout(rolling.timer); rolling = null;
  if (s) render();
}

const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
function drawFace(svg, n) {
  const NS = 'http://www.w3.org/2000/svg', r = document.createElementNS(NS, 'rect');
  for (const [k, v] of Object.entries({ x: 1, y: 1, width: 58, height: 58, rx: 9 })) r.setAttribute(k, v);
  svg.replaceChildren(r, ...(PIPS[n] ?? []).map((i) => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', 15 + (i % 3) * 15); c.setAttribute('cy', 15 + Math.floor(i / 3) * 15); c.setAttribute('r', 5);
    return c;
  }));
}
// How to turn the cube so that each number faces the player: [around X, around Y]. Opposite sides add up to 7.
const FACING = { 1: [0, 0], 6: [0, 180], 3: [0, -90], 4: [0, 90], 2: [-90, 0], 5: [90, 0] };
const turned = ([x, y]) => `rotateX(${x}deg) rotateY(${y}deg)`;
/** One 3D die. `way` sets its spin direction, so the two dice do not move in step. */
function makeDie(box, way) {
  const cube = document.createElement('div'); cube.className = 'cube'; box.append(cube);
  for (const [n, [x, y]] of Object.entries(FACING)) {
    const f = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    f.setAttribute('viewBox', '0 0 60 60'); f.style.transform = `rotateY(${-y}deg) rotateX(${-x}deg) translateZ(29px)`;
    drawFace(f, Number(n)); cube.append(f);
  }
  let rest = [0, 0], spin = null, step = [0, 0];
  return {
    set(n) { spin = null; cube.getAnimations().forEach((a) => a.cancel()); box.classList.toggle('blank', !n); rest = FACING[n] ?? [0, 0]; cube.style.transform = turned(rest); },
    spin() {
      box.classList.remove('blank');
      if (still.matches) { spin = cube.animate([{ opacity: 1 }, { opacity: .35 }, { opacity: 1 }], { duration: 500, iterations: Infinity }); return; }
      step = [360, 360 * way];
      spin = cube.animate([{ transform: turned(rest) }, { transform: turned([rest[0] + step[0], rest[1] + step[1]]) }], { duration: 420 + 60 * way, iterations: Infinity });
      box.animate([{ transform: 'none' }, { transform: `translate(${way * 10}px, -26px)` }], { duration: 200, easing: 'ease-out', fill: 'forwards' });
    },
    land(n) {
      const to = FACING[n];
      if (still.matches) return this.set(n);
      const done = spin?.effect.getComputedTiming().progress ?? 0;
      const from = rest.map((r, i) => r + step[i] * done);
      // Keep turning the same way: at least half a turn more, then stop on the number.
      const end = to.map((t, i) => { const dir = Math.sign(step[i]) || 1; let e = t; while ((e - from[i]) * dir < 180) e += 360 * dir; while ((e - from[i]) * dir >= 540) e -= 360 * dir; return e; });
      cube.getAnimations().forEach((a) => a.cancel());
      rest = to; cube.style.transform = turned(to);
      cube.animate([{ transform: turned(from) }, { transform: turned(end) }], { duration: LAND_MS - 50, easing: 'cubic-bezier(.2,.7,.3,1)' });
      box.getAnimations().forEach((a) => a.cancel());
      box.animate([{ transform: `translate(${way * 10}px, -26px)` }, { transform: 'none', offset: .5, easing: 'ease-out' }, { transform: 'translateY(-9px)', offset: .7, easing: 'ease-in' }, { transform: 'none' }], { duration: LAND_MS - 50, easing: 'ease-in' });
    },
    rest() { box.getAnimations().forEach((a) => a.cancel()); },
  };
}
const dice = [...$('dice').children].map((box, i) => makeDie(box, i ? 1 : -1));

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const btn = (cls, text, fn) => { const b = el('button', cls, text); b.onclick = fn; return b; };
const find = (id) => s.players.find((p) => p.id === id);
const nameOf = (id) => (id === s.me ? 'Вы' : find(id)?.name ?? '');
const mine = () => find(s.me);
const names = (ids) => ids.map(nameOf).join(' и ');

function note() {
  if (rolling) return 'Кубики летят…';
  const r = s.lastRoll;
  if (!r) return s.status === 'playing' ? 'Ждём первый бросок' : '';
  const sum = r.dice[0] + r.dice[1], who = nameOf(r.by);
  if (s.status === 'between' && r.effect !== 'bust') return 'Все забрали банк. Раунд окончен.';
  return { seventy: `${who}: семёрка, +70`, add: `${who}: +${sum}`, double: `${who}: дубль, банк × 2`, bust: `${who}: семёрка. Раунд окончен!` }[r.effect];
}

function render() {
  const lobby = s.status === 'lobby', over = s.status === 'finished', playing = s.status === 'playing', between = s.status === 'between', admin = s.me === s.admin;
  document.body.classList.toggle('between', between);
  $('round').textContent = lobby ? 'Сбор игроков' : over ? 'Игра окончена' : `Раунд ${s.round} из ${s.maxRounds}`;
  const hot = s.rollNo >= 3;
  $('phase').textContent = !playing ? '' : hot ? `Бросок ${s.rollNo + 1}: опасна семёрка` : `Бросок ${s.rollNo + 1} из 3 безопасных`;
  $('phase').className = hot ? 'hot' : 'safe';

  $('table').hidden = lobby || over;
  $('pot').textContent = s.pot.toLocaleString('ru');
  $('pot').classList.toggle('long', s.pot > 99999);
  $('potLabel').hidden = $('pot').hidden = between;
  if (!rolling) dice.forEach((d, i) => { d.rest(); d.set(s.lastRoll?.dice[i]); });
  $('note').textContent = note();
  $('note').className = !rolling && s.lastRoll?.effect === 'bust' ? 'bust' : '';

  $('turn').className = playing && s.turn === s.me ? 'mine' : '';
  $('timer').hidden = !playing;
  if (playing) {
    $('turnName').textContent = s.turn === s.me ? (rolling ? 'Вы бросаете' : 'Ваш ход') : `Ходит ${nameOf(s.turn)}`;
    $('turnNext').textContent = s.next === null ? 'Последний игрок в раунде' : `Следующий ход: ${nameOf(s.next)}`;
  } else if (between) {
    const got = s.lastRound.scores[s.me];
    $('turnName').textContent = got === undefined ? 'Раунд окончен' : `Ваши очки за раунд: ${got.toLocaleString('ru')}`;
  } else if (over) {
    $('turnName').textContent = !s.winners.length ? 'Игра остановлена' : s.winners.length > 1 ? `Ничья: ${names(s.winners)}` : s.winners[0] === s.me ? 'Вы победили!' : `Победа: ${names(s.winners)}!`;
    $('turnNext').textContent = 'Чтобы сыграть ещё раз, отправьте боту /newgame';
  } else {
    $('turnName').textContent = mine() ? 'Вы в игре' : 'Присоединяйтесь к игре';
    $('turnNext').textContent = admin ? 'Вы ведущий. Начинайте, когда все соберутся.' : 'Игру начнёт ведущий.';
  }

  $('setup').hidden = !(lobby && admin);
  if (lobby && admin) {
    const row = el('div', 'choices');
    for (const n of [10, 15, 20]) {
      const b = btn('', String(n), () => send({ t: 'rounds', rounds: n }));
      b.setAttribute('aria-pressed', n === s.maxRounds); row.append(b);
    }
    $('setup').replaceChildren(el('p', '', 'Сколько раундов'), row);
  }
  people(admin, lobby, over, playing, between);
  buttons();
}

/** Places by total score. Equal totals share a place; disqualified players have none. */
function ranking(totalOf) {
  const ps = [...s.players].sort((a, b) => a.disqualified - b.disqualified || totalOf(b) - totalOf(a));
  const place = new Map();
  ps.forEach((p, i) => place.set(p.id, p.disqualified ? null : i && totalOf(ps[i - 1]) === totalOf(p) ? place.get(ps[i - 1].id) : i + 1));
  return { ids: ps.map((p) => p.id), place };
}

function standings() {
  const got = (p) => s.lastRound.scores[p.id] ?? 0;
  const now = ranking((p) => p.total), before = ranking((p) => p.total - got(p));
  return now.ids.map((id) => {
    const p = find(id), place = now.place.get(id), li = el('li');
    // Before the first round everyone is level, so there is no movement to show yet.
    const moved = place === null || s.round === 1 ? 0 : before.place.get(id) - place;
    li.classList.toggle('me', id === s.me); li.classList.toggle('lead', place === 1 && p.total > 0); li.classList.toggle('out', p.disqualified);
    const move = el('span', moved > 0 ? 'move up' : 'move down', moved ? `${moved > 0 ? '▲' : '▼'}${Math.abs(moved)}` : '');
    if (moved) move.setAttribute('aria-label', `${moved > 0 ? 'вверх' : 'вниз'} на ${Math.abs(moved)}`);
    li.append(el('span', 'no', place ?? '–'), el('span', 'name', id === s.me ? `${p.name} (вы)` : p.name), move,
      el('span', got(p) ? 'got' : 'got zero', p.disqualified ? '' : `+${got(p).toLocaleString('ru')}`), el('span', 'total', p.total.toLocaleString('ru')));
    return li;
  });
}

function people(admin, lobby, over, playing, between) {
  if (over) managing = false;
  const ids = over ? [...s.players].sort((a, b) => a.disqualified - b.disqualified || b.total - a.total).map((p) => p.id)
    : managing ? s.nextOrder ?? s.order : s.order;
  document.querySelector('h2').textContent = over ? 'Итоги' : managing && !lobby ? 'Порядок со следующего раунда' : between ? `Таблица после раунда ${s.round}` : `Игроки (${s.players.filter((p) => !p.disqualified).length})`;
  $('manage').hidden = !admin || over || !s.players.length;
  $('manage').textContent = managing ? 'Готово' : 'Управлять';
  $('list').className = between && !managing ? 'standings' : '';
  if (between && !managing) return $('list').replaceChildren(...standings());
  const move = (i, d) => { const o = [...ids]; [o[i], o[i + d]] = [o[i + d], o[i]]; send({ t: 'order', order: o }); };
  $('list').replaceChildren(...ids.map((id, i) => {
    const p = find(id), li = el('li');
    li.classList.toggle('turn', id === s.turn); li.classList.toggle('banked', p.banked !== null);
    li.classList.toggle('out', p.disqualified); li.classList.toggle('off', !p.online);
    li.append(el('span', 'no', i + 1), el('span', 'name', p.id === s.me ? `${p.name} (вы)` : p.name));
    if (managing) {
      const up = btn('tool', '↑', () => move(i, -1)), down = btn('tool', '↓', () => move(i, 1));
      up.disabled = i === 0; down.disabled = i === ids.length - 1;
      up.setAttribute('aria-label', `${p.name}: выше`); down.setAttribute('aria-label', `${p.name}: ниже`);
      li.append(up, down);
      if (!p.disqualified) li.append(btn('tool kick', confirming === id ? 'Точно?' : 'Убрать', () => {
        if (confirming === id) { confirming = null; send({ t: 'disqualify', player: id }); }
        else { confirming = id; render(); }
      }));
      return li;
    }
    const state = p.disqualified ? 'вне игры' : over ? '' : playing && p.banked !== null ? `взято ${p.banked.toLocaleString('ru')}` : id === s.turn ? 'ходит' : !p.online ? 'не в сети' : '';
    li.append(el('span', 'state', state));
    if (!lobby) li.append(el('span', 'total', p.total.toLocaleString('ru')));
    return li;
  }));
}
$('manage').onclick = () => { managing = !managing; confirming = null; render(); };

function set(b, text, on, fn) { b.hidden = !text; if (b.textContent !== text) b.textContent = text; b.disabled = !on; b.onclick = fn; }
/** Refreshed many times a second, because the lock and the timer count down between updates. */
function buttons() {
  if (!s) return;
  const p = mine(), gone = performance.now() - at, live = ws.readyState === 1, admin = s.me === s.admin;
  document.querySelector('footer').hidden = ['finished', 'between'].includes(s.status) || (s.status !== 'lobby' && (!p || p.disqualified));
  if (s.status === 'lobby') {
    set($('bank'), p ? 'Выйти' : 'Войти в игру', live, () => send({ t: p ? 'leave' : 'join' }));
    set($('roll'), admin ? 'Начать' : '', live && s.players.length >= 2, () => send({ t: 'start' }));
    return;
  }
  if (s.status === 'between') {
    const text = `Раунд ${s.round + 1} начнётся через ${Math.max(1, Math.ceil((s.leftMs - gone) / 1000))} с`;
    if ($('turnNext').textContent !== text) $('turnNext').textContent = text;
    return;
  }
  const playing = s.status === 'playing', banked = p && p.banked !== null, myTurn = s.turn === s.me;
  const lock = Math.ceil((s.lockMs - gone) / 1000);
  set($('bank'), banked ? `Взято ${p.banked.toLocaleString('ru')}` : s.pot ? `Забрать ${s.pot.toLocaleString('ru')}` : 'Забрать', live && playing && !rolling && !banked && s.rollNo > 0, () => send({ t: 'bank', round: s.round }));
  set($('roll'), playing && myTurn ? (rolling ? 'Бросаем…' : lock > 0 ? `Бросок через ${lock}` : 'Бросить') : '', live && !rolling && lock <= 0, () => { send({ t: 'roll' }); startRoll(); });
  if (playing && !rolling && s.leftMs !== null) $('timer').firstElementChild.style.transform = `scaleX(${Math.min(1, Math.max(0, (s.leftMs - gone) / 5000))})`;
}
setInterval(buttons, 100);
connect();

// The sharp photo comes last. The slow spare address (lhr.life) keeps the tiny copy from style.css.
if (!/\.lhr\.(life|rocks)$/.test(location.hostname)) {
  const photo = new Image();
  photo.onload = () => document.body.style.setProperty('--photo', `url("${photo.src}")`);
  photo.src = '/background';
}
