// Shared wording helpers (safe to use on server and in the browser).

export const DIETARY = [
  'vegetarian',
  'vegan',
  'eggetarian',
  'jain',
  'pescatarian',
  'non_vegetarian',
  'no_preference',
];

export const DIETARY_LABEL = {
  vegetarian: 'Vegetarian',
  vegan: 'Vegan',
  eggetarian: 'Eggetarian',
  jain: 'Jain',
  pescatarian: 'Pescatarian',
  non_vegetarian: 'Non-vegetarian',
  no_preference: 'No preference',
};

export function dietLabel(key) {
  return DIETARY_LABEL[key] || DIETARY_LABEL.no_preference;
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export function numberWord(n) {
  return WORDS[n] ?? String(n);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function listJoin(items) {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

export function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'there';
}

export function truncate(text, max) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

// Everyone in a guest's party with their dietary choice: [{name, dietary, allergies, isGuest}]
export function partyMembers(guest) {
  const members = [
    { name: guest.name, dietary: guest.dietary || 'no_preference', allergies: guest.allergies || '', isGuest: true },
  ];
  const plus = Array.isArray(guest.plus_ones) ? guest.plus_ones : [];
  const count = Math.max(guest.plus_ones_count || 0, plus.length);
  for (let i = 0; i < count; i++) {
    const p = plus[i] || {};
    members.push({
      name: p.name && String(p.name).trim() ? String(p.name).trim() : `${firstName(guest.name)}'s guest`,
      dietary: p.dietary || 'no_preference',
      allergies: p.allergies || '',
      isGuest: false,
    });
  }
  return members;
}
