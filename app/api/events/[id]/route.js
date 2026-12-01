// Live data for the seating view (no email addresses or reply links are shared).
import { db } from '@/lib/db';
import { allocateSeats } from '@/lib/seating';
import { partyMembers } from '@/lib/format';
import { friendlyError, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request, { params }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return json({ ok: false, message: "We couldn't find that event." }, 404);

    const { data: event } = await db().from('events').select('*').eq('id', id).maybeSingle();
    if (!event) return json({ ok: false, message: "We couldn't find that event." }, 404);

    const { data: guests, error } = await db()
      .from('guests')
      .select('*')
      .eq('event_id', id)
      .order('row_number', { ascending: true });
    if (error) throw new Error(error.message);

    const { data: lastReplies } = await db()
      .from('messages')
      .select('id, guest_id, body_text, created_at')
      .eq('event_id', id)
      .eq('direction', 'inbound')
      .order('created_at', { ascending: false })
      .limit(500);
    const latestByGuest = new Map();
    for (const m of lastReplies || []) if (!latestByGuest.has(m.guest_id)) latestByGuest.set(m.guest_id, m);

    const seatingDone = Boolean(event.seating_done_at);
    const { allocation } = allocateSeats(guests, event.venue_capacity);

    const outGuests = guests.map((g) => {
      const provisional = allocation.get(g.id);
      const finalStatus = seatingDone ? g.final_status : provisional.final_status;
      const latest = latestByGuest.get(g.id);
      return {
        id: g.id,
        code: g.guest_code,
        name: g.name,
        vip: g.vip,
        status: g.status,
        finalStatus,
        party: partyMembers(g).map((m) => ({ name: m.name, dietary: m.dietary, allergies: m.allergies, isGuest: m.isGuest })),
        accessibility: g.accessibility_needs,
        parking: g.parking,
        lateArrival: g.late_arrival,
        notes: g.host_notes,
        repliedBy: g.replied_on_behalf ? g.replied_by : null,
        repliedAt: g.replied_at,
        reminders: g.reminder_count,
        outOfOffice: Boolean(g.out_of_office_at),
        clarificationSent: g.clarification_sent,
        latestReply: latest ? { id: latest.id, text: latest.body_text, at: latest.created_at } : null,
      };
    });

    return json({
      ok: true,
      now: new Date().toISOString(),
      event: {
        code: event.event_code,
        name: event.event_name,
        capacity: event.venue_capacity,
        status: event.status,
        startedAt: event.started_at,
        closesAt: event.closes_at,
        reminderGap: Number(event.reminder_gap_minutes),
        seatingFinal: seatingDone,
      },
      guests: outGuests,
    });
  } catch (err) {
    return friendlyError(err);
  }
}
