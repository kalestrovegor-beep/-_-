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
    status TEXT DEFAULT '',
    status_type TEXT DEFAULT 'text',
    status_media TEXT DEFAULT '',
    color TEXT DEFAULT '',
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

  CREATE TABLE IF NOT EXISTS cache (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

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

function createUser({ name, password, color }) {
  const info = db.prepare(
    'INSERT INTO users (name, password, color) VALUES (?, ?, ?)'
  ).run(name, password, color);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
}

function getUserByName(name) {
  return db.prepare('SELECT * FROM users WHERE name = ?').get(name);
}

function updateStatus({ name, status, status_type, status_media }) {
  db.prepare(
    'UPDATE users SET status = ?, status_type = ?, status_media = ? WHERE name = ?'
  ).run(status, status_type, status_media, name);
  return getUserByName(name);
}

function getUserPublic(u) {
  if (!u) return null;
  return {
    name: u.name,
    status: u.status,
    status_type: u.status_type,
    status_media: u.status_media,
    color: u.color
  };
}

module.exports = {
  db,
  insertMessage,
  getMessages,
  createUser,
  getUserByName,
  updateStatus,
  getUserPublic,
  dbFile
};