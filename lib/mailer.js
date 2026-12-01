// Sends email through Resend (test mode: everything goes to EMAIL_TEST_RECIPIENT)
// and records every email in the messages table.
import 'server-only';
import crypto from 'node:crypto';
import { env } from './env';
import { db } from './db';
import { renderEmail } from './emailLayout';

const FROM = 'Basil & Brass Events <onboarding@resend.dev>';
const RESEND = 'https://api.resend.com';

// Resend allows a couple of requests per second; keep a polite gap between calls.
let lastCall = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function resendPost(path, payload, idempotencyKey) {
  let attempt = 0;
  while (true) {
    const wait = lastCall + 550 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();

    const headers = {
      Authorization: `Bearer ${env('RESEND_API_KEY')}`,
      'Content-Type': 'application/json',
    };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey.slice(0, 256);

    let res;
    try {
      res = await fetch(`${RESEND}${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
    } catch (err) {
      if (attempt < 2) {
        attempt++;
        await sleep(1200 * attempt);
        continue;
      }
      throw err;
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      attempt++;
      await sleep(1200 * attempt);
      continue;
    }
    throw new Error(`Resend ${res.status}: ${body?.message || JSON.stringify(body)}`);
  }
}

function prepare(item) {
  const testRecipient = env('EMAIL_TEST_RECIPIENT');
  const testLine = `Test mode: meant for ${item.to.name} <${item.to.email}>`;
  const { html, text } = renderEmail({
    blocks: item.blocks,
    testLine,
    signoff: item.signoff !== false,
    header: item.header !== false,
  });
  return {
    payload: { from: FROM, to: [testRecipient], subject: item.subject, html, text },
    testRecipient,
    html,
    text,
  };
}

async function logMessages(rows) {
  if (!rows.length) return;
  const { error } = await db().from('messages').insert(rows);
  if (error) console.error('Could not record sent emails:', error.message);
}

function logRow(item, prepared, providerId, error) {
  return {
    event_id: item.eventId || null,
    guest_id: item.guestId || null,
    direction: 'outbound',
    kind: item.kind,
    intended_to: `${item.to.name} <${item.to.email}>`,
    sent_to: prepared.testRecipient,
    subject: item.subject,
    body_text: prepared.text,
    body_html: prepared.html,
    provider_id: providerId || null,
    delivery_status: error ? 'failed' : 'sent',
    error: error ? String(error).slice(0, 1000) : null,
    processed: true,
  };
}

/**
 * Send one email.
 * item = { eventId, guestId, kind, to: {name, email}, subject, blocks, idempotencyKey, header?, signoff? }
 * Returns { ok, id?, error? }
 */
export async function sendEmail(item) {
  let prepared;
  try {
    prepared = prepare(item);
  } catch (err) {
    console.error(err);
    return { ok: false, error: String(err.message || err) };
  }
  try {
    const body = await resendPost('/emails', prepared.payload, item.idempotencyKey);
    await logMessages([logRow(item, prepared, body?.id)]);
    return { ok: true, id: body?.id };
  } catch (err) {
    console.error('Email failed:', err);
    await logMessages([logRow(item, prepared, null, err.message || err)]);
    return { ok: false, error: String(err.message || err) };
  }
}

/**
 * Send many emails efficiently (Resend batch, up to 100 at a time).
 * Returns an array of { ok, id?, error? } in the same order as `items`.
 */
export async function sendEmails(items) {
  const results = [];
  for (let start = 0; start < items.length; start += 100) {
    const chunk = items.slice(start, start + 100);
    let prepared;
    try {
      prepared = chunk.map(prepare);
    } catch (err) {
      console.error(err);
      chunk.forEach(() => results.push({ ok: false, error: String(err.message || err) }));
      continue;
    }
    const keys = chunk.map((c) => c.idempotencyKey || crypto.randomUUID());
    const batchKey = 'batch-' + crypto.createHash('sha256').update(keys.join('|')).digest('hex');
    try {
      const body = await resendPost('/emails/batch', prepared.map((p) => p.payload), batchKey);
      const ids = Array.isArray(body?.data) ? body.data : [];
      await logMessages(chunk.map((item, i) => logRow(item, prepared[i], ids[i]?.id)));
      chunk.forEach((_, i) => results.push({ ok: true, id: ids[i]?.id }));
    } catch (err) {
      console.error('Batch email failed:', err);
      await logMessages(chunk.map((item, i) => logRow(item, prepared[i], null, err.message || err)));
      chunk.forEach(() => results.push({ ok: false, error: String(err.message || err) }));
    }
  }
  return results;
}
