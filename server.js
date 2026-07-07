require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const db = require('./data/db');

const PORT = process.env.PORT || 3000;
const rootDir = __dirname;

const app = express();
app.use(express.json());
app.use(
  session({
    name: 'hca.sid',
    secret: process.env.SESSION_SECRET || 'change-me-in-.env',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      // In production behind HTTPS, set SESSION_SECURE_COOKIE=true in .env
      secure: process.env.SESSION_SECURE_COOKIE === 'true',
      maxAge: 1000 * 60 * 60 * 12, // 12 hours
    },
  })
);

// ---------- helpers ----------
function requireAdmin(req, res, next) {
  if (req.session && req.session.admin) return next();
  return res.status(401).json({ error: 'Not authenticated' });
}

function teamOut(row) {
  return {
    id: row.id, city: row.city, name: row.name, color: row.color, conf: row.conf,
    ovr: row.ovr, w: row.w, l: row.l, otl: row.otl, pts: row.pts, gd: row.gd,
  };
}

function playerOut(row) {
  return {
    id: row.id, team_id: row.team_id, name: row.name, pos: row.pos, ovr: row.ovr,
    gp: row.gp, g: row.g, a: row.a, pts_s: row.pts_s, plusminus: row.plusminus,
    shots: row.shots, shot_pct: row.shot_pct, ppt: row.ppt, pim: row.pim, hits: row.hits,
    gw: row.gw, gaa: row.gaa, svp: row.svp, sa: row.sa, s: row.s, note: row.note,
  };
}

// ---------- public read APIs ----------
app.get('/api/teams', (req, res) => {
  const teams = db.prepare('SELECT * FROM teams').all().map(teamOut);
  res.json({ season: 'Season 15', teams });
});

app.get('/api/standings', (req, res) => {
  const teams = db.prepare('SELECT * FROM teams').all().map(teamOut);
  res.json({ season: 'Season 15', teams });
});

app.get('/api/teams/:id', (req, res) => {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id);
  if (!team) return res.status(404).json({ error: 'Team not found' });
  const players = db.prepare('SELECT * FROM players WHERE team_id = ?').all(req.params.id).map(playerOut);
  res.json({
    team: teamOut(team),
    lines: JSON.parse(team.lines_json || '[]'),
    dpairs: JSON.parse(team.dpairs_json || '[]'),
    players,
  });
});

app.get('/api/rosters', (req, res) => {
  const teams = db.prepare('SELECT * FROM teams').all();
  const out = {};
  for (const team of teams) {
    const players = db.prepare('SELECT * FROM players WHERE team_id = ?').all(team.id).map(playerOut);
    out[team.id] = {
      lines: JSON.parse(team.lines_json || '[]'),
      dpairs: JSON.parse(team.dpairs_json || '[]'),
      players,
    };
  }
  res.json(out);
});

// ---------- auth ----------
app.post('/api/admin/login', (req, res) => {
  const { name, password } = req.body || {};
  if (!name || !password) return res.status(400).json({ error: 'name and password are required' });

  const admin = db.prepare('SELECT * FROM commissioners WHERE name = ?').get(name);
  if (!admin || !bcrypt.compareSync(password, admin.key_hash)) {
    return res.status(401).json({ error: 'Invalid name or password' });
  }

  req.session.admin = { id: admin.id, name: admin.name, role: admin.role };
  res.json({ ok: true, admin: req.session.admin });
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/admin/me', (req, res) => {
  res.json({ admin: (req.session && req.session.admin) || null });
});

// One-time (or repeatable) bootstrap for creating admin accounts using the MASTER_KEY
// from .env. This is how you create your first login, and any login after that, without
// needing direct database access.
app.post('/api/admin/bootstrap', (req, res) => {
  const { masterKey, name, password } = req.body || {};
  const configuredKey = process.env.MASTER_KEY;

  if (!configuredKey) {
    return res.status(400).json({ error: 'MASTER_KEY is not configured on the server' });
  }
  if (masterKey !== configuredKey) {
    return res.status(403).json({ error: 'Invalid master key' });
  }
  if (!name || !password) {
    return res.status(400).json({ error: 'name and password are required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'password must be at least 8 characters' });
  }

  const hash = bcrypt.hashSync(password, 10);
  db.prepare(`
    INSERT INTO commissioners (id, name, key_hash, role, created_at)
    VALUES (?, ?, ?, 'admin', ?)
    ON CONFLICT(name) DO UPDATE SET key_hash = excluded.key_hash, role = 'admin'
  `).run(crypto.randomUUID(), name, hash, Date.now());

  res.json({ ok: true, name });
});

// Logged-in admins can create additional admin/commissioner accounts.
app.post('/api/admin/commissioners', requireAdmin, (req, res) => {
  const { name, password, role } = req.body || {};
  if (!name || !password) return res.status(400).json({ error: 'name and password are required' });
  if (password.length < 8) return res.status(400).json({ error: 'password must be at least 8 characters' });

  const hash = bcrypt.hashSync(password, 10);
  try {
    db.prepare(`
      INSERT INTO commissioners (id, name, key_hash, role, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), name, hash, role === 'commissioner' ? 'commissioner' : 'admin', Date.now());
  } catch (e) {
    return res.status(409).json({ error: 'An account with that name already exists' });
  }
  res.json({ ok: true, name });
});

// ---------- admin-only write APIs ----------
app.put('/api/teams/:id', requireAdmin, (req, res) => {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id);
  if (!team) return res.status(404).json({ error: 'Team not found' });

  const fields = ['city', 'name', 'color', 'conf', 'ovr', 'w', 'l', 'otl', 'pts', 'gd'];
  const updates = {};
  for (const f of fields) {
    if (req.body[f] !== undefined) updates[f] = req.body[f];
  }
  const setClause = Object.keys(updates).map((f) => `${f} = @${f}`).join(', ');
  if (!setClause) return res.status(400).json({ error: 'No valid fields provided' });

  db.prepare(`UPDATE teams SET ${setClause} WHERE id = @id`).run({ ...updates, id: req.params.id });
  const updated = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id);
  res.json({ ok: true, team: teamOut(updated) });
});

app.put('/api/players/:id', requireAdmin, (req, res) => {
  const player = db.prepare('SELECT * FROM players WHERE id = ?').get(req.params.id);
  if (!player) return res.status(404).json({ error: 'Player not found' });

  const fields = [
    'name', 'pos', 'ovr', 'gp', 'g', 'a', 'pts_s', 'plusminus', 'shots', 'shot_pct',
    'ppt', 'pim', 'hits', 'gw', 'gaa', 'svp', 'sa', 's', 'note',
  ];
  const updates = {};
  for (const f of fields) {
    if (req.body[f] !== undefined) updates[f] = req.body[f];
  }
  const setClause = Object.keys(updates).map((f) => `${f} = @${f}`).join(', ');
  if (!setClause) return res.status(400).json({ error: 'No valid fields provided' });

  db.prepare(`UPDATE players SET ${setClause} WHERE id = @id`).run({ ...updates, id: req.params.id });
  const updated = db.prepare('SELECT * FROM players WHERE id = ?').get(req.params.id);
  res.json({ ok: true, player: playerOut(updated) });
});

app.post('/api/teams/:id/players', requireAdmin, (req, res) => {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id);
  if (!team) return res.status(404).json({ error: 'Team not found' });
  const { name, pos } = req.body || {};
  if (!name || !pos) return res.status(400).json({ error: 'name and pos are required' });

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO players (id, team_id, name, pos, ovr, gp, g, a, pts_s, plusminus, shots, shot_pct, ppt, pim, hits, gw, gaa, svp, sa, s, note)
    VALUES (@id, @team_id, @name, @pos, @ovr, 0, 0, 0, 0, 0, 0, 0, '0:00', 0, 0, 0, 0, 0, 0, 0, NULL)
  `).run({ id, team_id: req.params.id, name, pos, ovr: req.body.ovr || 0 });

  const created = db.prepare('SELECT * FROM players WHERE id = ?').get(id);
  res.json({ ok: true, player: playerOut(created) });
});

app.delete('/api/players/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM players WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'hca-backend' });
});

// ---------- static site ----------
app.use(express.static(rootDir, { index: false }));

app.get('/', (req, res) => {
  res.sendFile(path.join(rootDir, 'index.html'));
});

app.get('/*splat', (req, res) => {
  res.sendFile(path.join(rootDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`HCA backend running at http://localhost:${PORT}`);
});
