// Builds the host's "[EV-01] Final headcount" email.
import 'server-only';
import { DIETARY, DIETARY_LABEL, listJoin, partyMembers } from './format';

const PARKING_WORD = { yes: 'needs parking', no: 'no parking needed', not_mentioned: 'parking not mentioned' };

function statusWords(g) {
  switch (g.final_status) {
    case 'ATTENDING':
      return `attending, ${g.seats_allocated} seat${g.seats_allocated === 1 ? '' : 's'}`;
    case 'WAITLISTED':
      return 'said yes, but is on the waitlist';
    case 'NO_REPLY':
      return g.out_of_office_at ? 'no reply (only an out-of-office auto-reply)' : 'no reply';
    default:
      if (g.status === 'opted_out') return 'asked not to be contacted';
      if (g.status === 'unclear') return 'reply stayed unclear, counted as not attending';
      return 'declined';
  }
}

export function buildReport(event, guests) {
  const ordered = [...guests].sort((a, b) => (a.row_number || 0) - (b.row_number || 0));
  const seated = ordered.filter((g) => g.final_status === 'ATTENDING');
  const people = seated.flatMap((g) => partyMembers(g).map((m) => ({ ...m, guest: g })));

  // ── Exact guest lines ─────────────────────────────────────
  const lines = ordered.map((g) => `${g.guest_code} | ${g.final_status} | ${g.final_status === 'ATTENDING' ? g.seats_allocated : 0}`);
  const total = seated.reduce((sum, g) => sum + (g.seats_allocated || 0), 0);

  const dietCounts = Object.fromEntries(DIETARY.map((d) => [d, 0]));
  for (const p of people) dietCounts[p.dietary in dietCounts ? p.dietary : 'no_preference']++;

  const summaryLines = [
    `Total headcount (including plus-ones): ${total}`,
    `Venue capacity: ${event.venue_capacity}`,
    '',
    'Dietary:',
    ...DIETARY.map((d) => `${DIETARY_LABEL[d]}: ${dietCounts[d]}`),
  ];

  const blocks = [{ pre: lines.join('\n') }, { pre: summaryLines.join('\n') }];

  blocks.push({ p: `Hello,\n\nRSVPs for ${event.event_name} have now closed. Here's everything you need, gathered in one place.` });

  // ── Allergies & accessibility (flagged) ───────────────────
  const allergyItems = people
    .filter((p) => p.allergies)
    .map((p) => `${p.name}${p.isGuest ? '' : ` (guest of ${p.guest.name})`}: ${p.allergies}`);
  const accessItems = seated.filter((g) => g.accessibility_needs).map((g) => `${g.name}: ${g.accessibility_needs}`);
  blocks.push({ h: 'Please note: allergies and accessibility' });
  if (allergyItems.length || accessItems.length) {
    const noteParts = [];
    if (allergyItems.length) noteParts.push(`ALLERGIES\n${allergyItems.map((i) => `• ${i}`).join('\n')}`);
    if (accessItems.length) noteParts.push(`ACCESSIBILITY NEEDS\n${accessItems.map((i) => `• ${i}`).join('\n')}`);
    blocks.push({ note: noteParts.join('\n\n') });
  } else {
    blocks.push({ p: 'None of your confirmed guests mentioned allergies or accessibility needs.' });
  }

  // ── Parking ───────────────────────────────────────────────
  const parking = seated.filter((g) => g.parking === 'yes');
  blocks.push({ h: 'Parking' });
  blocks.push({
    p: parking.length
      ? `${parking.length} confirmed ${parking.length === 1 ? 'party needs' : 'parties need'} parking: ${listJoin(parking.map((g) => g.name))}.`
      : 'No confirmed guests asked for parking.',
  });

  // ── Late arrivals ─────────────────────────────────────────
  const late = seated.filter((g) => g.late_arrival);
  blocks.push({ h: 'Late arrivals' });
  blocks.push(late.length ? { list: late.map((g) => `${g.name}: ${g.late_arrival}`) } : { p: 'Nobody mentioned arriving late.' });

  // ── Plus-ones ─────────────────────────────────────────────
  const withPlus = seated.filter((g) => partySize(g) > 1);
  blocks.push({ h: 'Plus-ones' });
  blocks.push(
    withPlus.length
      ? {
          list: withPlus.map((g) => {
            const names = partyMembers(g).filter((m) => !m.isGuest).map((m) => m.name);
            return `${g.name} is bringing ${listJoin(names)}`;
          }),
        }
      : { p: 'No confirmed guests are bringing anyone.' }
  );

  // ── Replied on someone's behalf ───────────────────────────
  const behalf = ordered.filter((g) => g.replied_on_behalf);
  blocks.push({ h: "Replies made on someone's behalf" });
  blocks.push(
    behalf.length
      ? { list: behalf.map((g) => `${g.name}: reply came from ${g.replied_by || 'someone on their behalf'}`) }
      : { p: 'Every guest replied for themselves.' }
  );

  // ── Large parties ─────────────────────────────────────────
  const large = ordered.filter((g) => (g.status === 'attending' || g.final_status === 'WAITLISTED') && (g.plus_ones_count || 0) >= 3);
  blocks.push({ h: 'Large parties' });
  blocks.push(
    large.length
      ? {
          list: large.map(
            (g) =>
              `${g.name} asked to bring ${g.plus_ones_count} guests (a party of ${g.plus_ones_count + 1})${g.final_status === 'WAITLISTED' ? ' and is on the waitlist' : ''}. You may want to double-check this with them.`
          ),
        }
      : { p: 'No party has three or more plus-ones.' }
  );

  // ── Notes for the host ────────────────────────────────────
  const notes = ordered.filter((g) => g.host_notes);
  blocks.push({ h: 'Notes for you' });
  blocks.push(notes.length ? { list: notes.map((g) => `${g.name}: ${g.host_notes}`) } : { p: 'No special notes from guests.' });

  // ── Each guest's own words ────────────────────────────────
  blocks.push({ h: 'In their own words' });
  blocks.push({
    list: ordered.map((g) => {
      const words = g.last_reply_text ? `“${g.last_reply_text.replace(/\s+/g, ' ').trim()}”` : '(no reply)';
      const extra = g.final_status === 'ATTENDING' && g.parking ? `; ${PARKING_WORD[g.parking]}` : '';
      return `${g.name} (${g.guest_code}, ${g.vip ? 'VIP, ' : ''}${statusWords(g)}${extra}): ${words}`;
    }),
  });

  // ── Ready-to-forward caterer note ─────────────────────────
  const dietText = DIETARY.filter((d) => dietCounts[d] > 0)
    .map((d) => `• ${DIETARY_LABEL[d]}: ${dietCounts[d]}`)
    .join('\n');
  const catererAllergies = allergyItems.length
    ? `Allergies (please take particular care):\n${allergyItems.map((i) => `• ${i}`).join('\n')}`
    : 'No allergies have been reported.';
  const catererNote = [
    'Hello,',
    '',
    `Here are the final numbers for ${event.event_name}.`,
    '',
    `Total guests: ${total}`,
    '',
    'Dietary split:',
    dietText || '• No dietary preferences given',
    '',
    catererAllergies,
    '',
    'Please let me know if you need anything else from us. Thank you!',
    '',
    'Warm regards,',
    '[Your name]',
  ].join('\n');

  blocks.push({ h: 'Note for the caterer (ready to forward)' });
  blocks.push({
    p: "We don't contact the caterer directly. Here's a note you can review, add your name to, and forward yourself:",
  });
  blocks.push({ pre: catererNote });

  return {
    subject: `[${event.event_code}] Final headcount`,
    blocks,
    total,
  };
}

function partySize(g) {
  return partyMembers(g).length;
}
