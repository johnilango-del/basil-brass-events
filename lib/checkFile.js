// Full file check of an uploaded guest list.
// The same event ID may be uploaded more than once: each upload becomes a new run
// with its own internal ID, and keeps the event ID in every email subject.
import 'server-only';
import { checkWorkbook } from './excel';

export async function checkFile(buffer) {
  return checkWorkbook(buffer);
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
