'use strict';

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');

const dbm = require('./db');

const app = express();
const server = http.createServer(app);
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir, { maxAge: '1h' }));
app.use(express.json({ limit: '25mb' }));

// ================== АУТЕНТИФИКАЦИЯ ==================
const sessions = new Map(); // token -> userName

function issueToken(name) {
  const t = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  sessions.set(t, name);
  return t;
}
function userNameFromToken(token) {
  return token ? sessions.get(token) : null;
}

app.post('/api/register', (req, res) => {
  const { name, password, display_name } = req.body || {};
  if (!name || !password) return res.status(400).json({ error: 'Введите имя и пароль' });
  if (name.length > 24) return res.status(400).json({ error: 'Имя слишком длинное' });
  if (!/^[A-Za-z0-9_\-\.]+$/.test(name)) return res.status(400).json({ error: 'В имени разрешены только буквы латиницы, цифры, _ - .' });
  if (password.length < 4) return res.status(400).json({ error: 'Пароль минимум 4 символа' });
  if (dbm.getUserByName(name)) return res.status(409).json({ error: 'Имя уже занято' });

  const palette = ['#e53935', '#8e24aa', '#1e88e5', '#00897b', '#f4511e', '#d81b60', '#5e35b1', '#039be5'];
  const color = palette[Math.floor(Math.random() * palette.length)];
  const hash = bcrypt.hashSync(password, 10);
  const user = dbm.createUser({ name, password: hash, color, display_name: display_name || '' });
  const token = issueToken(user.name);
  res.json({ token, user: dbm.getUserPublic(dbm.getUserByName(user.name)) });
});

app.post('/api/login', (req, res) => {
  const { name, password } = req.body || {};
  const user = dbm.getUserByName(name);
  if (!user || !bcrypt.compareSync(password || '', user.password)) {
    return res.status(401).json({ error: 'Неверное имя или пароль' });
  }
  const token = issueToken(user.name);
  res.json({ token, user: dbm.getUserPublic(dbm.getUserByName(user.name)) });
});

// ---------- Настройки профиля ----------
app.post('/api/profile', (req, res) => {
  const name = userNameFromToken(req.headers.authorization && req.headers.authorization.replace('Bearer ', ''));
  if (!name) return res.status(401).json({ error: 'Не авторизован' });
  const u = dbm.getUserByName(name);
  if (!u) return res.status(404).json({ error: 'Пользователь не найден' });
  const { display_name, status, status_type, status_media, color } = req.body || {};
  if (display_name !== undefined) u.display_name = String(display_name).slice(0, 40);
  if (status !== undefined) u.status = String(status).slice(0, 140);
  if (status_type !== undefined) u.status_type = String(status_type);
  if (status_media !== undefined) u.status_media = String(status_media);
  if (color !== undefined && /^#[0-9a-fA-F]{6}$/.test(color)) u.color = color;
  const updated = dbm.updateUser(u);
  broadcastProfile(updated);
  res.json(dbm.getUserPublic(updated));
});

// отправить обновлённый профиль всем
let ioRef = null;
function broadcastProfile(user) {
  if (ioRef) ioRef.emit('profile', dbm.getUserPublic(user));
}

// ---------- БОТЫ ----------
// Создать бота: владелец указывает имя и токен
app.post('/api/bot/create', (req, res) => {
  const owner = userNameFromToken((req.headers.authorization || '').replace('Bearer ', ''));
  if (!owner) return res.status(401).json({ error: 'Войдите, чтобы создать бота' });
  const { name, token } = req.body || {};
  if (!name || !token) return res.status(400).json({ error: 'Нужно имя бота и токен' });
  if (!/^[A-Za-z0-9_\-\.]+$/.test(name)) return res.status(400).json({ error: 'Имя бота только латиница, цифры, _ - .' });
  if (dbm.getUserByName(name)) return res.status(409).json({ error: 'Имя уже занято' });
  if (dbm.getUserByToken(token)) return res.status(409).json({ error: 'Этот токен уже используется' });

  // зависимость основного пользователя от бота: забираем цвет случайно
  const palette = ['#26a69a', '#29b6f6', '#ec407a', '#ff7043', '#9ccc65', '#ab47bc'];
  const color = palette[Math.floor(Math.random() * palette.length)];
  const bot = dbm.createUser({ name, password: 'bot_' + token.slice(0, 8), color, display_name: name, is_bot: 1, owner, bot_token: token });
  const pub = dbm.getUserPublic(dbm.getUserByName(bot.name));
  if (ioRef) ioRef.emit('bot:update', pub);
  res.json({ ok: true, bot: pub });
});

// Управление ботом — endpoint, к которому бот шлёт сообщения по токену
app.post('/api/bot/message', (req, res) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const bot = dbm.getUserByToken(token);
  if (!bot) return res.status(401).json({ error: 'Неверный токен бота' });
  const { text } = req.body || {};
  if (!text) return res.status(400).json({ error: 'Нет текста' });
  const msg = dbm.insertMessage({ user_name: bot.name, text: String(text).slice(0, 2000) });
  if (ioRef) ioRef.emit('message', msg);
  res.json({ ok: true });
});

// Список ботов владельца
app.get('/api/bot/list', (req, res) => {
  const owner = userNameFromToken((req.headers.authorization || '').replace('Bearer ', ''));
  if (!owner) return res.status(401).json({ error: 'Войдите' });
  const bots = dbm.getAllUsersPublic().filter(u => u.is_bot && u.owner === owner);
  res.json(bots);
});

// Настроить автоповедение бота (JSON: {auto: [...]})
app.post('/api/bot/config', (req, res) => {
  const owner = userNameFromToken((req.headers.authorization || '').replace('Bearer ', ''));
  if (!owner) return res.status(401).json({ error: 'Войдите' });
  const { name, config } = req.body || {};
  const bot = dbm.getUserByName(name);
  if (!bot || !bot.is_bot || bot.owner !== owner) return res.status(404).json({ error: 'Бот не найден' });
  bot.bot_config = JSON.stringify(config || {});
  dbm.updateUser(bot);
  res.json({ ok: true });
});

// Удалить бота
app.post('/api/bot/delete', (req, res) => {
  const owner = userNameFromToken((req.headers.authorization || '').replace('Bearer ', ''));
  if (!owner) return res.status(401).json({ error: 'Войдите' });
  const { name } = req.body || {};
  const bot = dbm.getUserByName(name);
  if (!bot || !bot.is_bot || bot.owner !== owner) return res.status(404).json({ error: 'Бот не найден' });
  dbm.db.prepare('DELETE FROM users WHERE id=?').run(bot.id);
  if (ioRef) ioRef.emit('bot:removed', name);
  res.json({ ok: true });
});

// ================== SOCKET.IO ==================
const io = new Server(server, { cors: { origin: '*' }, maxHttpBufferSize: 1e8 });
ioRef = io;

// room для каждого пользователя по имени
const nameRooms = new Map(); // name -> socketId (последний)

io.use((socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  const name = userNameFromToken(token);
  if (!name) return next(new Error('Не авторизован'));
  socket.data.name = name;
  next();
});

io.on('connection', (socket) => {
  const name = socket.data.name;

  // привязываем текущий socket к комнате по имени + записываем на карту
  socket.join('user:' + name);
  nameRooms.set(name, socket.id);

  const all = dbm.getAllUsersPublic();
  const onlineNames = getOnline();
  socket.emit('history', dbm.getMessages(100));
  socket.emit('who', { online: onlineNames, all });
  socket.broadcast.emit('online', { name, value: true });

  function getOnline() {
    return [...nameRooms.keys()];
  }

  // ---------- сообщения ----------
  socket.on('message', (data) => {
    const text = String(data.text || '').slice(0, 2000);
    const kind = String(data.kind || 'text');
    const media = String(data.media || '').slice(0, 8000000);
    const sticker = String(data.sticker || '').slice(0, 200);
    if (!text && !media && !sticker) return;
    const msg = dbm.insertMessage({ user_name: name, text, kind, media, sticker });
    io.emit('message', msg);

    // --- Автоповедение ботов ---
    setTimeout(() => triggerBots(text), 400);
  });

  function triggerBots(text) {
    const lower = (text || '').toLowerCase();
    const bots = dbm.getAllUsersPublic().filter(b => b.is_bot);
    bots.forEach(b => {
      const cfg = {};
      try { Object.assign(cfg, JSON.parse(dbm.getUserByName(b.name).bot_config || '{}')); } catch (e) {}
      const rules = (cfg.rules || []).filter(r => r.enabled !== false);
      for (const r of rules) {
        const key = String(r.keyword || '').toLowerCase();
        if (key && (lower === key || lower.includes(key))) {
          const reply = String(r.reply || '').slice(0, 2000);
          if (reply) {
            const m = dbm.insertMessage({ user_name: b.name, text: reply });
            io.emit('message', m);
            break;
          }
        }
      }
    });
  }

  socket.on('status', (data) => {
    const status = String(data.status || '').slice(0, 140);
    const status_type = String(data.status_type || 'text');
    const status_media = String(data.status_media || '').slice(0, 8000000);
    const user = dbm.updateStatus({ name, status, status_type, status_media });
    broadcastProfile(user);
  });

  socket.on('who', (cb) => {
    if (typeof cb === 'function') cb({ online: getOnline(), all: dbm.getAllUsersPublic() });
  });

  // ---------- ЗВОНКИ (WebRTC, маршрутизация по имени, несколько звонков сразу) ----------
  socket.on('call', (data) => {
    const targetId = nameRooms.get(data.to);
    if (!targetId) return socket.emit('call:busy', { error: 'Пользователь не в сети' });
    const targetSocket = io.sockets.sockets.get(targetId);
    if (!targetSocket) return socket.emit('call:busy', { error: 'Пользователь не в сети' });
    // помечаем состояние звонка на обоих сокетах
    socket.data.callPeer = data.to;
    targetSocket.data.callPeer = name;
    targetSocket.emit('incoming', { from: name, offer: data.offer });
    socket.emit('call:started', { to: data.to });
  });

  socket.on('call:accept', (data) => {
    const callerName = socket.data.callPeer;
    if (!callerName) return;
    const targetId = nameRooms.get(callerName);
    const targetSocket = targetId && io.sockets.sockets.get(targetId);
    if (targetSocket) targetSocket.emit('call:answer', { from: name, answer: data.answer, peerId: socket.id });
  });

  socket.on('signal', (data) => {
    // data.to - имя, либо data.peerId - socketId
    let target = data.peerId;
    if (!target && data.to) target = nameRooms.get(data.to);
    if (!target) target = socket.data.callPeer && nameRooms.get(socket.data.callPeer);
    if (target) {
      const s = io.sockets.sockets.get(target);
      if (s) s.emit('signal', data);
    }
  });

  socket.on('call:bye', () => {
    const peer = socket.data.callPeer;
    if (peer) {
      const pid = nameRooms.get(peer);
      const ps = pid && io.sockets.sockets.get(pid);
      if (ps) { ps.emit('call:end', { from: name }); ps.data.callPeer = null; }
      socket.data.callPeer = null;
    }
  });

  // ---------- ВИДЕОДОСКА (по комнате звонка) ----------
  socket.on('board:join', (room) => socket.join('board:' + room));
  socket.on('board:data', (data) => {
    const room = data.room || 'main';
    socket.to('board:' + room).emit('board:data', data);
  });

  socket.on('disconnect', () => {
    if (nameRooms.get(name) === socket.id) nameRooms.delete(name);
    socket.broadcast.emit('online', { name, value: false });
    const peer = socket.data.callPeer;
    if (peer) {
      const pid = nameRooms.get(peer);
      const ps = pid && io.sockets.sockets.get(pid);
      if (ps) { ps.emit('call:end', { from: name }); ps.data.callPeer = null; }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('\n  МЕССЕНДЖЕР запущен!');
  console.log('  Открой в браузере: http://localhost:' + PORT + '\n');
});
