// Database layer built on Node's built-in node:sqlite (no native compile step required).
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const DB_PATH = process.env.DATABASE_PATH
  ? path.resolve(__dirname, '..', process.env.DATABASE_PATH)
  : path.join(__dirname, '..', 'hca.db');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS commissioners (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE,
  key_hash TEXT NOT NULL,
  role TEXT DEFAULT 'commissioner',
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  city TEXT,
  name TEXT,
  color TEXT,
  conf TEXT,
  ovr INTEGER DEFAULT 0,
  w INTEGER DEFAULT 0,
  l INTEGER DEFAULT 0,
  otl INTEGER DEFAULT 0,
  pts INTEGER DEFAULT 0,
  gd INTEGER DEFAULT 0,
  lines_json TEXT DEFAULT '[]',
  dpairs_json TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  team_id TEXT,
  name TEXT,
  pos TEXT,
  ovr INTEGER DEFAULT 0,
  gp INTEGER DEFAULT 0,
  g INTEGER DEFAULT 0,
  a INTEGER DEFAULT 0,
  pts_s INTEGER DEFAULT 0,
  plusminus INTEGER DEFAULT 0,
  shots INTEGER DEFAULT 0,
  shot_pct REAL DEFAULT 0,
  ppt TEXT DEFAULT '0:00',
  pim INTEGER DEFAULT 0,
  hits INTEGER DEFAULT 0,
  gw INTEGER DEFAULT 0,
  gaa REAL DEFAULT 0,
  svp REAL DEFAULT 0,
  sa INTEGER DEFAULT 0,
  s INTEGER DEFAULT 0,
  note TEXT,
  FOREIGN KEY(team_id) REFERENCES teams(id)
);
`);

// Ensure a unique index on commissioners.name exists even if the table pre-dates this schema
// (older copies of hca.db created the table without a UNIQUE constraint).
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_commissioners_name ON commissioners(name);');

module.exports = db;
