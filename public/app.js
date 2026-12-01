'use strict';

const $ = (id) => document.getElementById(id);

// ================== СТИКЕРЫ (анимированные SVG) ==================
const STICKERS = [
  { name: 'celebration', path: '/svg/celebration.svg' },
  { name: 'party', path: '/svg/party.svg' },
  { name: 'thumbsup', path: '/svg/thumbsup.svg' },
  { name: 'heart', path: '/svg/heart.svg' },
  { name: 'laugh', path: '/svg/laugh.svg' },
  { name: 'fire', path: '/svg/fire.svg' },
  { name: 'eye', path: '/svg/eye.svg' },
  { name: 'wave', path: '/svg/wave.svg' },
  { name: 'star', path: '/svg/star.svg' },
  { name: 'cry', path: '/svg/cry.svg' },
  { name: 'zzz', path: '/svg/zzz.svg' },
  { name: 'muscle', path: '/svg/muscle.svg' }
];

// ================== ЭМОДЗИ ==================
const EMOJIS = ['😀','😁','😂','🤣','😊','😍','😎','🤩','🥳','😢','😭','😅','😉','🤗','😇','😴','🤔','🤨','😐','😬','🙄','🤯','😱','🥺','😤','🤡','👻','💀','👾','🤖','🔥','⭐','✨','⚡','🌈','💯','❤️','💔','💖','😘','👍','👎','👏','🙏','💪','🙌','👌','🤝','🎉','🎊','🎁','🎂','🍕','🍔','🌮','🍦','☕','🍺','🏆','⚽','🏀','🚀','✈️','🌍','🎮','📱','💻','🎵','🎬','📷','💰','🧠','👀','✌️','🤞','🫶'];

// ================== СОСТОЯНИЕ ==================
let token = localStorage.getItem('token') || null;
let userName = localStorage.getItem('userName') || null;
let myColor = localStorage.getItem('userColor') || '#2ea7ff';

let onlineUsers = new Set();
let profiles = {}; // name -> public profile
let selectedUser = null;

let socket = null;
let meId = null;

// ================== ЭЛЕМЕНТЫ ==================
const authEl = $('auth');
const appEl = $('app');

// ================== ИНИЦИАЛИЗАЦИЯ ==================
function init() {
  if (token) {
    showApp();
  } else {
    showAuth();
  }
  buildEmojiGrid();
  buildStickerGrid();
  bindStaticEvents();
}

function showAuth() { authEl.classList.remove('hidden'); appEl.classList.add('hidden'); }
function showApp() { authEl.classList.add('hidden'); appEl.classList.remove('hidden'); connect(); }

// ================== ЭМОДЗИ / СТИКЕРЫ GRID ==================
function buildEmojiGrid() {
  const g = $('emoji-grid');
  EMOJIS.forEach(e => {
    const d = document.createElement('button');
    d.className = 'emoji-item';
    d.textContent = e;
    d.onclick = () => { $('msg-input').value += e; $('msg-input').focus(); };
    g.appendChild(d);
  });
}

function buildStickerGrid() {
  const g = $('sticker-grid');
  STICKERS.forEach(s => {
    const cell = document.createElement('button');
    cell.className = 'sticker-cell';
    cell.innerHTML = `<img src="${s.path}" alt="${s.name}" title="${s.name}">`;
    cell.onclick = () => sendSticker(s.path);
    g.appendChild(cell);
  });
}

// ================== SOCKET ==================
function connect() {
  socket = io({ auth: { token } });

  socket.on('connect', () => setConn(true));

  socket.on('disconnect', () => setConn(false));

  socket.on('history', (msgs) => {
    $('messages').innerHTML = '';
    msgs.forEach(m => renderMessage(m));
    scrollDown();
    refreshSubjects();
  });

  socket.on('message', renderMessage);

  socket.on('who', ({ online, all }) => {
    onlineUsers = new Set(online);
    onlineUsers.add(userName);
    all.forEach(p => { profiles[p.name] = p; });
    // боты всегда в сети
    all.filter(p => p.is_bot).forEach(p => onlineUsers.add(p.name));
    renderUserList();
    syncMyProfile();
    refreshSubjects();
  });

  socket.on('online', ({ name, value }) => {
    if (value) onlineUsers.add(name);
    else if (!(profiles[name] && profiles[name].is_bot)) onlineUsers.delete(name);
    renderUserList();
    refreshSubjects();
  });

  socket.on('profile', (p) => {
    profiles[p.name] = p;
    refreshSubjects();
    renderUserList();
    syncMyProfile();
  });

  socket.on('bot:update', (p) => {
    profiles[p.name] = p;
    onlineUsers.add(p.name);
    renderUserList();
  });

  socket.on('bot:removed', (name) => {
    delete profiles[name];
    onlineUsers.delete(name);
    renderUserList();
  });

  // ---------- ЗВОНОК ----------
  socket.on('incoming', handleIncoming);
  socket.on('call:started', () => callState.phase = 'outgoing');
  socket.on('call:busy', () => { alert('Пользователь занят в другом звонке'); tryEndLocal(); });
  socket.on('call:answer', (d) => { callState.phase = 'connected'; callState.peerId = d.from; onAnswer(d.answer); });
  socket.on('call:end', () => endCallState());
  socket.on('signal', d => pc && d.candidate && pc.addIceCandidate(new RTCIceCandidate(d.candidate)));

  // ---------- ДОСКА ----------
  socket.on('board:data', (d) => board.onRemote(d));

  // токен мог быть просрочен
  socket.on('connect_error', () => { logOut(); });
}

function setConn(ok) {
  const el = $('conn-status');
  el.className = 'conn ' + (ok ? 'ok' : 'off');
  el.textContent = ok ? '● Онлайн' : '● Офлайн';
}

// ================== РЕНДЕР СООБЩЕНИЙ ==================
function renderMessage(m) {
  const box = $('messages');
  if (m.system) {
    box.appendChild(el(`<div class="msg-system">${esc(m.text)}</div>`));
    scrollDown(); return;
  }
  const isMine = m.user_name === userName;
  const wrap = document.createElement('div');
  wrap.className = 'msg' + (isMine ? ' mine' : '');

  const inner = [];

  if (m.kind === 'sticker') {
    inner.push(`<div class="msg-bubble msg-sticker"><img src="${esc(m.sticker)}"></div>`);
  } else if (m.kind === 'image') {
    inner.push(`<div class="msg-bubble"><div class="msg-media"><img src="${esc(m.media)}" onclick="window.open('${esc(m.media)}','_blank')"></div></div>`);
  } else if (m.kind === 'video') {
    inner.push(`<div class="msg-bubble"><div class="msg-media"><video src="${esc(m.media)}" controls></video></div></div>`);
  } else {
    const text = esc(m.text);
    inner.push(`<div class="msg-bubble">${autoEmoji(text)}</div>`);
  }

  let time = '';
  try { time = new Date(m.created_at + 'Z').toLocaleTimeString('ru-RU', {hour:'2-digit',minute:'2-digit'}); } catch(e) {}

  const meta = `<div class="msg-meta">
      ${isMine ? '<span class="deliver">✓✓</span>' : `<span class="msg-author">${esc(displayName(profiles[m.user_name] || {name:m.user_name}))}</span>`}
      <span class="msg-time">${time}</span>
    </div>`;

  inner.push(meta);
  wrap.innerHTML = inner.join('');
  box.appendChild(wrap);
  scrollDown();
}

function sendText() {
  const input = $('msg-input');
  const text = input.value.trim();
  if (!text) return;
  socket.emit('message', { kind: 'text', text });
  input.value = '';
  input.focus();
}

function sendSticker(path) {
  socket.emit('message', { kind: 'sticker', sticker: path });
  closePanels();
}

function sendImage(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const data = reader.result;
    const kind = file.type.startsWith('video/') ? 'video' : 'image';
    socket.emit('message', { kind, media: data });
  };
  reader.readAsDataURL(file);
}

// ================== ПОЛЬЗОВАТЕЛИ ==================
async function fetchProfiles() {
  // найти всех упомянутых из истории — упрощённо: список online
}

function displayName(p) {
  return (p && p.display_name) ? p.display_name : (p ? p.name : '?');
}

function renderUserList() {
  const list = $('user-list');
  const names = [...onlineUsers].filter(n => n !== userName).sort();
  $('online-count').textContent = onlineUsers.size;
  list.innerHTML = '';
  const q = ($('search-input').value || '').toLowerCase();
  if (names.length === 0 && !q) {
    list.innerHTML = '<li class="empty">Никого нет в сети</li>';
    return;
  }
  names.forEach(n => {
    const p = profiles[n] || { name: n, color: '#2ea7ff', status: '' };
    const dn = displayName(p);
    const ini = (dn[0] || '?').toUpperCase();
    const label = (q && dn.toLowerCase().indexOf(q) === -1 && n.toLowerCase().indexOf(q) === -1) ? false : true;
    const li = document.createElement('li');
    li.innerHTML = `
      <div class="avatar" style="background:${p.color}">${esc(ini)}</div>
      <div class="user-meta">
        <div class="user-name">${esc(dn)}</div>
        <div class="user-st">${esc(p.status || (p.is_bot ? '🤖 бот' : 'в сети'))}</div>
      </div>
      ${p.is_bot ? '<span title="бот">🤖</span>' : '<span class="dot-online"></span>'}`;
    if (!label) li.style.display = 'none';
    li.onclick = () => openChat(n);
    if (selectedUser === n) li.style.background = 'var(--head)';
    list.appendChild(li);
  });
}

function openChat(name) {
  selectedUser = name;
  const p = profiles[name] || { name, color: '#2ea7ff', status: '' };
  $('head-title').textContent = displayName(p);
  $('head-avatar').textContent = (displayName(p)[0] || '?').toUpperCase();
  $('head-avatar').style.background = p.color;
  if (p.is_bot) $('head-sub').textContent = '🤖 бот';
  else $('head-sub').textContent = onlineUsers.has(name) ? 'в сети' : 'не в сети';
  appEl.classList.add('got-user');
  renderUserList();
  syncMyProfile();
}

function refreshSubjects() {
  if (selectedUser) {
    const p = profiles[selectedUser] || {};
    if (p.status) $('chat-sub').textContent = p.status;
  }
}

// ================== МОЙ ПРОФИЛЬ ==================
function syncMyProfile() {
  const myP = profiles[userName] || {};
  $('my-name').textContent = displayName(myP) || userName;
  $('my-avatar').textContent = (displayName(myP)[0] || '?').toUpperCase();
  $('my-avatar').style.background = myP.color || myColor;
  const st = $('my-status-sb');
  st.textContent = (myP && myP.status) ? myP.status : 'Нажми ✏️ чтобы поставить статус';
}

// ================== СТАТУС ==================
let statusMediaData = null;

function openStatusModal() {
  $('status-modal').classList.remove('hidden');
  $('status-text').value = profiles[userName]?.status || '';
  statusMediaData = null;
  $('status-media-preview').innerHTML = '';
}

function saveStatus() {
  const text = $('status-text').value.trim();
  const selected = document.querySelector('.status-opt.sel');
  const mini = selected ? selected.dataset.mini : '';
  const status = mini ? mini + (text ? ' ' + text : '') : text;
  socket.emit('status', { status, status_type: statusMediaData ? (statusMediaData.kind) : 'text', status_media: statusMediaData ? statusMediaData.data : '' });
  $('status-modal').classList.add('hidden');
  syncMyProfile();
}

// ================== ЗВОНОК (WebRTC) ==================
let pc = null;
let localStream = null;
const callState = { phase: 'idle', peerId: null };

function showCallOverlay() { $('call-overlay').classList.remove('hidden'); }
function hideCallOverlay() { $('call-overlay').classList.add('hidden'); }

async function startCall(video) {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video, audio: true });
  } catch (e) {
    alert('Нет доступа к камере/микрофону. Проверь разрешения браузера.');
    return;
  }
  if (!selectedUser) { alert('Выберите пользователя для звонка'); return; }
  $('local-video').srcObject = localStream;
  showCallOverlay();

  pc = createPeer();
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit('call', { to: selectedUser, offer });
  callState.phase = 'outgoing';
}

function createPeer() {
  const p = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  p.onicecandidate = e => e.candidate && socket.emit('signal', { to: callState.peerId || selectedUser, candidate: e.candidate });
  p.ontrack = e => { $('remote-video').srcObject = e.streams[0]; };
  return p;
}

async function handleIncoming({ from, offer }) {
  if (callState.phase !== 'idle') { socket.emit('call:bye', { reason: 'busy', user: userName }); return; }
  selectedUser = from;
  callState.phase = 'incoming';
  const wantVideo = confirm(`${from} звонит вам. Принять видеозвонок?`);
  const accept = confirm;
  callState.video = true;
  try { localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); }
  catch(e) { localStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  $('local-video').srcObject = localStream;
  showCallOverlay();

  pc = createPeer();
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('call:accept', { answer });
  callState.phase = 'connected';
  callState.peerId = from;
}

function onAnswer(answer) {
  pc.setRemoteDescription(new RTCSessionDescription(answer));
  callState.phase = 'connected';
}

function hangup() {
  if (pc) {
    pc.close(); pc = null;
  }
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  socket.emit('call:bye', { reason: 'bye', user: userName });
  endCallState();
}

function endCallState() {
  callState.phase = 'idle';
  hideCallOverlay();
  $('remote-video').srcObject = null;
  $('local-video').srcObject = null;
}

// ================== МИКРОФОН / КАМЕРА ==================
function toggleMic() {
  const t = localStream?.getAudioTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  $('call-toggle-mic').classList.toggle('off', !t.enabled);
}

function toggleCam() {
  const t = localStream?.getVideoTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  $('call-toggle-cam').classList.toggle('off', !t.enabled);
}

async function toggleScreen() {
  if (screenShareActive()) return stopScreen();
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
    stream.getVideoTracks()[0].addEventListener('ended', stopScreen);
    if (sender) sender.replaceTrack(stream.getVideoTracks()[0]);
    $('local-video').srcObject = stream;
  } catch(e) {}
}
function stopScreen() {
  const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
  if (sender && localStream) sender.replaceTrack(localStream.getVideoTracks()[0]);
  $('local-video').srcObject = localStream;
}
function screenShareActive() {
  return $('local-video').srcObject && $('local-video').srcObject !== localStream;
}

// ================== ВИДЕОДОСКА ==================
const board = {
  canvas: null, ctx: null, drawing: false, tool: 'pen', color: '#ffffff',
  last: null, room: 'board',
  init() {
    this.canvas = $('board-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.canvas.addEventListener('pointerdown', e => this.start(e));
    this.canvas.addEventListener('pointermove', e => this.move(e));
    this.canvas.addEventListener('pointerup', () => this.end());
    socket.emit('board:join', this.room);
  },
  resize() { const c = this.canvas; c.width = c.offsetWidth; c.height = c.offsetHeight; const t = this.ctx; t.fillStyle = '#10161f'; t.fillRect(0,0,c.width,c.height); },
  pos(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; },
  start(e) { this.drawing = true; this.last = this.pos(e); },
  move(e) {
    if (!this.drawing) return;
    const p = this.pos(e);
    if (this.tool === 'clear') return;
    this.draw(this.last, p);
    socket.emit('board:data', { room: this.room, kind: this.tool === 'eraser' ? 'line' : 'line', color: this.tool === 'eraser' ? '#10161f' : this.color, width: this.tool === 'eraser' ? 30 : 4, x1: this.last.x, y1: this.last.y, x2: p.x, y2: p.y });
    this.last = p;
  },
  end() { this.drawing = false; },
  draw(a, b, color, width) {
    const ctx = this.ctx;
    ctx.strokeStyle = color || this.color;
    ctx.lineWidth = width || 4;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
  },
  onRemote(d) {
    if (d.kind === 'line') this.draw({x:d.x1,y:d.y1},{x:d.x2,y:d.y2}, d.color, d.width);
    if (d.kind === 'clear') this.resize();
  }
};

function openBoard() { $('board-overlay').classList.remove('hidden'); }
function closeBoard() { $('board-overlay').classList.add('hidden'); }

// ================== УТИЛИТЫ ==================
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function el(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
function scrollDown() { const m = $('messages'); m.scrollTop = m.scrollHeight; }
function autoEmoji(text) {
  // очень простой вариант — заменяем :fire: и т.п. (необязательно)
  return text;
}

function closePanels() {
  $('emoji-panel').classList.add('hidden');
  $('sticker-panel').classList.add('hidden');
  $('emoji-overlay').classList.add('hidden');
}

function logOut() {
  if (pc) pc.close();
  token = null; userName = null;
  localStorage.removeItem('token');
  localStorage.removeItem('userName');
  localStorage.removeItem('userColor');
  if (socket) socket.disconnect();
  showAuth();
}

// ================== НАСТРОЙКИ И БОТЫ (API) ==================
async function api(url, body, method = 'POST') {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined
  });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

function openSettings() {
  const myP = profiles[userName] || {};
  $('set-display-name').value = myP.display_name || '';
  $('set-color').value = myP.color || myColor || '#2ea7ff';
  $('set-login').textContent = userName;
  $('settings-error').textContent = '';
  $('settings-modal').classList.remove('hidden');
}

async function saveSettings() {
  const display_name = $('set-display-name').value.trim();
  const color = $('set-color').value;
  const r = await api('/api/profile', { display_name, color });
  if (!r.ok) { $('settings-error').textContent = r.data.error || 'Ошибка'; return; }
  profiles[userName] = r.data;
  myColor = r.data.color || myColor;
  localStorage.setItem('userColor', myColor);
  socket.emit('status', { status: profiles[userName]?.status || '', status_type: 'text', status_media: '' });
  $('settings-modal').classList.add('hidden');
  syncMyProfile();
  renderUserList();
}

// ---------- БОТЫ ----------
async function openBots() {
  $('bot-name').value = ''; $('bot-token').value = '';
  $('bot-error').textContent = '';
  $('bots-modal').classList.remove('hidden');
  await loadBots();
}

async function loadBots() {
  const r = await api('/api/bot/list', null, 'GET');
  const list = r.ok ? r.data : [];
  renderBotList(list);
}

function renderBotList(bots) {
  const box = $('bot-list');
  box.innerHTML = '';
  if (!bots.length) { box.innerHTML = '<div class="bot-hint">У вас пока нет ботов</div>'; return; }
  bots.forEach(b => {
    const item = document.createElement('div');
    item.className = 'bot-item';
    item.innerHTML = `
      <div class="bot-ava">🤖</div>
      <div class="bot-info">
        <div class="bot-name">${esc(b.name)}</div>
        <div class="bot-tok">токен: ${esc(b.bot_token || '—')}</div>
      </div>
      <div class="bot-ops">
        <button class="bot-code" data-code="${esc(b.name)}" title="Код бота (шаблон для своего сервера)">💻 Код</button>
        <button class="bot-del" data-del="${esc(b.name)}" title="Удалить">✕</button>
      </div>`;
    item.querySelector('[data-code]').onclick = (e) => {
      e.stopPropagation();
      copyBotCode(b);
    };
    item.querySelector('[data-del]').onclick = async (e) => {
      e.stopPropagation();
      if (!confirm('Удалить бота?')) return;
      await api('/api/bot/delete', { name: b.name });
      loadBots();
    };
    // кнопка настроек бота (автоответ)
    item.onclick = () => openBotConfig(b);
    box.appendChild(item);
  });
}

let editingBot = null;

function copyBotCode(b) {
  const token = b.bot_token || 'ТВОЙ_ТОКЕН';
  const code = `// ===== КОД БОТА "${b.name}" — запусти на СВОЁМ сервере =====
// Твой код живёт у тебя. Он шлёт сообщения в чат через токен (как в Telegram).
//
// Пример на Node.js (сохрани как bot.js, запусти:  node bot.js)

const BOT_TOKEN = '${token}';                       // токен бота
const API_URL  = window.BOT_API || '${location.origin}';

async function send(text) {
  const r = await fetch(API_URL + '/api/bot/message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + BOT_TOKEN },
    body: JSON.stringify({ text })
  });
  return r.json();                                   // { ok: true }
}

// Пример: шлём приветствие
send('Привет от бота ${b.name}! 🤖');

// Для автопрлива по расписанию оберни send() в setInterval / cron у себя.
`;
  if (navigator.clipboard) {
    navigator.clipboard.writeText(code).then(
      () => alert('Код бота скопирован в буфер!\n\nВставь его на своём сервере и запусти (node bot.js).'),
      () => showCodeModal(code)
    );
  } else {
    showCodeModal(code);
  }
}

function showCodeModal(code) {
  const wrap = document.createElement('div');
  wrap.className = 'modal';
  wrap.id = 'code-modal';
  wrap.innerHTML = `<div class="modal-card bots-card">
    <div class="md-head"><h3>💻 Код бота</h3><button class="md-close" id="code-close">✕</button></div>
    <p class="bot-hint">Ниже готовый шаблон. Скопируй текст, сохрани на своём компьютере/сервере и запусти <b>node bot.js</b>. Токен уже вставлен.</p>
    <textarea readonly class="code-box" rows="16">${esc(code)}</textarea>
    <div class="md-btns"><button class="btn btn-primary" id="code-copy">📋 Копировать</button></div>
  </div>`;
  document.body.appendChild(wrap);
  wrap.querySelector('#code-close').onclick = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap) wrap.remove(); });
  wrap.querySelector('#code-copy').onclick = () => {
    wrap.querySelector('.code-box').select();
    document.execCommand('copy');
    alert('Скопировано!');
  };
}

async function openBotConfig(b) {
  editingBot = b;
  const r = await api('/api/bot/list', null, 'GET');
  const fresh = (r.ok ? r.data : []).find(x => x.name === b.name) || b;
  let rules = [];
  try { const cfg = JSON.parse(fresh.bot_config || '{}'); rules = cfg.rules || []; } catch (e) {}
  buildBotRules(rules);
}

function buildBotRules(existingRules) {
  const box = el(`<div class="bot-rules">
    <div class="bot-list-title">Правила автопролита</div>
    <div id="bot-rule-list"></div>
    <button class="btn btn-ghost btn-sm btn-block" id="btn-rule-add">+ Добавить правило</button>
    <div class="md-btns"><button class="btn btn-primary" id="btn-rule-save">Сохранить</button></div>
  </div>`);
  const container = document.getElementById('bot-list').parentElement;
  const old = document.getElementById('bot-rules-wrap');
  if (old) old.remove();
  box.id = 'bot-rules-wrap';
  container.appendChild(box);
  document.getElementById('btn-rule-add').onclick = () => addRuleRow();
  document.getElementById('btn-rule-save').onclick = async () => {
    const rows = [...document.querySelectorAll('.bot-rule-row')];
    const rules = rows.map(r => ({
      keyword: r.querySelector('.kw').value.trim(),
      reply: r.querySelector('.rp').value.trim(),
      enabled: true
    })).filter(r => r.keyword && r.reply);
    if (editingBot) await api('/api/bot/config', { name: editingBot.name, config: { rules } });
    const wrap = document.getElementById('bot-rules-wrap');
    if (wrap) wrap.remove();
    loadBots();
  };
  (existingRules && existingRules.length ? existingRules : [null]).forEach(r => addRuleRow(r));
}
function addRuleRow(rule) {
  const list = document.getElementById('bot-rule-list');
  const row = document.createElement('div');
  row.className = 'bot-rule-row';
  row.innerHTML = `
    <input class="kw" placeholder="Ключ. слово" value="${esc(rule && rule.keyword || '')}">
    <input class="rp" placeholder="Ответ бота" value="${esc(rule && rule.reply || '')}">
    <button class="bot-rm">✕</button>`;
  row.querySelector('.bot-rm').onclick = () => row.remove();
  list.appendChild(row);
}

async function createBot() {
  const name = $('bot-name').value.trim();
  const botToken = $('bot-token').value.trim();
  if (!name || !botToken) { $('bot-error').textContent = 'Введите имя и сгенерируйте токен'; return; }
  const r = await api('/api/bot/create', { name, token: botToken });
  if (!r.ok) { $('bot-error').textContent = r.data.error || 'Ошибка'; return; }
  $('bot-error').textContent = '';
  $('bot-name').value = ''; $('bot-token').value = '';
  await loadBots();
}

// ---------- Генерация токена по правилу: <цифры>:<буквы>@User#<n>_<имя> ----------
function genToken() {
  const name = $('bot-name').value.trim();
  const digits = String(Math.floor(1000000000 + Math.random() * 9000000000));
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')[Math.floor(Math.random()*26)] +
                  (Math.random()*1e15).toString(36).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);
  const num = Math.floor(Math.random() * 999) + 1;
  const safeName = (name || 'bot').replace(/[^A-Za-z0-9_\-]/g, '_');
  return `${digits}:${letters}@User#${num}_${safeName}`;
}

// ================== СОБЫТИЯ ==================
function bindStaticEvents() {
  // вкладки авторизации
  document.querySelectorAll('.auth-tab').forEach(t => t.onclick = () => {
    document.querySelectorAll('.auth-tab').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    const isLogin = t.dataset.tab === 'login';
    $('auth-submit').textContent = isLogin ? 'Войти' : 'Создать аккаунт';
    document.querySelectorAll('.reg-only').forEach(x => x.style.display = isLogin ? 'none' : 'inline');
  });

  $('auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('auth-name').value.trim();
    const password = $('auth-pass').value;
    const isLogin = document.querySelector('.auth-tab.active').dataset.tab === 'login';
    const body = { name, password };
    if (!isLogin) body.display_name = $('auth-display').value.trim();
    try {
      const res = await fetch('/api/' + (isLogin ? 'login' : 'register'), {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok) { $('auth-error').textContent = data.error; return; }
      token = data.token; userName = data.user.name;
      myColor = data.user.color || myColor;
      localStorage.setItem('token', token);
      localStorage.setItem('userName', userName);
      localStorage.setItem('userColor', myColor);
      $('auth-error').textContent = '';
      showApp();
    } catch(err) { $('auth-error').textContent = 'Ошибка сети'; }
  };

  // отправка
  $('btn-send').onclick = sendText;
  $('msg-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendText(); });

  // эмодзи/стикеры
  $('btn-emoji').onclick = () => togglePanel('emoji');
  $('btn-sticker').onclick = () => togglePanel('sticker');
  $('emoji-overlay').onclick = closePanels;

  // вложение
  $('file-input').onchange = (e) => { const f = e.target.files[0]; if (f) sendImage(f); e.target.value=''; };

  // статус
  $('btn-status-edit').onclick = openStatusModal;
  document.querySelectorAll('.status-opt').forEach(o => o.onclick = () => {
    document.querySelectorAll('.status-opt').forEach(x => x.classList.remove('sel'));
    o.classList.add('sel');
  });
  $('btn-status-save').onclick = saveStatus;
  $('btn-status-clear').onclick = () => { $('status-text').value=''; socket.emit('status', {status:'', status_type:'text', status_media:''}); $('status-modal').classList.add('hidden'); syncMyProfile(); };
  $('status-media').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      statusMediaData = { data: reader.result, kind: f.type.startsWith('video/') ? 'video' : 'image' };
      $('status-media-preview').innerHTML = f.type.startsWith('video/')
        ? `<video src="${reader.result}" controls></video>` : `<img src="${reader.result}">`;
    };
    reader.readAsDataURL(f);
  };

  // звонки
  $('btn-call').onclick = () => startCall(false);
  $('btn-video').onclick = () => startCall(true);
  $('call-hangup').onclick = hangup;
  $('call-toggle-mic').onclick = toggleMic;
  $('call-toggle-cam').onclick = toggleCam;
  $('call-toggle-screen').onclick = toggleScreen;
  $('call-toggle-board').onclick = openBoard;

  // доска
  board.init();
  $('board-close').onclick = closeBoard;
  document.querySelectorAll('.board-tool').forEach(b => b.onclick = () => {
    const t = b.dataset.tool;
    if (t === 'clear') { board.resize(); socket.emit('board:data', { room: board.room, kind: 'clear' }); return; }
    document.querySelectorAll('.board-tool').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    board.tool = t;
  });
  $('board-color').oninput = (e) => { board.color = e.target.value; document.querySelector('[data-tool="pen"]').classList.add('active'); document.querySelector('[data-tool="eraser"]').classList.remove('active'); };

  // поиск
  $('search-input').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    document.querySelectorAll('#user-list li').forEach(li => {
      li.style.display = li.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  });

  // профиль
  $('chat-head-user').onclick = () => {
    if (!selectedUser) return;
    const p = profiles[selectedUser] || {name: selectedUser, color:'#2ea7ff', status:'нет статуса'};
    $('pm-avatar').textContent = (displayName(p)[0]||'?').toUpperCase();
    $('pm-avatar').style.background = p.color;
    $('pm-name').textContent = displayName(p) + (p.is_bot ? ' 🤖' : '');
    $('pm-status').textContent = p.status || (p.is_bot ? 'бот всегда в сети' : 'нет статуса');
    $('pm-status-media').innerHTML = p.status_media ? (p.status_type === 'video' ? `<video src="${p.status_media}" controls></video>` : `<img src="${p.status_media}">`) : '';
    $('profile-modal').classList.remove('hidden');
  };
  $('btn-pm-close').onclick = () => $('profile-modal').classList.add('hidden');
  $('btn-pm-call').onclick = () => { $('profile-modal').classList.add('hidden'); startCall(true); };

  // выход
  $('btn-logout').onclick = logOut;

  // настройки
  $('btn-open-settings').onclick = openSettings;
  $('btn-settings-save').onclick = saveSettings;
  $('settings-close').onclick = () => $('settings-modal').classList.add('hidden');
  $('btn-color-random').onclick = () => {
    const pal = ['#e53935','#8e24aa','#1e88e5','#00897b','#f4511e','#d81b60','#5e35b1','#039be5','#26a69a','#ec407a'];
    $('set-color').value = pal[Math.floor(Math.random()*pal.length)];
  };

  // боты
  $('btn-bots').onclick = openBots;
  $('btn-bot-create').onclick = createBot;
  $('btn-token-gen').onclick = () => { $('bot-token').value = genToken(); };
  $('bots-close').onclick = () => { $('bots-modal').classList.add('hidden'); };
  $('btn-bot-clear') && ($('btn-bot-clear').onclick = () => { $('bot-error').textContent=''; });

  // закрытие модалок по клику на фон
  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); }));
  // панели
  $('msg-input').addEventListener('focus', closePanels);
}

function togglePanel(kind) {
  const emoji = $('emoji-panel');
  const sticker = $('sticker-panel');
  const overlay = $('emoji-overlay');
  if (kind === 'emoji') {
    const willShow = emoji.classList.contains('hidden');
    closePanels();
    if (willShow) { emoji.classList.remove('hidden'); overlay.classList.remove('hidden'); }
  } else {
    const willShow = sticker.classList.contains('hidden');
    closePanels();
    if (willShow) { sticker.classList.remove('hidden'); overlay.classList.remove('hidden'); }
  }
}

init();
