// Seat allocation rules (shared by the close of RSVPs and the live seating view).
//  - Each attending guest's party = the guest + their plus-ones. Parties are never split.
//  - Attending VIPs go first (in reply order), then everyone else (in reply order).
//  - Once a party doesn't fit, it and everyone after it are waitlisted.

export function partySize(guest) {
  const plus = Math.max(guest.plus_ones_count || 0, Array.isArray(guest.plus_ones) ? guest.plus_ones.length : 0);
  return 1 + plus;
}

function byReplyTime(a, b) {
  const ta = a.replied_at ? new Date(a.replied_at).getTime() : Infinity;
  const tb = b.replied_at ? new Date(b.replied_at).getTime() : Infinity;
  if (ta !== tb) return ta - tb;
  return (a.row_number || 0) - (b.row_number || 0);
}

/** Attending guests in seating order: VIPs first, then everyone else, each by reply time. */
export function seatingOrder(guests) {
  const attending = guests.filter((g) => g.status === 'attending');
  const vips = attending.filter((g) => g.vip).sort(byReplyTime);
  const others = attending.filter((g) => !g.vip).sort(byReplyTime);
  return [...vips, ...others];
}

/**
 * Returns a Map of guest id → { final_status, seats } for every guest.
 * final_status is one of ATTENDING, WAITLISTED, DECLINED, NO_REPLY.
 */
export function allocateSeats(guests, capacity) {
  const result = new Map();
  let used = 0;
  let full = false;
  for (const g of seatingOrder(guests)) {
    const size = partySize(g);
    if (!full && used + size <= capacity) {
      used += size;
      result.set(g.id, { final_status: 'ATTENDING', seats: size });
    } else {
      full = true;
      result.set(g.id, { final_status: 'WAITLISTED', seats: 0 });
    }
  }
  for (const g of guests) {
    if (result.has(g.id)) continue;
    // Declined, opted out and still-unclear guests all count as not attending.
    const final_status = g.status === 'pending' ? 'NO_REPLY' : 'DECLINED';
    result.set(g.id, { final_status, seats: 0 });
  }
  return { allocation: result, seatsUsed: used };
}
