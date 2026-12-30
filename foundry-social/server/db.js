import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS accounts (
  brand TEXT PRIMARY KEY REFERENCES brands(id), ig_user_id TEXT NOT NULL, username TEXT NOT NULL,
  token TEXT NOT NULL, refreshed_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, brand TEXT NOT NULL REFERENCES brands(id), name TEXT NOT NULL,
  available INTEGER NOT NULL DEFAULT 0, link TEXT NOT NULL DEFAULT '', offer TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY, brand TEXT NOT NULL REFERENCES brands(id), product_id INTEGER REFERENCES products(id),
  note TEXT NOT NULL DEFAULT '', files TEXT NOT NULL DEFAULT '[]', ready INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY, brand TEXT NOT NULL REFERENCES brands(id), asset_id INTEGER NOT NULL REFERENCES assets(id),
  goal TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]', recommended INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '', caption TEXT NOT NULL DEFAULT '', hashtags TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'review', scheduled_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, approved_at INTEGER
);
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id), platform TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting', error TEXT NOT NULL DEFAULT '', container_id TEXT, external_id TEXT,
  permalink TEXT, posted_at INTEGER, retried_at INTEGER, UNIQUE(post_id, platform)
);
CREATE TABLE IF NOT EXISTS slots (
  id INTEGER PRIMARY KEY, brand TEXT NOT NULL REFERENCES brands(id), weekday INTEGER NOT NULL,
  time TEXT NOT NULL, goal TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

export function openDb(dataDir) {
  mkdirSync(join(dataDir, 'media'), { recursive: true, mode: 0o700 })
  mkdirSync(join(dataDir, 'renders'), { recursive: true, mode: 0o700 })
  const file = join(dataDir, 'social.db')
  const db = new DatabaseSync(file)
  chmodSync(file, 0o600) // holds the Instagram token
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  db.exec(SCHEMA)

  if (!db.prepare('SELECT 1 FROM brands').get()) {
    const brand = db.prepare('INSERT INTO brands (id, name) VALUES (?, ?)')
    brand.run('obsidian', 'Obsidian Foundry')
    brand.run('ferrule', 'Ferrule Co.')
    const slot = db.prepare('INSERT INTO slots (brand, weekday, time, goal) VALUES (?, ?, ?, ?)')
    slot.run('obsidian', 2, '18:00', 'awareness')
    slot.run('obsidian', 4, '18:00', 'product')
    slot.run('obsidian', 6, '11:00', 'sales')
  }
  if (!getSetting(db, 'secret')) setSetting(db, 'secret', randomBytes(32).toString('hex'))
  return db
}

export const getSetting = (db, key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value
export const setSetting = (db, key, value) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value))

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

const parsePost = row => row && ({ ...row, options: JSON.parse(row.options), hashtags: JSON.parse(row.hashtags) })
const parseAsset = row => row && ({ ...row, files: JSON.parse(row.files) })

export const getPost = (db, id) => parsePost(db.prepare('SELECT * FROM posts WHERE id = ?').get(id))
export const listPosts = db =>
  db.prepare("SELECT * FROM posts WHERE status != 'rejected' ORDER BY scheduled_at").all().map(parsePost)
export const getAsset = (db, id) => parseAsset(db.prepare('SELECT * FROM assets WHERE id = ?').get(id))
export const listAssets = db =>
  db.prepare('SELECT * FROM assets WHERE ready = 1 ORDER BY created_at DESC, id DESC').all().map(parseAsset)
export const getProduct = (db, id) => (id ? db.prepare('SELECT * FROM products WHERE id = ?').get(id) : undefined)
export const getBrand = (db, id) => db.prepare('SELECT * FROM brands WHERE id = ?').get(id)
