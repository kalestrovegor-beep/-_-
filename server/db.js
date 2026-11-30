'use strict';

// Используем встроенный SQLite из Node.js (Node >= 22) — не нужен компилятор C++
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const dataDir = process.env.DATA_DIR || __dirname;
const dbFile = path.join(dataDir, 'chat.db');

const db = new DatabaseSync(dbFile);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    display_name TEXT DEFAULT '',
    status TEXT DEFAULT '',
    status_type TEXT DEFAULT 'text',
    status_media TEXT DEFAULT '',
    color TEXT DEFAULT '',
    is_bot INTEGER DEFAULT 0,
    owner TEXT DEFAULT '',
    bot_token TEXT DEFAULT '',
    bot_config TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_name TEXT NOT NULL,
    text TEXT NOT NULL,
    kind TEXT DEFAULT 'text',
    media TEXT DEFAULT '',
    sticker TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

// ---------- Миграция старых таблиц ----------
function ensureColumn(table, col, decl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(col)) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`); } catch (e) {}
  }
}
ensureColumn('users', 'display_name', "TEXT DEFAULT ''");
ensureColumn('users', 'is_bot', "INTEGER DEFAULT 0");
ensureColumn('users', 'owner', "TEXT DEFAULT ''");
ensureColumn('users', 'bot_token', "TEXT DEFAULT ''");
ensureColumn('users', 'bot_config', "TEXT DEFAULT ''");

// ---------- Пользователи ----------
function createUser({ name, password, color, display_name = '', is_bot = 0, owner = '', bot_token = '' }) {
  const info = db.prepare(
    'INSERT INTO users (name, password, color, display_name, is_bot, owner, bot_token) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(name, password, color, display_name, is_bot, owner, bot_token);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
}

function getUserByName(name) {
  return db.prepare('SELECT * FROM users WHERE name = ?').get(name);
}

function getUserByToken(token) {
  return db.prepare('SELECT * FROM users WHERE bot_token = ?').get(token);
}

function getAllUsersPublic() {
  return db.prepare('SELECT * FROM users').all().map(u => getUserPublic(u));
}

function updateUser(u) {
  db.prepare(
    'UPDATE users SET display_name=?, status=?, status_type=?, status_media=?, color=?, is_bot=?, owner=?, bot_token=?, bot_config=? WHERE id=?'
  ).run(u.display_name || '', u.status || '', u.status_type || 'text', u.status_media || '', u.color || '', u.is_bot || 0, u.owner || '', u.bot_token || '', u.bot_config || '', u.id);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
}

function updateStatus({ name, status, status_type, status_media, display_name }) {
  const u = getUserByName(name);
  if (!u) return null;
  if (status !== undefined) u.status = status;
  if (status_type !== undefined) u.status_type = status_type;
  if (status_media !== undefined) u.status_media = status_media;
  if (display_name !== undefined) u.display_name = display_name;
  return updateUser(u);
}

function getUserPublic(u) {
  if (!u) return null;
  return {
    name: u.name,
    display_name: u.display_name,
    status: u.status,
    status_type: u.status_type,
    status_media: u.status_media,
    color: u.color,
    is_bot: !!u.is_bot,
    owner: u.owner
  };
}

// ---------- Сообщения ----------
function insertMessage({ user_name, text, kind = 'text', media = '', sticker = '' }) {
  const info = db.prepare(
    'INSERT INTO messages (user_name, text, kind, media, sticker) VALUES (?, ?, ?, ?, ?)'
  ).run(user_name, text, kind, media, sticker);
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
}

function getMessages(limit = 100) {
  return db.prepare(
    'SELECT * FROM messages ORDER BY id DESC LIMIT ?'
  ).all(limit).reverse();
}

module.exports = {
  db,
  dbFile,
  insertMessage,
  getMessages,
  createUser,
  getUserByName,
  getUserByToken,
  getAllUsersPublic,
  updateStatus,
  updateUser,
  getUserPublic
};
