// Reads a guest's reply with Gemini and returns strict, cleaned-up JSON.
import 'server-only';
import { env } from './env';
import { DIETARY, partyMembers } from './format';

const MODEL = 'gemini-3.5-flash';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const INTENTS = ['attending', 'declined', 'unclear', 'opt_out', 'out_of_office'];
const PARKING = ['yes', 'no', 'not_mentioned'];

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    intent: { type: 'STRING', enum: INTENTS },
    plus_ones_count: { type: 'INTEGER' },
    plus_ones: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          dietary: { type: 'STRING', enum: DIETARY },
          allergies: { type: 'STRING' },
        },
        required: ['name', 'dietary', 'allergies'],
      },
    },
    guest_dietary: { type: 'STRING', enum: DIETARY },
    guest_allergies: { type: 'STRING' },
    accessibility_needs: { type: 'STRING' },
    parking: { type: 'STRING', enum: PARKING },
    late_arrival: { type: 'STRING' },
    replied_on_behalf: { type: 'BOOLEAN' },
    replied_by: { type: 'STRING' },
    host_notes: { type: 'STRING' },
  },
  required: [
    'intent',
    'plus_ones_count',
    'plus_ones',
    'guest_dietary',
    'guest_allergies',
    'accessibility_needs',
    'parking',
    'late_arrival',
    'replied_on_behalf',
    'replied_by',
    'host_notes',
  ],
};

const INSTRUCTIONS = `You read RSVP replies for Basil & Brass Events, an events agency in Pune, India.
Each reply is written by a guest (or someone on their behalf) answering an invitation that asked:
are you coming, are you bringing anyone (and their name), any dietary needs or allergies, and will you need parking.

Replies may be in English, Hindi, Hinglish (Hindi in Latin letters) or Marathi, and may be casual or brief.
Examples: "haan aa raha hoon, wife bhi aayegi, dono veg" = attending with 1 plus-one, both vegetarian.
"nahi jamnar" / "yeta yenar nahi" (Marathi) = declined. "pakka nahi pata, check karke batata hoon" = unclear.

Return ONLY JSON matching the schema. Rules:
- intent:
  - "attending": a clear yes.
  - "declined": a clear no.
  - "unclear": maybe, not sure yet, let me check, depends, asks a question without answering, or anything you can't confidently call yes or no.
  - "opt_out": they ask to stop emailing them, unsubscribe, or to be left alone (with or without declining).
  - "out_of_office": an automatic away / out-of-office / vacation auto-reply. This is NOT a real answer.
- plus_ones_count: number of extra people they are bringing (not counting the guest). 0 if none or not attending.
  "my wife and I" = 1. "me and my two kids" = 2. "+1" = 1.
- plus_ones: one entry per extra person, in the same count as plus_ones_count. Use their name if given, otherwise "".
- Dietary categories: vegetarian, vegan, eggetarian (vegetarian who eats eggs), jain (no onion, garlic, root vegetables),
  pescatarian, non_vegetarian, no_preference. "veg" = vegetarian, "non-veg" = non_vegetarian. Use no_preference if not mentioned.
  If they say "we're both veg", apply it to everyone it covers.
- Allergies: short plain description (e.g. "severe peanut allergy"), "" if none. Food intolerances count.
- accessibility_needs: e.g. wheelchair access, elderly parent needs a seat near the entrance. "" if none.
- parking: "yes", "no", or "not_mentioned".
- late_arrival: short note if they say they'll arrive late (e.g. "around 9 pm, after a flight"), else "".
- replied_on_behalf: true if someone else wrote for the guest (assistant, secretary, spouse writing "on behalf of").
  replied_by: who wrote it, e.g. "Anita, his assistant", else "".
- host_notes: anything else the host should know (special occasions, requests, questions, seating wishes), in one short
  English sentence, else "".
- If "What we already have on file" is provided and this message is a correction or addition, return the COMPLETE
  updated picture (keep earlier details that weren't changed, apply what's new).
- Write every text field in clear English, even when the reply is in another language.`;

function clean(text, max = 400) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalise(raw) {
  const intent = INTENTS.includes(raw?.intent) ? raw.intent : 'unclear';
  const dietOf = (d) => (DIETARY.includes(d) ? d : 'no_preference');
  let plusOnes = Array.isArray(raw?.plus_ones) ? raw.plus_ones : [];
  let count = Number.isInteger(raw?.plus_ones_count) && raw.plus_ones_count >= 0 ? raw.plus_ones_count : plusOnes.length;
  count = Math.min(Math.max(count, plusOnes.length), 20);
  plusOnes = plusOnes.slice(0, count).map((p) => ({
    name: clean(p?.name, 80),
    dietary: dietOf(p?.dietary),
    allergies: clean(p?.allergies, 200),
  }));
  while (plusOnes.length < count) plusOnes.push({ name: '', dietary: 'no_preference', allergies: '' });

  const attending = intent === 'attending';
  return {
    intent,
    plus_ones_count: attending ? count : 0,
    plus_ones: attending ? plusOnes : [],
    guest_dietary: dietOf(raw?.guest_dietary),
    guest_allergies: clean(raw?.guest_allergies, 200),
    accessibility_needs: clean(raw?.accessibility_needs, 300),
    parking: PARKING.includes(raw?.parking) ? raw.parking : 'not_mentioned',
    late_arrival: clean(raw?.late_arrival, 200),
    replied_on_behalf: raw?.replied_on_behalf === true,
    replied_by: clean(raw?.replied_by, 120),
    host_notes: clean(raw?.host_notes, 400),
  };
}

function onFile(guest) {
  if (!guest || guest.status === 'pending') return null;
  const members = partyMembers(guest);
  return JSON.stringify({
    status: guest.status,
    plus_ones: members.filter((m) => !m.isGuest).map((m) => ({ name: m.name, dietary: m.dietary, allergies: m.allergies })),
    guest_dietary: guest.dietary,
    guest_allergies: guest.allergies || '',
    accessibility_needs: guest.accessibility_needs || '',
    parking: guest.parking,
    late_arrival: guest.late_arrival || '',
    host_notes: guest.host_notes || '',
  });
}

/**
 * Read one reply. Throws if Gemini can't be reached or returns something unusable.
 */
export async function readReply({ eventName, guest, replyText }) {
  const known = onFile(guest);
  const prompt = [
    `Event: ${eventName}`,
    `Guest: ${guest.name}`,
    known ? `What we already have on file for this guest: ${known}` : 'This is the first reply we have from this guest.',
    '',
    'Their message:',
    '"""',
    replyText.slice(0, 6000),
    '"""',
  ].join('\n');

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA },
    }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Gemini ${res.status}: ${body?.error?.message || 'no details'}`);
  }
  const parts = body?.candidates?.[0]?.content?.parts || [];
  const text = parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
  if (!text) throw new Error('Gemini returned an empty answer');

  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new Error('Gemini returned something that was not JSON');
  }
  return normalise(parsed);
}
