// Full file check: the spreadsheet itself, plus making sure the event ID hasn't been used before.
import 'server-only';
import { checkWorkbook } from './excel';
import { db } from './db';

export async function checkFile(buffer) {
  const result = await checkWorkbook(buffer);
  if (result.event?.event_code) {
    const { data } = await db().from('events').select('id').eq('event_code', result.event.event_code).maybeSingle();
    if (data) {
      result.problems.push(
        `An event with the ID ${result.event.event_code} has already been started. Please give this event its own new ID (for example ${result.event.event_code}-B) and upload again.`
      );
      result.ok = false;
    }
  }
  return result;
}

export function summarise(result) {
  const e = result.event;
  return {
    eventCode: e?.event_code || null,
    eventName: e?.event_name || null,
    capacity: e?.venue_capacity || null,
    hostEmail: e?.host_email || e?.host_email_raw || null,
    reminderGap: e?.reminder_gap_minutes || null,
    rsvpWindow: e?.rsvp_window_minutes || null,
    guestCount: result.guests.length,
    vipCount: result.guests.filter((g) => g.vip).length,
    guests: result.guests.slice(0, 500).map((g) => ({ id: g.guest_code, name: g.name, vip: g.vip })),
  };
}
