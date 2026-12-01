// The words of every email the system sends.
// Each function returns { subject, blocks } ready for the mailer.
import 'server-only';
import { appUrl } from './env';
import { firstName, listJoin, numberWord, partyMembers } from './format';

const DIET_WORD = {
  vegetarian: 'vegetarian',
  vegan: 'vegan',
  eggetarian: 'eggetarian',
  jain: 'Jain',
  pescatarian: 'pescatarian',
  non_vegetarian: 'non-vegetarian',
};

export function replyUrl(guest) {
  return `${appUrl()}/reply/${guest.reply_token}`;
}

function replyButton(guest, label = 'Reply here') {
  return { button: { label, url: replyUrl(guest) } };
}

const tag = (event) => `[${event.event_code}]`;

// ── Guest emails ────────────────────────────────────────────

export function invitationEmail(event, guest) {
  return {
    subject: `${tag(event)} You're invited: ${event.event_name}`,
    blocks: [
      { p: `Dear ${firstName(guest.name)},` },
      {
        p: `We'd be delighted to welcome you to ${event.event_name}. We're putting the final touches on the evening and would love to know if you can join us.`,
      },
      { p: 'When you have a moment, could you let us know:' },
      {
        list: [
          'Will you be able to come?',
          "Will you be bringing anyone with you? If so, what's their name?",
          'Any dietary preferences or allergies we should know about, for you and your guest?',
          'And, if it helps, will you need parking?',
        ],
      },
      {
        p: 'Just tap the button below and reply in your own words, as briefly or as fully as you like. English, Hindi, Hinglish or Marathi are all perfectly fine.',
      },
      replyButton(guest),
      { p: "We do hope you'll be there." },
    ],
  };
}

export function reminderEmail(event, guest, reminderNumber) {
  const last = reminderNumber >= 2;
  return {
    subject: last
      ? `${tag(event)} One last reminder: ${event.event_name}`
      : `${tag(event)} A gentle reminder: ${event.event_name}`,
    blocks: [
      { p: `Dear ${firstName(guest.name)},` },
      last
        ? {
            p: `We're finalising numbers for ${event.event_name} very soon and didn't want you to miss out. Could you let us know whether you'll be joining us?`,
          }
        : {
            p: `We know inboxes get busy, so here's a gentle nudge about ${event.event_name}. We'd love to know whether you'll be joining us.`,
          },
      {
        p: "A quick note is all we need: whether you're coming, if you're bringing anyone (and their name), any dietary needs or allergies, and whether you'll need parking.",
      },
      replyButton(guest),
      { p: last ? 'Thank you, and we hope to see you there.' : 'Thank you so much.' },
    ],
  };
}

export function clarificationEmail(event, guest) {
  return {
    subject: `${tag(event)} Just checking: ${event.event_name}`,
    blocks: [
      { p: `Dear ${firstName(guest.name)},` },
      { p: `Thank you for getting back to us about ${event.event_name}.` },
      {
        p: "We want to make sure we've understood you correctly, so could you let us know whether you'll be able to join us? A simple yes or no is perfect.",
      },
      {
        p: "If you're coming and bringing someone, their name and any dietary needs or allergies would help us plan. And if you're still not sure, that's completely fine. Just let us know as soon as you can, as we'll be finalising numbers shortly.",
      },
      replyButton(guest),
    ],
  };
}

// "Here's what we understood" after a clear yes
export function understoodSentences(guest) {
  const members = partyMembers(guest);
  const seats = members.length;
  const guestNames = members.filter((m) => !m.isGuest && !/'s guest$/.test(m.name)).map((m) => m.name);

  let first = `We've got you down for ${seats}`;
  if (seats === 1) first += ', just you';
  else if (guestNames.length) first += `, you and ${listJoin(guestNames)}`;

  const counts = {};
  for (const m of members) {
    if (DIET_WORD[m.dietary]) counts[m.dietary] = (counts[m.dietary] || 0) + 1;
  }
  const dietParts = Object.entries(counts).map(([k, n]) =>
    seats === 1 ? `${/^[aeiou]/i.test(DIET_WORD[k]) ? 'an' : 'a'} ${DIET_WORD[k]} meal` : `${numberWord(n)} ${DIET_WORD[k]}`
  );
  if (dietParts.length) first += `, ${listJoin(dietParts)}`;
  first += '.';

  const extras = [];
  const allergies = members.filter((m) => m.allergies).map((m) => (m.isGuest ? m.allergies : `${m.name}: ${m.allergies}`));
  if (allergies.length) extras.push(`We've carefully noted the allergy information (${allergies.join('; ')}).`);
  if (guest.accessibility_needs) extras.push(`We've noted your accessibility needs (${guest.accessibility_needs}) and will make sure the venue is ready for you.`);
  if (guest.parking === 'yes') extras.push("We'll keep parking in mind for you.");
  if (guest.late_arrival) extras.push(`And we know you may arrive a little later (${guest.late_arrival}). No problem at all.`);

  return { first, extras };
}

export function confirmationEmail(event, guest) {
  const { first, extras } = understoodSentences(guest);
  const blocks = [{ p: `Dear ${firstName(guest.name)},` }, { p: `Thank you for your reply! Here's what we understood for ${event.event_name}:` }];
  blocks.push({ note: [first, ...extras].join(' ') });
  if (guest.replied_on_behalf && guest.replied_by) {
    blocks.push({ p: `Thank you to ${guest.replied_by} for replying on your behalf.` });
  }
  blocks.push({
    p: "Your seat is confirmed once RSVPs close. Just reply if we've got anything wrong, and we'll update it straight away.",
  });
  blocks.push(replyButton(guest, 'Reply or make a change'));
  return { subject: `${tag(event)} Here's what we understood: ${event.event_name}`, blocks };
}

export function declineConfirmationEmail(event, guest) {
  return {
    subject: `${tag(event)} Thank you for letting us know: ${event.event_name}`,
    blocks: [
      { p: `Dear ${firstName(guest.name)},` },
      {
        p: `Thank you for letting us know. We've noted that you won't be able to join us at ${event.event_name}, and you'll be missed.`,
      },
      { p: "If we've got that wrong, or your plans change before RSVPs close, just reply and we'll update it." },
      replyButton(guest),
    ],
  };
}

export function stillUnclearEmail(event, guest) {
  return {
    subject: `${tag(event)} Your RSVP: ${event.event_name}`,
    blocks: [
      { p: `Dear ${firstName(guest.name)},` },
      {
        p: `Thank you for your note. As we don't yet have a firm yes, we've noted you as not attending ${event.event_name} for now.`,
      },
      { p: "If you'd like to come, just reply with a clear yes before RSVPs close and we'll do our very best to fit you in." },
      replyButton(guest),
    ],
  };
}

export function waitlistEmail(event, guest) {
  return {
    subject: `${tag(event)} You're on the waitlist: ${event.event_name}`,
    blocks: [
      { p: `Dear ${firstName(guest.name)},` },
      {
        p: `Thank you so much for saying yes to ${event.event_name}. We've had a wonderful response, and the venue is now at full capacity.`,
      },
      {
        p: "We've placed you on the waitlist, which means your seat isn't confirmed just yet. If a place opens up, the host will be in touch with you directly.",
      },
      { p: "We're sorry we can't confirm you right now, and we truly appreciate your understanding." },
    ],
  };
}

// ── Host emails ─────────────────────────────────────────────

export function fileProblemsEmail(eventCode, eventName, problems) {
  const prefix = eventCode ? `[${eventCode}] ` : '';
  return {
    subject: `${prefix}A few things to fix before we send invitations`,
    blocks: [
      { p: 'Hello,' },
      {
        p: `We've had a look at the guest list${eventName ? ` for ${eventName}` : ''} and spotted a few things that need fixing before we can send any invitations. Nothing has gone out to your guests yet.`,
      },
      { list: problems },
      { p: "Once these are sorted, just upload the file again and we'll take it from there." },
    ],
  };
}

export function escalationEmail(event, guest) {
  return {
    subject: `${tag(event)} ESCALATION [${guest.guest_code}]`,
    blocks: [
      { p: 'Hello,' },
      {
        p: `${guest.name} (${guest.guest_code}) is one of your VIP guests for ${event.event_name}, and we didn't hear back from them before RSVPs closed, despite ${guest.reminder_count === 1 ? 'a reminder' : guest.reminder_count > 1 ? `${numberWord(guest.reminder_count)} reminders` : 'our invitation'}. They are not counted in the final headcount.`,
      },
      { p: `You may want to reach out to them personally at ${guest.email}.` },
    ],
  };
}
