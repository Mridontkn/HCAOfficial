// Seeds the database with the original static team/roster data.
// Safe to run multiple times: only inserts teams that don't already exist.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

function run() {
  const seedPath = path.join(__dirname, 'seed.json');
  if (!fs.existsSync(seedPath)) {
    console.log('No seed.json found, skipping seed.');
    return;
  }
  const { TEAMS, ROSTERS } = JSON.parse(fs.readFileSync(seedPath, 'utf8'));

  const existing = db.prepare('SELECT COUNT(*) as c FROM teams').get().c;
  if (existing > 0) {
    console.log(`Teams table already has ${existing} rows, skipping seed.`);
    return;
  }

  const insertTeam = db.prepare(`
    INSERT INTO teams (id, city, name, color, conf, ovr, w, l, otl, pts, gd, lines_json, dpairs_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPlayer = db.prepare(`
    INSERT INTO players (id, team_id, name, pos, ovr, gp, g, a, pts_s, plusminus, shots, shot_pct, ppt, pim, hits, gw, gaa, svp, sa, s, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const t of TEAMS) {
    const roster = ROSTERS[t.id] || { lines: [], dpairs: [], players: [] };
    insertTeam.run(
      t.id, t.city, t.name, t.color, t.conf, t.ovr || 0,
      t.w || 0, t.l || 0, t.otl || 0, t.pts || 0, t.gd || 0,
      JSON.stringify(roster.lines || []),
      JSON.stringify(roster.dpairs || [])
    );
    for (const p of roster.players || []) {
      if (!p) continue; // skip malformed/null entries from the original static data
      insertPlayer.run(
        crypto.randomUUID(), t.id, p.name, p.pos, p.ovr || 0,
        p.gp || 0, p.g || 0, p.a || 0, p.pts_s || 0, p.plusminus || 0,
        p.shots || 0, p.shot_pct || 0, p.ppt || '0:00', p.pim || 0, p.hits || 0,
        p.gw || 0, p.gaa || 0, p.svp || 0, p.sa || 0, p.s || 0, p.note || null
      );
    }
  }

  console.log(`Seeded ${TEAMS.length} teams.`);

  // Bootstrap the initial admin from MASTER_KEY / ADMIN bootstrap env vars, if provided.
  const bootstrapName = process.env.BOOTSTRAP_ADMIN_NAME;
  const bootstrapPass = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (bootstrapName && bootstrapPass) {
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync(bootstrapPass, 10);
    db.prepare(`
      INSERT INTO commissioners (id, name, key_hash, role, created_at)
      VALUES (?, ?, ?, 'admin', ?)
      ON CONFLICT(name) DO UPDATE SET key_hash = excluded.key_hash, role = 'admin'
    `).run(crypto.randomUUID(), bootstrapName, hash, Date.now());
    console.log(`Bootstrapped admin account "${bootstrapName}" from env vars.`);
  } else {
    console.log('No BOOTSTRAP_ADMIN_NAME/BOOTSTRAP_ADMIN_PASSWORD set — use /api/admin/bootstrap with MASTER_KEY to create the first admin.');
  }
}

run();
