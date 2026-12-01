// Starts an event: re-checks the file, saves the event and guests, and sends the invitations.
import crypto from 'node:crypto';
import { db, must } from '@/lib/db';
import { friendlyError, json, readUpload } from '@/lib/http';
import { sendPendingInvitations } from '@/lib/clock';
import { checkFile } from '@/lib/checkFile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  try {
    const upload = await readUpload(request);
    if (upload.message) return json({ ok: false, problems: [upload.message] }, 400);

    const result = await checkFile(upload.buffer);
    if (!result.ok) {
      return json({ ok: false, problems: result.problems }, 400);
    }

    const e = result.event;
    const startedAt = new Date();
    const closesAt = new Date(startedAt.getTime() + e.rsvp_window_minutes * 60 * 1000);

    const { data: event, error } = await db()
      .from('events')
      .insert({
        event_code: e.event_code,
        event_name: e.event_name,
        venue_capacity: e.venue_capacity,
        host_email: e.host_email,
        reminder_gap_minutes: e.reminder_gap_minutes,
        rsvp_window_minutes: e.rsvp_window_minutes,
        status: 'active',
        started_at: startedAt.toISOString(),
        closes_at: closesAt.toISOString(),
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return json(
          { ok: false, problems: [`An event with the ID ${e.event_code} has already been started. Please give this event its own new ID.`] },
          409
        );
      }
      throw new Error(error.message);
    }

    try {
      await must(
        db()
          .from('guests')
          .insert(
            result.guests.map((g) => ({
              event_id: event.id,
              guest_code: g.guest_code,
              row_number: g.row_number,
              name: g.name,
              email: g.email,
              vip: g.vip,
              reply_token: crypto.randomBytes(24).toString('base64url'),
            }))
          )
      );
    } catch (err) {
      // Don't leave a half-created event behind.
      await db().from('events').delete().eq('id', event.id);
      throw err;
    }

    let invited = 0;
    try {
      invited = await sendPendingInvitations(event);
    } catch (err) {
      // The clock will pick up any invitations that didn't go out.
      console.error('Invitations will be retried by the clock:', err);
    }

    return json({
      ok: true,
      eventId: event.id,
      eventCode: event.event_code,
      invited,
      guestCount: result.guests.length,
      closesAt: event.closes_at,
      liveUrl: `/events/${event.id}`,
    });
  } catch (err) {
    return friendlyError(err);
  }
}
