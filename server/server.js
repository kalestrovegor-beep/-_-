'use strict';

const path = require('path');
const fs = require('fs');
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

// ---------- Аутентификация ----------
const sessions = new Map(); // token -> userName

app.post('/api/register', (req, res) => {
  const { name, password } = req.body || {};
  if (!name || !password) return res.status(400).json({ error: 'Введите имя и пароль' });
  if (name.length > 24) return res.status(400).json({ error: 'Имя слишком длинное' });
  if (password.length < 4) return res.status(400).json({ error: 'Пароль минимум 4 символа' });
  if (dbm.getUserByName(name)) return res.status(409).json({ error: 'Имя уже занято' });

  const palette = ['#e53935', '#8e24aa', '#1e88e5', '#00897b', '#f4511e', '#d81b60', '#5e35b1', '#039be5'];
  const color = palette[Math.floor(Math.random() * palette.length)];
  const hash = bcrypt.hashSync(password, 10);
  const user = dbm.createUser({ name, password: hash, color });
  const token = issueToken(user.name);
  res.json({ token, user: dbm.getUserPublic(dbm.getUserByName(name)) });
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

function issueToken(name) {
  const token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  sessions.set(token, name);
  return token;
}

function userNameFromToken(token) {
  return token ? sessions.get(token) : null;
}

// ---------- Socket.IO (реальное время) ----------
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 1e8
});

const onlineNames = new Set();
const callState = { active: false, offer: null, caller: null, callee: null, peerId: null };

io.use((socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  const name = userNameFromToken(token);
  if (!name) return next(new Error('Не авторизован'));
  socket.data.name = name;
  const u = dbm.getUserByName(name);
  if (u && u.color) socket.data.color = u.color;
  next();
});

io.on('connection', (socket) => {
  const name = socket.data.name;
  onlineNames.add(name);

  // история + список пользователей
  socket.emit('history', dbm.getMessages(100));
  socket.emit('who', [...onlineNames]);
  socket.broadcast.emit('online', { name, value: true });

  socket.on('message', (data) => {
    const text = String(data.text || '').slice(0, 2000);
    const kind = String(data.kind || 'text');
    const media = String(data.media || '').slice(0, 8000000);
    const sticker = String(data.sticker || '').slice(0, 200);
    if (!text && !media && !sticker) return;
    const msg = dbm.insertMessage({ user_name: name, text, kind, media, sticker });
    io.emit('message', msg);
  });

  // статусы
  socket.on('status', (data) => {
    const status = String(data.status || '').slice(0, 140);
    const status_type = String(data.status_type || 'text');
    const status_media = String(data.status_media || '').slice(0, 8000000);
    const user = dbm.updateStatus({ name, status, status_type, status_media });
    io.emit('profile', dbm.getUserPublic(user));
  });

  // список юзеров по запросу
  socket.on('who', (cb) => { if (typeof cb === 'function') cb([...onlineNames]); });

  // ---------- Звонки (WebRTC-сигналинг, как в PlugNMeet) ----------
  socket.on('call', (data) => {
    if (callState.active) return socket.emit('call:busy');
    callState.active = true;
    callState.caller = name;
    callState.callee = data.to;
    callState.offer = data.offer;
    socket.to(data.to).emit('incoming', { from: name, offer: data.offer });
    socket.emit('call:started');
  });

  socket.on('call:accept', (data) => {
    if (!callState.active || callState.callee !== name) return;
    callState.peerId = socket.id;
    socket.to(callState.caller).emit('call:answer', { from: name, answer: data.answer });
  });

  socket.on('signal', (data) => {
    if (callState.peerId) socket.to(callState.peerId).emit('signal', data);
  });

  socket.on('call:bye', ({ reason, user }) => {
    if (callState.active) {
      io.to('room').emit('call:end', { reason, user });
      callState.active = false; callState.offer = null;
      callState.caller = null; callState.callee = null; callState.peerId = null;
    }
  });

  // ---------- Видеодоска (как в PlugNMeet) ----------
  socket.on('board:join', (room) => {
    socket.join(room);
  });
  socket.on('board:data', (data) => {
    socket.to(data.room || 'board').emit('board:data', data);
  });

  socket.on('disconnect', () => {
    onlineNames.delete(name);
    socket.broadcast.emit('online', { name, value: false });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log('');
  console.log('  МЕССЕНДЖЕР запущен!');
  console.log('  Открой в браузере: ' + url);
  console.log('');
});