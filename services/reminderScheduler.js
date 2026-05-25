const db = require('../db');
const mailer = require('./mailer');

const DAY_MAP = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3,
  thursday: 4, friday: 5, saturday: 6
};

function getEasternTime() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
}

function getUpcomingSunday(fromDate) {
  const dayOfWeek = fromDate.getDay();
  const daysUntilSunday = dayOfWeek === 0 ? 7 : (7 - dayOfWeek);
  const sunday = new Date(fromDate);
  sunday.setDate(sunday.getDate() + daysUntilSunday);
  return sunday;
}

function formatDateISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function checkAndSendReminders() {
  const settings = db.queryOne('SELECT * FROM settings WHERE id = 1');
  if (!settings || !settings.sending_enabled) return;

  const now = getEasternTime();
  const currentDay = now.getDay();
  const currentHour = now.getHours();

  const reminderDay = DAY_MAP[settings.reminder_day] ?? 4;
  if (currentDay !== reminderDay) return;
  if (currentHour < settings.reminder_hour) return;

  const upcomingSunday = getUpcomingSunday(now);
  const sundayStr = formatDateISO(upcomingSunday);

  const entry = db.queryOne(`
    SELECT s.id, s.service_date, s.reminder_sent,
           d1.name as deacon1_name, d1.email as deacon1_email,
           d2.name as deacon2_name, d2.email as deacon2_email
    FROM schedule s
    JOIN deacons d1 ON s.deacon1_id = d1.id
    JOIN deacons d2 ON s.deacon2_id = d2.id
    WHERE s.service_date = ? AND s.reminder_sent = 0
  `, [sundayStr]);

  if (!entry) return;

  const ccList = settings.cc_emails
    ? settings.cc_emails.split(',').map(e => e.trim()).filter(Boolean)
    : [];

  try {
    await mailer.sendDeaconReminder(
      [entry.deacon1_email, entry.deacon2_email],
      ccList,
      settings.email_subject || 'Duty Deacon Reminder',
      entry.deacon1_name,
      entry.deacon2_name,
      entry.service_date,
      settings.email_body || ''
    );

    db.run('UPDATE schedule SET reminder_sent = 1 WHERE id = ?', [entry.id]);
    db.run('INSERT INTO reminder_log (schedule_id, recipient_emails) VALUES (?, ?)',
      [entry.id, `${entry.deacon1_email}, ${entry.deacon2_email}`]);

    console.log(`[Reminder] Sent for ${sundayStr} -> ${entry.deacon1_name}, ${entry.deacon2_name}`);
  } catch (err) {
    console.error(`[Reminder] Failed for ${sundayStr}:`, err.message);
  }
}

const CHECK_INTERVAL_MS = 15 * 60 * 1000;

function start() {
  console.log('[Reminder] Scheduler started — checks every 15 minutes.');
  checkAndSendReminders().catch(err =>
    console.error('[Reminder] Error on startup check:', err.message)
  );
  setInterval(() => {
    checkAndSendReminders().catch(err =>
      console.error('[Reminder] Error:', err.message)
    );
  }, CHECK_INTERVAL_MS);
}

module.exports = { start, checkAndSendReminders };
