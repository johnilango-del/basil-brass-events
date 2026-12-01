// The every-minute clock. Called by Supabase (pg_cron + pg_net) with the CRON_SECRET.
import crypto from 'node:crypto';
import { runTick } from '@/lib/clock';
import { json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorised(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization') || '';
  const given = header.replace(/^Bearer\s+/i, '') || new URL(request.url).searchParams.get('secret') || '';
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handle(request) {
  if (!authorised(request)) {
    return json({ ok: false, message: 'Sorry, this page is only for our scheduling clock.' }, 401);
  }
  try {
    const summary = await runTick();
    return json({ ok: true, ...summary });
  } catch (err) {
    console.error('Tick failed:', err);
    return json({ ok: false, message: "The clock couldn't finish this round. It will try again in a minute." }, 500);
  }
}

export const GET = handle;
export const POST = handle;
