// Receives what a guest typed on their personal reply page.
import { receiveReply } from '@/lib/replies';
import { friendlyError, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request, { params }) {
  try {
    const { token } = await params;
    const body = await request.json().catch(() => ({}));
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      return json({ ok: false, message: 'Please write a few words before sending. Even a simple "yes" or "no" is perfect.' }, 400);
    }
    if (text.length > 8000) {
      return json({ ok: false, message: "That's a lovely long note, but a little too long for us. Could you shorten it a bit?" }, 400);
    }

    const result = await receiveReply(token, text);
    if (result.status === 'not_found') {
      return json(
        { ok: false, message: "We couldn't find this invitation. Please use the link from your most recent email from us." },
        404
      );
    }
    return json({ ok: true, closed: result.status === 'closed' });
  } catch (err) {
    return friendlyError(err);
  }
}
