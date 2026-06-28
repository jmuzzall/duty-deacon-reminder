const initSqlJs = require('sql.js');
const bcryptjs = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(__dirname, 'data', 'deacon.db');

let db = null;
let inTransaction = false;

const INITIAL_DEACONS = [
  { name: 'Chris Cathcart', email: 'cathcart_chris@yahoo.com' },
  { name: 'Robin Renken', email: 'robinrnkn@gmail.com' },
  { name: 'Emanuele Tosi', email: 'emanueletosi@yahoo.com' },
  { name: 'Peter Trueman', email: 'trueman.peter@gmail.com' },
  { name: 'Cabell Hobbs', email: 'cabell@complianceconsultingva.com' },
  { name: 'Jeff Witkop', email: 'eliflyer@verizon.net' },
  { name: 'Phil Eskeland', email: 'peskeland@cox.net' },
  { name: 'Ken Janetsky', email: 'kdjanetsky@gmail.com' },
  { name: 'Diego Ruiz', email: 'dtruiz.dc@gmail.com' },
  { name: 'Jamie Arvey', email: 'james.e.arvey@gmail.com' },
  { name: 'Don Brown', email: 'donbrown9@gmail.com' },
  { name: 'Ian Howe', email: 'ihowe159@gmail.com' },
  { name: 'Paul Hildreth', email: 'hildreth.paul@gmail.com' }
];

const INITIAL_SCHEDULE = [
  { date: '2026-06-07', deacon1: 'Chris Cathcart', deacon2: 'Robin Renken' },
  { date: '2026-06-14', deacon1: 'Emanuele Tosi', deacon2: 'Peter Trueman' },
  { date: '2026-06-21', deacon1: 'Cabell Hobbs', deacon2: 'Jeff Witkop' },
  { date: '2026-06-28', deacon1: 'Phil Eskeland', deacon2: 'Ken Janetsky' },
  { date: '2026-07-05', deacon1: 'Diego Ruiz', deacon2: 'Jamie Arvey' },
  { date: '2026-07-12', deacon1: 'Peter Trueman', deacon2: 'Don Brown' },
  { date: '2026-07-19', deacon1: 'Ian Howe', deacon2: 'Paul Hildreth' },
  { date: '2026-07-26', deacon1: 'Jamie Arvey', deacon2: 'Phil Eskeland' }
];

const DEFAULT_EMAIL_BODY = `Please plan to arrive at the church by 9:15 AM. If you are unable to serve on your assigned date, please arrange a substitute and notify the church office.

Thank you for your service to McLean Presbyterian Church.`;

async function initialize() {
  const SQL = await initSqlJs();

  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run('PRAGMA foreign_keys = ON');

  db.run(`CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    email_subject TEXT DEFAULT 'Duty Deacon Reminder',
    email_body TEXT DEFAULT '',
    sending_enabled INTEGER DEFAULT 1,
    reminder_day TEXT DEFAULT 'thursday',
    reminder_hour INTEGER DEFAULT 14,
    cc_emails TEXT DEFAULT 'jim.muzzall@gmail.com,ashley@mcleanpres.org,jvogan@mcleanpres.org'
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS deacons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS schedule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_date TEXT NOT NULL UNIQUE,
    deacon1_id INTEGER NOT NULL,
    deacon2_id INTEGER NOT NULL,
    reminder_sent INTEGER DEFAULT 0,
    FOREIGN KEY (deacon1_id) REFERENCES deacons(id),
    FOREIGN KEY (deacon2_id) REFERENCES deacons(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS admin_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    token TEXT UNIQUE NOT NULL,
    expires_at TEXT NOT NULL,
    used INTEGER DEFAULT 0,
    invited_by INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (invited_by) REFERENCES admins(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS reminder_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    schedule_id INTEGER NOT NULL,
    sent_at TEXT DEFAULT (datetime('now')),
    recipient_emails TEXT,
    FOREIGN KEY (schedule_id) REFERENCES schedule(id) ON DELETE CASCADE
  )`);

  const settings = queryOne('SELECT * FROM settings WHERE id = 1');
  if (!settings) {
    run(`INSERT INTO settings (id, email_subject, email_body, sending_enabled, reminder_day, reminder_hour, cc_emails)
         VALUES (1, 'Duty Deacon Reminder', ?, 1, 'thursday', 14, 'jim.muzzall@gmail.com,ashley@mcleanpres.org,jvogan@mcleanpres.org')`,
      [DEFAULT_EMAIL_BODY]);
  }

  const anyAdmin = queryOne('SELECT id FROM admins LIMIT 1');
  if (!anyAdmin) {
    const hash = bcryptjs.hashSync('admin123', 10);
    run('INSERT INTO admins (email, password_hash) VALUES (?, ?)', ['jim.muzzall@gmail.com', hash]);
    console.log('Default admin created: jim.muzzall@gmail.com / admin123');
  }

  const anyDeacon = queryOne('SELECT id FROM deacons LIMIT 1');
  if (!anyDeacon) {
    console.log('Seeding initial deacon and schedule data from spreadsheet...');
    for (const d of INITIAL_DEACONS) {
      run('INSERT INTO deacons (name, email) VALUES (?, ?)', [d.name, d.email]);
    }
    for (const s of INITIAL_SCHEDULE) {
      const d1 = queryOne('SELECT id FROM deacons WHERE name = ?', [s.deacon1]);
      const d2 = queryOne('SELECT id FROM deacons WHERE name = ?', [s.deacon2]);
      if (d1 && d2) {
        run('INSERT INTO schedule (service_date, deacon1_id, deacon2_id) VALUES (?, ?, ?)',
          [s.date, d1.id, d2.id]);
      }
    }
    console.log(`Seeded ${INITIAL_DEACONS.length} deacons and ${INITIAL_SCHEDULE.length} schedule entries.`);
  }

  save();
}

function save() {
  if (!db) return;
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function run(sql, params = []) {
  db.run(sql, params);
  const changes = db.getRowsModified();
  const lastId = queryOne('SELECT last_insert_rowid() as id');
  if (!inTransaction) save();
  return { changes, lastInsertRowid: lastId ? lastId.id : 0 };
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  const results = [];
  while (stmt.step()) results.push(stmt.getAsObject());
  stmt.free();
  return results;
}

function queryOne(sql, params = []) {
  const results = queryAll(sql, params);
  return results.length > 0 ? results[0] : undefined;
}

function transaction(fn) {
  inTransaction = true;
  db.run('BEGIN TRANSACTION');
  try {
    fn();
    db.run('COMMIT');
    save();
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  } finally {
    inTransaction = false;
  }
}

module.exports = { initialize, run, queryAll, queryOne, transaction, save };
