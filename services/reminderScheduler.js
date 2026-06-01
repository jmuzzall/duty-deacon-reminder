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

  // Look up next week's deacons (the Sunday after this one)
  const nextSunday = new Date(upcomingSunday);
  nextSunday.setDate(nextSunday.getDate() + 7);
  const nextSundayStr = formatDateISO(nextSunday);

  const nextWeekEntry = db.queryOne(`
    SELECT d1.name as deacon1_name, d1.email as deacon1_email,
           d2.name as deacon2_name, d2.email as deacon2_email
    FROM schedule s
    JOIN deacons d1 ON s.deacon1_id = d1.id
    JOIN deacons d2 ON s.deacon2_id = d2.id
    WHERE s.service_date = ?
  `, [nextSundayStr]);

  const ccList = settings.cc_emails
    ? settings.cc_emails.split(',').map(e => e.trim()).filter(Boolean)
    : [];

  // CC next week's deacons so they get a heads-up
  if (nextWeekEntry) {
    ccList.push(nextWeekEntry.deacon1_email, nextWeekEntry.deacon2_email);
  }

  const nextWeek = nextWeekEntry
    ? { deacon1Name: nextWeekEntry.deacon1_name, deacon2Name: nextWeekEntry.deacon2_name }
    : null;

  try {
    await mailer.sendDeaconReminder(
      [entry.deacon1_email, entry.deacon2_email],
      ccList,
      settings.email_subject || 'Duty Deacon Reminder',
      entry.deacon1_name,
      entry.deacon2_name,
      entry.service_date,
      settings.email_body || '',
      nextWeek
    );

    db.run('UPDATE schedule SET reminder_sent = 1 WHERE id = ?', [entry.id]);
    const allRecipients = [entry.deacon1_email, entry.deacon2_email];
    if (nextWeekEntry) allRecipients.push(nextWeekEntry.deacon1_email, nextWeekEntry.deacon2_email);
    db.run('INSERT INTO reminder_log (schedule_id, recipient_emails) VALUES (?, ?)',
      [entry.id, allRecipients.join(', ')]);

    console.log(`[Reminder] Sent for ${sundayStr} -> ${entry.deacon1_name}, ${entry.deacon2_name}` +
      (nextWeek ? ` (next week CC: ${nextWeek.deacon1Name}, ${nextWeek.deacon2Name})` : ''));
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
