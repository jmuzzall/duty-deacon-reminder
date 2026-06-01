const express = require('express');
const router = express.Router();
const bcryptjs = require('bcryptjs');
const db = require('../db');
const mailer = require('../services/mailer');

function requireAdmin(req, res, next) {
  if (!req.session.admin) return res.redirect('/admin/login');
  next();
}

// ── Auth ────────────────────────────────────────────────────────────────────

router.get('/login', (req, res) => {
  if (req.session.admin) return res.redirect('/admin/dashboard');
  res.render('login', { error: null });
});

router.post('/login', (req, res) => {
  const { email, password } = req.body;
  const admin = db.queryOne('SELECT * FROM admins WHERE email = ?', [email]);
  if (!admin || !bcryptjs.compareSync(password, admin.password_hash)) {
    return res.render('login', { error: 'Invalid email or password' });
  }
  req.session.admin = { id: admin.id, email: admin.email };
  res.redirect('/admin/dashboard');
});

router.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/admin/login');
});

// ── Dashboard ───────────────────────────────────────────────────────────────

router.get('/dashboard', requireAdmin, (req, res) => {
  const settings = db.queryOne('SELECT * FROM settings WHERE id = 1');
  const schedule = db.queryAll(`
    SELECT s.*, d1.name as deacon1_name, d1.email as deacon1_email,
           d2.name as deacon2_name, d2.email as deacon2_email
    FROM schedule s
    JOIN deacons d1 ON s.deacon1_id = d1.id
    JOIN deacons d2 ON s.deacon2_id = d2.id
    ORDER BY s.service_date ASC
  `);
  const deaconCount = db.queryOne('SELECT COUNT(*) as count FROM deacons').count;
  const now = new Date();
  const nextEntry = schedule.find(s => new Date(s.service_date + 'T00:00:00') >= now);
  const recentLogs = db.queryAll(`
    SELECT rl.*, s.service_date
    FROM reminder_log rl
    JOIN schedule s ON rl.schedule_id = s.id
    ORDER BY rl.sent_at DESC LIMIT 5
  `);
  res.render('dashboard', { settings, schedule, deaconCount, nextEntry, recentLogs });
});

// ── Schedule ────────────────────────────────────────────────────────────────

router.get('/schedule', requireAdmin, (req, res) => {
  const schedule = db.queryAll(`
    SELECT s.*, d1.name as deacon1_name, d1.email as deacon1_email, d1.id as d1_id,
           d2.name as deacon2_name, d2.email as deacon2_email, d2.id as d2_id
    FROM schedule s
    JOIN deacons d1 ON s.deacon1_id = d1.id
    JOIN deacons d2 ON s.deacon2_id = d2.id
    ORDER BY s.service_date ASC
  `);
  const deacons = db.queryAll('SELECT * FROM deacons ORDER BY name ASC');
  res.render('schedule', { schedule, deacons, success: req.query.success || null, error: req.query.error || null });
});

router.post('/schedule/add', requireAdmin, (req, res) => {
  const { service_date, deacon1_id, deacon2_id } = req.body;
  if (!service_date || !deacon1_id || !deacon2_id) {
    return res.redirect('/admin/schedule?error=All fields are required');
  }
  if (deacon1_id === deacon2_id) {
    return res.redirect('/admin/schedule?error=Please select two different deacons');
  }
  try {
    db.run('INSERT INTO schedule (service_date, deacon1_id, deacon2_id) VALUES (?, ?, ?)',
      [service_date, parseInt(deacon1_id), parseInt(deacon2_id)]);
    res.redirect('/admin/schedule?success=Schedule entry added');
  } catch (err) {
    res.redirect('/admin/schedule?error=' + encodeURIComponent(err.message));
  }
});

router.post('/schedule/:id/update', requireAdmin, (req, res) => {
  const { service_date, deacon1_id, deacon2_id } = req.body;
  db.run('UPDATE schedule SET service_date = ?, deacon1_id = ?, deacon2_id = ?, reminder_sent = 0 WHERE id = ?',
    [service_date, parseInt(deacon1_id), parseInt(deacon2_id), req.params.id]);
  res.redirect('/admin/schedule?success=Schedule entry updated');
});

router.post('/schedule/:id/delete', requireAdmin, (req, res) => {
  db.run('DELETE FROM reminder_log WHERE schedule_id = ?', [req.params.id]);
  db.run('DELETE FROM schedule WHERE id = ?', [req.params.id]);
  res.redirect('/admin/schedule?success=Schedule entry deleted');
});

router.post('/schedule/:id/reset-reminder', requireAdmin, (req, res) => {
  db.run('UPDATE schedule SET reminder_sent = 0 WHERE id = ?', [req.params.id]);
  res.redirect('/admin/schedule?success=Reminder reset — will be sent again on next scheduled run');
});

// ── Deacons ─────────────────────────────────────────────────────────────────

router.post('/deacons/:id/update-email', requireAdmin, (req, res) => {
  const { email } = req.body;
  db.run('UPDATE deacons SET email = ? WHERE id = ?', [email.trim(), req.params.id]);
  res.redirect('/admin/schedule?success=Email address updated');
});

router.post('/deacons/add', requireAdmin, (req, res) => {
  const { name, email } = req.body;
  if (!name || !email) return res.redirect('/admin/schedule?error=Name and email are required');
  try {
    db.run('INSERT INTO deacons (name, email) VALUES (?, ?)', [name.trim(), email.trim()]);
    res.redirect('/admin/schedule?success=Deacon added');
  } catch (err) {
    res.redirect('/admin/schedule?error=' + encodeURIComponent(err.message));
  }
});

// ── Settings ────────────────────────────────────────────────────────────────

router.get('/settings', requireAdmin, (req, res) => {
  const settings = db.queryOne('SELECT * FROM settings WHERE id = 1');
  res.render('settings', { settings, success: req.query.success || null, error: req.query.error || null });
});

router.post('/settings', requireAdmin, (req, res) => {
  const { email_subject, email_body, reminder_day, reminder_hour, cc_emails } = req.body;
  db.run(`UPDATE settings SET email_subject = ?, email_body = ?, reminder_day = ?, reminder_hour = ?, cc_emails = ? WHERE id = 1`,
    [email_subject, email_body, reminder_day, parseInt(reminder_hour), cc_emails]);
  res.redirect('/admin/settings?success=Settings saved');
});

router.post('/toggle-sending', requireAdmin, (req, res) => {
  const settings = db.queryOne('SELECT sending_enabled FROM settings WHERE id = 1');
  const newState = settings.sending_enabled ? 0 : 1;
  db.run('UPDATE settings SET sending_enabled = ? WHERE id = 1', [newState]);
  res.redirect('/admin/settings?success=Automated sending ' + (newState ? 'enabled' : 'disabled'));
});

router.post('/test-email', requireAdmin, async (req, res) => {
  const { test_email } = req.body;
  if (!test_email) return res.redirect('/admin/settings?error=Please enter a test email address');

  const settings = db.queryOne('SELECT * FROM settings WHERE id = 1');
  try {
    await mailer.sendDeaconReminder(
      [test_email],
      [],
      '[TEST] ' + (settings.email_subject || 'Duty Deacon Reminder'),
      'Test Deacon 1',
      'Test Deacon 2',
      new Date().toISOString().split('T')[0],
      settings.email_body || '',
      { deacon1Name: 'Next Week Deacon 1', deacon2Name: 'Next Week Deacon 2' }
    );
    res.redirect('/admin/settings?success=Test email sent to ' + test_email);
  } catch (err) {
    res.redirect('/admin/settings?error=Failed to send: ' + encodeURIComponent(err.message));
  }
});

router.post('/change-password', requireAdmin, (req, res) => {
  const { current_password, new_password } = req.body;
  const admin = db.queryOne('SELECT * FROM admins WHERE id = ?', [req.session.admin.id]);
  if (!bcryptjs.compareSync(current_password, admin.password_hash)) {
    return res.redirect('/admin/settings?error=Current password is incorrect');
  }
  const hash = bcryptjs.hashSync(new_password, 10);
  db.run('UPDATE admins SET password_hash = ? WHERE id = ?', [hash, admin.id]);
  res.redirect('/admin/settings?success=Password changed');
});

module.exports = router;
