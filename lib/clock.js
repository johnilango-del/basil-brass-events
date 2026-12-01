// The clock: runs every minute. Sends invitations that haven't gone out, reminders that are due,
// retries unread replies, and closes events exactly once. Safe to run repeatedly.
import 'server-only';
import { db, must } from './db';
import { sendEmail, sendEmails } from './mailer';
import { escalationEmail, invitationEmail, reminderEmail, waitlistEmail } from './emails';
import { retryUnreadReplies } from './replies';
import { allocateSeats } from './seating';
import { buildReport } from './report';

const MAX_REMINDERS = 2;
const STALE_CLOSE_MS = 4 * 60 * 1000; // if a close was interrupted, pick it up again after 4 minutes

const nowIso = () => new Date().toISOString();

// ── Invitations ─────────────────────────────────────────────
export async function sendPendingInvitations(event) {
  // Claim every guest who hasn't been invited yet; only the claimer sends.
  const claimed = await must(
    db()
      .from('guests')
      .update({ invited_at: nowIso() })
      .eq('event_id', event.id)
      .is('invited_at', null)
      .select('*')
  );
  if (!claimed.length) return 0;
  claimed.sort((a, b) => (a.row_number || 0) - (b.row_number || 0));

  const results = await sendEmails(
    claimed.map((g) => ({
      eventId: event.id,
      guestId: g.id,
      kind: 'invitation',
      to: { name: g.name, email: g.email },
      ...invitationEmail(event, g),
      idempotencyKey: `invite-${g.id}`,
    }))
  );

  // Anyone whose invitation didn't go out is released so the next tick tries again.
  const failed = claimed.filter((_, i) => !results[i]?.ok).map((g) => g.id);
  if (failed.length) await db().from('guests').update({ invited_at: null }).in('id', failed);
  return claimed.length - failed.length;
}

// ── Reminders ───────────────────────────────────────────────
async function sendDueReminders(event) {
  const gapMs = Number(event.reminder_gap_minutes) * 60 * 1000;
  const now = Date.now();
  const candidates = await must(
    db()
      .from('guests')
      .select('*')
      .eq('event_id', event.id)
      .eq('status', 'pending') // no real reply yet (out-of-office auto-replies stay "pending")
      .eq('opted_out', false)
      .lt('reminder_count', MAX_REMINDERS)
      .not('invited_at', 'is', null)
  );

  const due = candidates.filter((g) => {
    const lastContact = new Date(g.last_reminder_at || g.invited_at).getTime();
    return now - lastContact >= gapMs;
  });

  const toSend = [];
  for (const g of due) {
    // Claim: bump the count only if nobody else has in the meantime.
    const claimed = await must(
      db()
        .from('guests')
        .update({ reminder_count: g.reminder_count + 1, last_reminder_at: nowIso() })
        .eq('id', g.id)
        .eq('reminder_count', g.reminder_count)
        .eq('status', 'pending')
        .eq('opted_out', false)
        .select('*')
    );
    if (claimed.length) toSend.push({ before: g, after: claimed[0] });
  }
  if (!toSend.length) return 0;

  const results = await sendEmails(
    toSend.map(({ after }) => ({
      eventId: event.id,
      guestId: after.id,
      kind: 'reminder',
      to: { name: after.name, email: after.email },
      ...reminderEmail(event, after, after.reminder_count),
      idempotencyKey: `reminder-${after.id}-${after.reminder_count}`,
    }))
  );

  // Undo the claim for any that failed, so they're retried next minute.
  let sent = 0;
  for (let i = 0; i < toSend.length; i++) {
    if (results[i]?.ok) {
      sent++;
      continue;
    }
    const { before, after } = toSend[i];
    await db()
      .from('guests')
      .update({ reminder_count: before.reminder_count, last_reminder_at: before.last_reminder_at })
      .eq('id', after.id)
      .eq('reminder_count', after.reminder_count);
  }
  return sent;
}

// ── Closing ─────────────────────────────────────────────────
async function claimClose(event) {
  const now = nowIso();
  // Normal case: active → closing
  let claimed = await must(
    db()
      .from('events')
      .update({ status: 'closing', closing_started_at: now })
      .eq('id', event.id)
      .eq('status', 'active')
      .select('*')
  );
  if (claimed.length) return claimed[0];

  // Recovery: a previous close was interrupted part-way through.
  const staleBefore = new Date(Date.now() - STALE_CLOSE_MS).toISOString();
  claimed = await must(
    db()
      .from('events')
      .update({ closing_started_at: now })
      .eq('id', event.id)
      .eq('status', 'closing')
      .lt('closing_started_at', staleBefore)
      .select('*')
  );
  return claimed[0] || null;
}

async function closeEvent(event) {
  const ev = await claimClose(event);
  if (!ev) return false;

  let guests = await must(db().from('guests').select('*').eq('event_id', ev.id));

  // 1. Seat allocation (done once; repeated runs reuse the saved result)
  if (!ev.seating_done_at) {
    const { allocation } = allocateSeats(guests, ev.venue_capacity);
    for (const g of guests) {
      const a = allocation.get(g.id);
      await must(
        db().from('guests').update({ final_status: a.final_status, seats_allocated: a.seats }).eq('id', g.id)
      );
    }
    await must(db().from('events').update({ seating_done_at: nowIso() }).eq('id', ev.id));
    guests = await must(db().from('guests').select('*').eq('event_id', ev.id));
  }

  const host = { name: 'Event host', email: ev.host_email };

  // 2. VIP escalations, one email each
  const unrepliedVips = guests
    .filter((g) => g.vip && g.final_status === 'NO_REPLY' && !g.escalation_sent_at)
    .sort((a, b) => (a.row_number || 0) - (b.row_number || 0));
  for (const g of unrepliedVips) {
    const claimed = await must(
      db().from('guests').update({ escalation_sent_at: nowIso() }).eq('id', g.id).is('escalation_sent_at', null).select('id')
    );
    if (!claimed.length) continue;
    const res = await sendEmail({
      eventId: ev.id,
      guestId: g.id,
      kind: 'escalation',
      to: host,
      ...escalationEmail(ev, g),
      idempotencyKey: `escalation-${g.id}`,
    });
    if (!res.ok) await db().from('guests').update({ escalation_sent_at: null }).eq('id', g.id);
  }

  // 3. Waitlist emails
  const waitlisted = guests.filter((g) => g.final_status === 'WAITLISTED' && !g.waitlist_email_sent_at);
  if (waitlisted.length) {
    const claimed = await must(
      db()
        .from('guests')
        .update({ waitlist_email_sent_at: nowIso() })
        .in('id', waitlisted.map((g) => g.id))
        .is('waitlist_email_sent_at', null)
        .select('*')
    );
    if (claimed.length) {
      const results = await sendEmails(
        claimed.map((g) => ({
          eventId: ev.id,
          guestId: g.id,
          kind: 'waitlist',
          to: { name: g.name, email: g.email },
          ...waitlistEmail(ev, g),
          idempotencyKey: `waitlist-${g.id}`,
        }))
      );
      const failed = claimed.filter((_, i) => !results[i]?.ok).map((g) => g.id);
      if (failed.length) await db().from('guests').update({ waitlist_email_sent_at: null }).in('id', failed);
    }
  }

  // 4. Final headcount to the host (exactly once)
  const fresh = await must(db().from('events').select('*').eq('id', ev.id).single());
  if (!fresh.report_sent_at) {
    const claimed = await must(
      db().from('events').update({ report_sent_at: nowIso() }).eq('id', ev.id).is('report_sent_at', null).select('id')
    );
    if (claimed.length) {
      const finalGuests = await must(db().from('guests').select('*').eq('event_id', ev.id));
      const report = buildReport(ev, finalGuests);
      const res = await sendEmail({
        eventId: ev.id,
        kind: 'final_report',
        to: host,
        subject: report.subject,
        blocks: report.blocks,
        header: false, // the email opens straight onto the guest lines
        idempotencyKey: `report-${ev.id}`,
      });
      if (!res.ok) {
        await db().from('events').update({ report_sent_at: null }).eq('id', ev.id);
        return false; // stays "closing"; picked up again after STALE_CLOSE_MS
      }
    }
  }

  // Only mark closed once everything has gone out.
  const after = await must(db().from('guests').select('final_status, vip, escalation_sent_at, waitlist_email_sent_at').eq('event_id', ev.id));
  const outstanding = after.some(
    (g) =>
      (g.vip && g.final_status === 'NO_REPLY' && !g.escalation_sent_at) ||
      (g.final_status === 'WAITLISTED' && !g.waitlist_email_sent_at)
  );
  if (!outstanding) {
    await must(db().from('events').update({ status: 'closed', closed_at: nowIso() }).eq('id', ev.id));
  }
  return true;
}

// ── One tick ────────────────────────────────────────────────
export async function runTick() {
  const summary = { events: 0, invitations: 0, reminders: 0, repliesRetried: 0, closed: [] };

  try {
    summary.repliesRetried = await retryUnreadReplies();
  } catch (err) {
    console.error('Retrying replies failed:', err);
  }

  const events = await must(db().from('events').select('*').in('status', ['active', 'closing']));
  summary.events = events.length;

  for (const event of events) {
    try {
      if (event.status === 'active') {
        summary.invitations += await sendPendingInvitations(event);
      }
      if (new Date(event.closes_at).getTime() <= Date.now()) {
        if (event.status === 'active') {
          // Give any reply that arrived before the close one last read before we count.
          try {
            await retryUnreadReplies({ eventId: event.id, minAgeMs: 0 });
          } catch (err) {
            console.error('Last reading of replies failed:', err);
          }
        }
        if (await closeEvent(event)) summary.closed.push(event.event_code);
      } else if (event.status === 'active') {
        summary.reminders += await sendDueReminders(event);
      }
    } catch (err) {
      console.error(`Tick failed for ${event.event_code}:`, err);
    }
  }
  return summary;
}
