// Receives a guest's reply, reads it with AI, updates their RSVP and sends the right follow-up.
import 'server-only';
import { db, must } from './db';
import { readReply } from './ai';
import { sendEmail } from './mailer';
import {
  clarificationEmail,
  confirmationEmail,
  declineConfirmationEmail,
  stillUnclearEmail,
} from './emails';

export const MAX_PROCESS_ATTEMPTS = 4;

export async function findGuestByToken(token) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const { data } = await db()
    .from('guests')
    .select('*, event:events(*)')
    .eq('reply_token', token)
    .maybeSingle();
  return data || null;
}

/**
 * Called when a guest submits the reply page.
 * Returns { status: 'saved' | 'closed' | 'not_found' }
 */
export async function receiveReply(token, rawText) {
  const text = String(rawText || '').trim().slice(0, 8000);
  const guest = await findGuestByToken(token);
  if (!guest) return { status: 'not_found' };
  const event = guest.event;

  const closed = event.status !== 'active' || new Date(event.closes_at) <= new Date();

  const inserted = await must(
    db()
      .from('messages')
      .insert({
        event_id: event.id,
        guest_id: guest.id,
        direction: 'inbound',
        kind: 'reply',
        intended_to: 'Basil & Brass Events',
        sent_to: 'Basil & Brass Events',
        subject: `Reply from ${guest.name}`,
        body_text: text,
        delivery_status: 'received',
        processed: closed, // replies after the close are kept for the record but not acted on
      })
      .select('id')
      .single()
  );

  if (closed) return { status: 'closed', eventName: event.event_name };

  try {
    await processInbound(inserted.id);
  } catch (err) {
    // The reply is safely stored; the clock will try reading it again in a minute or two.
    console.error('Could not read reply right away:', err);
  }
  return { status: 'saved', eventName: event.event_name };
}

/**
 * Read one stored reply with AI and act on it. Safe to call more than once:
 * a reply that has already been processed is skipped.
 */
export async function processInbound(messageId) {
  const message = await must(db().from('messages').select('*').eq('id', messageId).single());
  if (message.processed) return { skipped: true };

  // Claim this attempt so two workers don't read the same reply at once.
  const claimed = await must(
    db()
      .from('messages')
      .update({ process_attempts: message.process_attempts + 1 })
      .eq('id', messageId)
      .eq('processed', false)
      .eq('process_attempts', message.process_attempts)
      .select('id')
  );
  if (!claimed.length) return { skipped: true };

  const guest = await must(db().from('guests').select('*').eq('id', message.guest_id).single());
  const event = await must(db().from('events').select('*').eq('id', message.event_id).single());

  if (event.status !== 'active') {
    await must(db().from('messages').update({ processed: true }).eq('id', messageId));
    return { skipped: true };
  }

  let ai;
  try {
    ai = await readReply({ eventName: event.event_name, guest, replyText: message.body_text || '' });
  } catch (err) {
    await db()
      .from('messages')
      .update({ error: String(err.message || err).slice(0, 1000) })
      .eq('id', messageId);
    // After several failed tries, stop retrying and treat it as unclear so the guest still hears back
    // and the host sees their words in the report.
    if (message.process_attempts + 1 >= MAX_PROCESS_ATTEMPTS) {
      ai = {
        intent: 'unclear',
        plus_ones_count: 0,
        plus_ones: [],
        guest_dietary: 'no_preference',
        guest_allergies: '',
        accessibility_needs: '',
        parking: 'not_mentioned',
        late_arrival: '',
        replied_on_behalf: false,
        replied_by: '',
        host_notes: 'We could not read this reply automatically. Please take a look at their words.',
      };
    } else {
      throw err;
    }
  }

  await must(db().from('messages').update({ ai_result: ai, processed: true, error: null }).eq('id', messageId));

  return applyReading({ event, guest, ai, message });
}

async function applyReading({ event, guest, ai, message }) {
  const at = message.created_at;
  const base = { last_replied_at: at };
  const words = message.body_text || '';

  // Auto-reply: not an answer. Note it and keep chasing.
  if (ai.intent === 'out_of_office') {
    await must(db().from('guests').update({ out_of_office_at: at }).eq('id', guest.id));
    return { intent: ai.intent };
  }

  const shared = {
    ...base,
    last_reply_text: words,
    replied_on_behalf: ai.replied_on_behalf,
    replied_by: ai.replied_on_behalf ? ai.replied_by || 'someone on their behalf' : null,
    host_notes: ai.host_notes || null,
  };

  let update;
  let email = null;

  if (ai.intent === 'opt_out') {
    update = { ...shared, status: 'opted_out', opted_out: true, plus_ones_count: 0, plus_ones: [], replied_at: at };
    // They asked to be left alone: no email at all.
  } else if (ai.intent === 'declined') {
    update = {
      ...shared,
      status: 'declined',
      opted_out: false,
      plus_ones_count: 0,
      plus_ones: [],
      replied_at: guest.status === 'declined' ? guest.replied_at || at : at,
    };
    email = { kind: 'confirmation', build: declineConfirmationEmail };
  } else if (ai.intent === 'attending') {
    update = {
      ...shared,
      status: 'attending',
      opted_out: false,
      plus_ones_count: ai.plus_ones_count,
      plus_ones: ai.plus_ones,
      dietary: ai.guest_dietary,
      allergies: ai.guest_allergies || null,
      accessibility_needs: ai.accessibility_needs || null,
      parking: ai.parking,
      late_arrival: ai.late_arrival || null,
      // A correction keeps their place in the queue; a new "yes" takes the time of this reply.
      replied_at: guest.status === 'attending' && guest.replied_at ? guest.replied_at : at,
    };
    email = { kind: 'confirmation', build: confirmationEmail };
  } else {
    // Unclear
    if (guest.status === 'attending') {
      // They already said yes clearly; a vague follow-up doesn't undo that.
      update = {
        ...base,
        last_reply_text: words,
        host_notes: [guest.host_notes, ai.host_notes || 'Sent a follow-up that was a little unclear; worth a quick look.']
          .filter(Boolean)
          .join(' '),
      };
      if (!guest.clarification_sent) {
        update.clarification_sent = true;
        update.clarification_sent_at = new Date().toISOString();
        email = { kind: 'clarification', build: clarificationEmail };
      }
    } else if (!guest.clarification_sent) {
      update = {
        ...shared,
        status: 'unclear',
        opted_out: false,
        plus_ones_count: 0,
        plus_ones: [],
        replied_at: at,
        clarification_sent: true,
        clarification_sent_at: new Date().toISOString(),
      };
      email = { kind: 'clarification', build: clarificationEmail };
    } else {
      update = { ...shared, status: 'unclear', opted_out: false, plus_ones_count: 0, plus_ones: [], replied_at: at };
      email = { kind: 'confirmation', build: stillUnclearEmail };
    }
  }

  const updated = await must(db().from('guests').update(update).eq('id', guest.id).select('*').single());

  if (email) {
    const content = email.build(event, updated);
    await sendEmail({
      eventId: event.id,
      guestId: guest.id,
      kind: email.kind,
      to: { name: guest.name, email: guest.email },
      ...content,
      idempotencyKey: `${email.kind}-${message.id}`,
    });
  }

  return { intent: ai.intent };
}

/** Retry any replies that couldn't be read straight away (called by the clock). */
export async function retryUnreadReplies({ eventId = null, minAgeMs = 90 * 1000 } = {}) {
  const cutoff = new Date(Date.now() - minAgeMs).toISOString();
  let query = db()
    .from('messages')
    .select('id, process_attempts')
    .eq('direction', 'inbound')
    .eq('processed', false)
    .lte('created_at', cutoff)
    .lt('process_attempts', MAX_PROCESS_ATTEMPTS)
    .order('created_at', { ascending: true })
    .limit(20);
  if (eventId) query = query.eq('event_id', eventId);
  const pending = await must(query);
  let done = 0;
  for (const m of pending) {
    try {
      await processInbound(m.id);
      done++;
    } catch (err) {
      console.error('Reply retry failed:', err);
    }
  }
  return done;
}
