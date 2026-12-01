'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DIETARY_LABEL, truncate } from '@/lib/format';

const REFRESH_MS = 10_000;
const BUBBLE_MS = 8_000;
// Fixed sizes (in screen pixels) so the plan looks the same for 6 seats or 120.
const CELL = 214; // square space for one table and its chairs (~200px across)
const COLS = 3; // tables per row
const TABLE_R = 46; // tabletop
const CHAIR_DIST = 78; // centre of table → centre of chair
const CHAIR_R = 19; // ~40px chairs
const BENCH_COLS = 4;
const BENCH_GAP = 48;
const BUBBLE_MAX_W = 200;

const COLORS = {
  seated: '#56a86b', // basil, glowing
  plusOne: '#3a8550',
  waiting: '#4a4136', // dim
  declined: '#1d1814', // stays dark
  empty: '#17130f',
  brass: '#e0b45a',
  line: 'rgba(243,233,216,0.12)',
  table: '#2a2119',
  cream: '#f3e9d8',
};

// ── Helpers ─────────────────────────────────────────────────

function displayStatus(g, seatingFinal) {
  if (g.finalStatus === 'ATTENDING') return 'seated';
  if (g.finalStatus === 'WAITLISTED') return 'waitlisted';
  if (!seatingFinal && (g.status === 'pending' || g.status === 'unclear')) return 'waiting';
  if (seatingFinal && g.finalStatus === 'NO_REPLY') return 'waiting';
  return 'declined';
}

const STATUS_TEXT = {
  seated: 'Attending',
  waitlisted: 'Waitlisted',
  waiting: 'Waiting to hear',
  declined: 'Not attending',
};

function statusDetail(g, ds, seatingFinal) {
  if (ds === 'seated') return seatingFinal ? 'Attending (seat confirmed)' : 'Attending (seat held until RSVPs close)';
  if (ds === 'waitlisted') return seatingFinal ? 'On the waitlist' : 'Said yes, but over capacity right now';
  if (ds === 'waiting') {
    if (g.status === 'unclear') return 'Reply was unclear; we asked them to confirm';
    if (g.outOfOffice) return 'Away (out-of-office auto-reply)';
    return g.reminders ? `No reply yet (${g.reminders} reminder${g.reminders === 1 ? '' : 's'} sent)` : 'No reply yet';
  }
  if (g.status === 'opted_out') return 'Asked not to be contacted';
  if (g.status === 'unclear') return 'Reply stayed unclear (counted as not attending)';
  return 'Declined';
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function seatOrder(a, b) {
  if (a.vip !== b.vip) return a.vip ? -1 : 1;
  const ta = a.repliedAt ? new Date(a.repliedAt).getTime() : Infinity;
  const tb = b.repliedAt ? new Date(b.repliedAt).getTime() : Infinity;
  return ta - tb;
}

function formatCountdown(ms) {
  if (ms <= 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function partyDiet(party) {
  const counts = {};
  for (const p of party) {
    const label = DIETARY_LABEL[p.dietary] || DIETARY_LABEL.no_preference;
    counts[label] = (counts[label] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([k, n]) => (party.length > 1 ? `${n} ${k.toLowerCase()}` : k))
    .join(', ');
}

/** Places parties onto round tables of 10, keeping each party together where possible. */
function buildLayout(guests, capacity, seatingFinal) {
  const tableCount = Math.max(1, Math.ceil(capacity / 10));
  const tables = Array.from({ length: tableCount }, (_, ti) =>
    Array(ti < tableCount - 1 ? 10 : Math.max(1, capacity - 10 * (tableCount - 1))).fill(null)
  );

  const freeIn = (t) => t.filter((s) => s === null).length;
  const place = (members) => {
    const size = members.length;
    let table = tables.find((t) => freeIn(t) >= size);
    const slots = [];
    if (table) {
      for (let i = 0; i < table.length && slots.length < size; i++) if (table[i] === null) slots.push([tables.indexOf(table), i]);
    } else {
      for (let ti = 0; ti < tables.length && slots.length < size; ti++)
        for (let i = 0; i < tables[ti].length && slots.length < size; i++) if (tables[ti][i] === null) slots.push([ti, i]);
    }
    if (slots.length < size) return false;
    members.forEach((m, k) => {
      const [ti, i] = slots[k];
      tables[ti][i] = m;
    });
    return true;
  };

  const withStatus = guests.map((g) => ({ ...g, ds: displayStatus(g, seatingFinal) }));
  const seated = withStatus.filter((g) => g.ds === 'seated').sort(seatOrder);
  const waitlisted = withStatus.filter((g) => g.ds === 'waitlisted').sort(seatOrder);
  const waiting = withStatus.filter((g) => g.ds === 'waiting');
  const declined = withStatus.filter((g) => g.ds === 'declined');
  const unplaced = [];

  for (const g of seated) {
    const members = g.party.map((p, idx) => ({ guest: g, member: p, isGuest: idx === 0, ds: 'seated' }));
    if (!place(members)) unplaced.push(g);
  }
  for (const g of [...waiting, ...declined]) {
    if (!place([{ guest: g, member: g.party[0], isGuest: true, ds: g.ds }])) unplaced.push(g);
  }

  const bench = waitlisted.flatMap((g) => g.party.map((p, idx) => ({ guest: g, member: p, isGuest: idx === 0, ds: 'waitlisted' })));

  return { tables, bench, unplaced, all: withStatus };
}

// ── Component ───────────────────────────────────────────────

export default function LiveView({ id }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0); // server clock minus browser clock
  const [now, setNow] = useState(() => Date.now());
  const [bubbles, setBubbles] = useState({}); // guestId → { text, until }
  const [hover, setHover] = useState(null); // { guestId, memberName, isGuest, x, y } (x, y = mouse position on screen)
  const [showList, setShowList] = useState(false);
  const seenReplies = useRef(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${id}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!json?.ok) {
        setError(json?.message || "We couldn't load this event just now. We'll keep trying.");
        return;
      }
      setError('');
      setOffset(new Date(json.now).getTime() - Date.now());

      // Speech bubbles for replies we haven't seen yet (or very recent ones on first load).
      const first = seenReplies.current === null;
      const seen = seenReplies.current || new Map();
      const fresh = {};
      const serverNow = new Date(json.now).getTime();
      for (const g of json.guests) {
        if (!g.latestReply) continue;
        const prev = seen.get(g.id);
        const isNew = first ? serverNow - new Date(g.latestReply.at).getTime() < 90_000 : prev !== g.latestReply.id;
        if (isNew) fresh[g.id] = { text: truncate(g.latestReply.text, 160), until: Date.now() + BUBBLE_MS };
        seen.set(g.id, g.latestReply.id);
      }
      seenReplies.current = seen;
      if (Object.keys(fresh).length) setBubbles((b) => ({ ...b, ...fresh }));
      setData(json);
    } catch {
      setError("We couldn't reach the server just now. We'll keep trying.");
    }
  }, [id]);

  useEffect(() => {
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      setBubbles((b) => {
        const entries = Object.entries(b).filter(([, v]) => v.until > Date.now());
        return entries.length === Object.keys(b).length ? b : Object.fromEntries(entries);
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const layout = useMemo(
    () => (data ? buildLayout(data.guests, data.event.capacity, data.event.seatingFinal) : null),
    [data]
  );

  if (!data) {
    return (
      <div className="page">
        <div className="card center">
          <p className="muted">{error || 'Setting the tables…'}</p>
        </div>
      </div>
    );
  }

  const { event } = data;
  const serverNow = now + offset;
  const msLeft = new Date(event.closesAt).getTime() - serverNow;

  const counts = { seated: 0, seats: 0, waiting: 0, declined: 0, waitlisted: 0 };
  for (const g of layout.all) {
    counts[g.ds]++;
    if (g.ds === 'seated') counts.seats += g.party.length;
  }

  // Geometry: fixed-size tables, 3 per row
  const cols = Math.min(layout.tables.length, COLS);
  const rows = Math.ceil(layout.tables.length / cols);
  const width = cols * CELL;
  const height = rows * CELL;
  const centre = (ti) => ({ cx: (ti % cols) * CELL + CELL / 2, cy: Math.floor(ti / cols) * CELL + CELL / 2 });

  const benchCols = Math.min(BENCH_COLS, Math.max(1, layout.bench.length));
  const benchRows = Math.max(1, Math.ceil(layout.bench.length / BENCH_COLS));
  const benchWidth = Math.max(benchCols, BENCH_COLS) * BENCH_GAP + 8;
  const benchHeight = benchRows * BENCH_GAP + 8 + 50; // room under the chairs for one reply bubble

  const chairPos = new Map(); // guestId → where the guest's own chair is
  const chairs = [];
  layout.tables.forEach((table, ti) => {
    const { cx, cy } = centre(ti);
    const step = 360 / table.length;
    table.forEach((slot, i) => {
      const angle = (i * step - 90) * (Math.PI / 180);
      const x = cx + Math.cos(angle) * CHAIR_DIST;
      const y = cy + Math.sin(angle) * CHAIR_DIST;
      chairs.push({ key: `t${ti}-${i}`, x, y, slot });
      if (slot?.isGuest) chairPos.set(slot.guest.id, { area: 'tables', table: ti, x, y, cx, cy });
    });
  });
  const benchChairs = layout.bench.map((slot, i) => {
    const x = 4 + BENCH_GAP / 2 + (i % BENCH_COLS) * BENCH_GAP;
    const y = 4 + BENCH_GAP / 2 + Math.floor(i / BENCH_COLS) * BENCH_GAP;
    if (slot.isGuest) chairPos.set(slot.guest.id, { area: 'bench', row: Math.floor(i / BENCH_COLS), x, y });
    return { key: `b${i}`, x, y, slot };
  });

  // Reply bubbles: the newest one per table (and one on the bench), kept inside its own table's space.
  const newestPerArea = new Map();
  for (const [guestId, b] of Object.entries(bubbles)) {
    const pos = chairPos.get(guestId);
    if (!pos) continue;
    const areaKey = pos.area === 'bench' ? 'bench' : `t${pos.table}`;
    const current = newestPerArea.get(areaKey);
    if (!current || b.until > current.b.until) newestPerArea.set(areaKey, { guestId, b, pos });
  }
  function bubbleBox({ b, pos }, areaW, areaH) {
    const w = Math.min(BUBBLE_MAX_W, Math.round(b.text.length * 6.1 + 34));
    let minX = 6;
    let maxX = areaW - 6;
    if (pos.area === 'tables') {
      minX = pos.cx - CELL / 2 + 6;
      maxX = pos.cx + CELL / 2 - 6;
    }
    const left = Math.max(minX, Math.min(pos.x - w / 2, maxX - w));
    // Point towards the middle of the table: chairs on top get the bubble below them, chairs below get it above.
    const below = pos.area === 'tables' ? pos.y <= pos.cy : pos.row === 0;
    const tail = Math.max(12, Math.min(pos.x - left, w - 12));
    return {
      style: {
        left: `${(left / areaW) * 100}%`,
        width: w,
        top: below ? `${((pos.y + CHAIR_R + 9) / areaH) * 100}%` : undefined,
        bottom: below ? undefined : `${((areaH - (pos.y - CHAIR_R - 9)) / areaH) * 100}%`,
      },
      below,
      tail,
    };
  }
  function renderBubble(entry, areaW, areaH) {
    const { style, below, tail } = bubbleBox(entry, areaW, areaH);
    return (
      <div key={`bubble-${entry.guestId}`} className={`reply-bubble ${below ? 'below' : 'above'}`} style={style}>
        <span className="reply-bubble-text">“{entry.b.text}”</span>
        <i className="reply-bubble-tail" style={{ left: tail }} />
      </div>
    );
  }

  function chairFill(slot) {
    if (!slot) return COLORS.empty;
    if (slot.ds === 'seated') return slot.isGuest ? COLORS.seated : COLORS.plusOne;
    if (slot.ds === 'waitlisted') return slot.isGuest ? COLORS.seated : COLORS.plusOne;
    if (slot.ds === 'waiting') return COLORS.waiting;
    return COLORS.declined;
  }

  function showHover(e, slot) {
    if (!slot) return;
    setHover({
      guestId: slot.guest.id,
      memberName: slot.member?.name,
      isGuest: slot.isGuest,
      x: e.clientX,
      y: e.clientY,
    });
  }

  function renderChair({ key, x, y, slot }) {
    const fill = chairFill(slot);
    const vip = slot?.isGuest && slot.guest.vip;
    const dark = slot && (slot.ds === 'seated' || slot.ds === 'waitlisted');
    return (
      <g
        key={key}
        onMouseEnter={(e) => showHover(e, slot)}
        onMouseMove={(e) => showHover(e, slot)}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => showHover(e, slot)}
        style={{ cursor: slot ? 'pointer' : 'default' }}
      >
        {vip && (
          <circle
            className="vip-ring"
            cx={x}
            cy={y}
            r={CHAIR_R + 4}
            fill="none"
            stroke={COLORS.brass}
            strokeWidth={2.4}
            filter="url(#glow-brass)"
          />
        )}
        <circle
          key={slot ? `${slot.ds}-${slot.isGuest}` : 'empty'}
          className={`chair-dot${dark ? ' chair-lit' : ''}`}
          cx={x}
          cy={y}
          r={CHAIR_R}
          fill={fill}
          stroke={!slot ? COLORS.line : slot.ds === 'declined' ? 'rgba(243,233,216,0.08)' : slot.ds === 'waiting' ? 'rgba(243,233,216,0.14)' : 'none'}
          strokeWidth={1}
          filter={slot?.ds === 'seated' ? 'url(#glow-basil)' : undefined}
          opacity={slot?.ds === 'waitlisted' ? 0.6 : 1}
        />
        {slot && (
          <text
            x={x}
            y={y + (slot.isGuest ? 4 : 4.5)}
            textAnchor="middle"
            fontSize={slot.isGuest ? 11 : 13}
            fontFamily="Inter, Arial, sans-serif"
            fontWeight={600}
            fill={dark ? COLORS.cream : slot.ds === 'declined' ? '#4a4136' : '#a89c88'}
            pointerEvents="none"
          >
            {slot.isGuest ? initials(slot.guest.name) : '+'}
          </text>
        )}
      </g>
    );
  }

  const hoverGuest = hover ? layout.all.find((g) => g.id === hover.guestId) : null;

  return (
    <div className="page live">
      <p className="eyebrow">Live seating · {event.code}</p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <h1 style={{ marginBottom: 0 }}>{event.name}</h1>
        <div className="spacer" />
        <div className="countdown">
          {event.status === 'closed' ? (
            <>
              <span className="label">RSVPs</span>
              <span className="time">Closed</span>
            </>
          ) : msLeft > 0 ? (
            <>
              <span className="label">RSVPs close in</span>
              <span className="time">{formatCountdown(msLeft)}</span>
            </>
          ) : (
            <>
              <span className="label">RSVPs</span>
              <span className="time small-time">Closing now…</span>
            </>
          )}
        </div>
      </div>

      {error && <div className="notice warning">{error}</div>}

      <div className="facts">
        <div className="fact">
          <div className="label">Seats taken</div>
          <div className="value">
            {counts.seats} <span className="small muted">of {event.capacity}</span>
          </div>
        </div>
        <div className="fact">
          <div className="label">Attending guests</div>
          <div className="value">{counts.seated}</div>
        </div>
        <div className="fact">
          <div className="label">Waiting to hear</div>
          <div className="value">{counts.waiting}</div>
        </div>
        <div className="fact">
          <div className="label">Not attending</div>
          <div className="value">{counts.declined}</div>
        </div>
        <div className="fact">
          <div className="label">Waitlist</div>
          <div className="value">{counts.waitlisted}</div>
        </div>
      </div>

      <div className="card venue-card fade-in">
        <div className="legend">
          <span><i style={{ background: COLORS.seated, boxShadow: '0 0 10px rgba(79,154,98,0.8)' }} /> Attending</span>
          <span><i style={{ background: COLORS.plusOne, boxShadow: '0 0 8px rgba(47,107,63,0.8)' }} /> Plus-one</span>
          <span><i style={{ background: COLORS.waiting }} /> Waiting</span>
          <span><i style={{ background: COLORS.declined, border: '1px solid rgba(243,233,216,0.12)' }} /> Not attending</span>
          <span><i style={{ background: 'transparent', boxShadow: `0 0 0 2px ${COLORS.brass}, 0 0 10px rgba(224,180,90,0.7)` }} /> VIP</span>
          <span><i style={{ background: COLORS.empty, border: `1px solid ${COLORS.line}` }} /> Empty seat</span>
        </div>
        <div className="venue-layout" onMouseLeave={() => setHover(null)}>
        <div className="venue">
          <div className="plan-wrap" style={{ width }}>
          <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="Seating plan">
            <defs>
              <radialGradient id="pool">
                <stop offset="0%" stopColor="#e0b45a" stopOpacity="0.32" />
                <stop offset="45%" stopColor="#c9a227" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#c9a227" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="tabletop" cx="45%" cy="40%">
                <stop offset="0%" stopColor="#3a2e22" />
                <stop offset="100%" stopColor="#1e1812" />
              </radialGradient>
              <filter id="glow-basil" x="-100%" y="-100%" width="300%" height="300%">
                <feGaussianBlur stdDeviation="3.2" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <filter id="glow-brass" x="-100%" y="-100%" width="300%" height="300%">
                <feGaussianBlur stdDeviation="2.4" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <filter id="bubble-shadow" x="-20%" y="-50%" width="140%" height="220%">
                <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#000" floodOpacity="0.55" />
              </filter>
            </defs>

            {/* Pools of candlelight */}
            {layout.tables.map((_, ti) => (
              <circle
                key={`pool${ti}`}
                className="pool"
                style={{ animationDelay: `${(ti % 5) * -1.3}s` }}
                cx={centre(ti).cx}
                cy={centre(ti).cy}
                r={CELL * 0.52}
                fill="url(#pool)"
              />
            ))}

            {/* Tables */}
            {layout.tables.map((_, ti) => {
              const { cx, cy } = centre(ti);
              return (
                <g key={`table${ti}`}>
                  <circle cx={cx} cy={cy} r={TABLE_R} fill="url(#tabletop)" stroke="rgba(224,180,90,0.45)" strokeWidth={1} />
                  <circle cx={cx} cy={cy} r={TABLE_R - 6} fill="none" stroke="rgba(224,180,90,0.12)" strokeWidth={0.8} />
                  <circle cx={cx} cy={cy - 15} r={2.2} fill="#f6d58a" filter="url(#glow-brass)" />
                  <text
                    x={cx}
                    y={cy + 10}
                    textAnchor="middle"
                    fontSize={17}
                    fill={COLORS.cream}
                    fontFamily="var(--font-serif), 'Cormorant Garamond', Georgia, serif"
                    fontStyle="italic"
                    fontWeight={500}
                  >
                    Table {ti + 1}
                  </text>
                </g>
              );
            })}
            {chairs.map(renderChair)}
          </svg>
          {[...newestPerArea.entries()].filter(([k]) => k !== 'bench').map(([, entry]) => renderBubble(entry, width, height))}
          </div>
        </div>

        {/* Waitlist bench: set slightly apart, in the shadows */}
        <div className="venue bench">
          <div className="bench-label">Waitlist bench</div>
          {layout.bench.length === 0 ? (
            <p className="bench-empty">No one on the waitlist</p>
          ) : (
            <div className="plan-wrap" style={{ width: benchWidth }}>
              <svg viewBox={`0 0 ${benchWidth} ${benchHeight}`} width={benchWidth} height={benchHeight} role="img" aria-label="Waitlist bench">
                {benchChairs.map(renderChair)}
              </svg>
              {newestPerArea.has('bench') && renderBubble(newestPerArea.get('bench'), benchWidth, benchHeight)}
            </div>
          )}
        </div>
        </div>

        {hoverGuest && (
          <HoverCard x={hover.x} y={hover.y}>
              <div className="tt-name">
                {hover.isGuest ? hoverGuest.name : hover.memberName}
                {hover.isGuest && hoverGuest.vip && <span className="pill vip" style={{ marginLeft: 8 }}>VIP</span>}
              </div>
              {!hover.isGuest && <div className="tt-sub">Guest of {hoverGuest.name}</div>}
              <div className="tt-sub">{statusDetail(hoverGuest, hoverGuest.ds, event.seatingFinal)}</div>
              {hoverGuest.ds === 'seated' || hoverGuest.ds === 'waitlisted' ? (
                <div className="tt-row">
                  <strong>Dietary:</strong>{' '}
                  {hover.isGuest
                    ? partyDiet(hoverGuest.party)
                    : DIETARY_LABEL[hoverGuest.party.find((p) => p.name === hover.memberName)?.dietary] || 'No preference'}
                </div>
              ) : null}
              {hoverGuest.party.some((p) => p.allergies) && (
                <div className="tt-row tt-flag">
                  <strong>Allergies:</strong>{' '}
                  {hoverGuest.party
                    .filter((p) => p.allergies)
                    .map((p) => (hoverGuest.party.length > 1 ? `${p.name}: ${p.allergies}` : p.allergies))
                    .join('; ')}
                </div>
              )}
              {hoverGuest.accessibility && (
                <div className="tt-row tt-flag">
                  <strong>Accessibility:</strong> {hoverGuest.accessibility}
                </div>
              )}
              {hoverGuest.lateArrival && (
                <div className="tt-row">
                  <strong>Arriving late:</strong> {hoverGuest.lateArrival}
                </div>
              )}
              {hoverGuest.parking === 'yes' && <div className="tt-row">Needs parking</div>}
              {hoverGuest.notes && (
                <div className="tt-row">
                  <strong>Notes:</strong> {hoverGuest.notes}
                </div>
              )}
              {hoverGuest.latestReply && <div className="tt-quote">“{hoverGuest.latestReply.text}”</div>}
          </HoverCard>
        )}

        <div className="plan-summary">
          <span>{counts.waiting} waiting to hear</span>
          <span className="dot">·</span>
          <span>{counts.declined} not attending</span>
          {counts.waitlisted > 0 && (
            <>
              <span className="dot">·</span>
              <span>{counts.waitlisted} on the waitlist</span>
            </>
          )}
          <span className="dot">·</span>
          <button type="button" className="link-button" aria-expanded={showList} onClick={() => setShowList((v) => !v)}>
            {showList ? 'Hide full guest list' : 'Show full guest list'}
          </button>
        </div>
        {showList && (
          <div className="table-wrap compact-list fade-in">
            <table className="list compact">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Seats</th>
                  <th>Dietary</th>
                </tr>
              </thead>
              <tbody>
                {layout.all.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <strong>{g.name}</strong>
                      {g.vip && <span className="pill vip" style={{ marginLeft: 6 }}>VIP</span>}
                    </td>
                    <td>
                      <span className={`pill ${{ seated: 'attending', waiting: 'waiting', declined: 'declined', waitlisted: 'waitlisted' }[g.ds]}`}>
                        {STATUS_TEXT[g.ds]}
                      </span>
                    </td>
                    <td>{g.ds === 'seated' ? g.party.length : '—'}</td>
                    <td>{g.ds === 'seated' || g.ds === 'waitlisted' ? partyDiet(g.party) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small" style={{ marginTop: 10 }}>
          {!event.seatingFinal && 'Seats are held in reply order (VIPs first) and confirmed when RSVPs close. '}
          Updates every 10 seconds. Hover over (or tap) a chair for details.
        </p>
      </div>

      <div className="card">
        <h2>Guest list</h2>
        <div className="table-wrap">
          <table className="list">
            <thead>
              <tr>
                <th>ID</th>
                <th>Guest</th>
                <th>Status</th>
                <th>Seats</th>
                <th>Dietary</th>
                <th>Notes</th>
                <th>Latest reply</th>
              </tr>
            </thead>
            <tbody>
              {layout.all.map((g) => {
                const pillClass = { seated: 'attending', waiting: 'waiting', declined: 'declined', waitlisted: 'waitlisted' }[g.ds];
                const notes = [
                  ...g.party.filter((p) => p.allergies).map((p) => `Allergy: ${p.allergies}`),
                  g.accessibility && `Accessibility: ${g.accessibility}`,
                  g.lateArrival && `Late: ${g.lateArrival}`,
                  g.parking === 'yes' && 'Needs parking',
                  g.repliedBy && `Replied by ${g.repliedBy}`,
                  g.notes,
                ].filter(Boolean);
                const plusNames = g.party.slice(1).map((p) => p.name);
                return (
                  <tr key={g.id}>
                    <td className="muted">{g.code}</td>
                    <td>
                      <strong>{g.name}</strong>
                      {g.vip && <span className="pill vip" style={{ marginLeft: 6 }}>VIP</span>}
                      {plusNames.length > 0 && (g.ds === 'seated' || g.ds === 'waitlisted') && (
                        <div className="small muted">with {plusNames.join(', ')}</div>
                      )}
                    </td>
                    <td>
                      <span className={`pill ${pillClass}`}>{STATUS_TEXT[g.ds]}</span>
                      <div className="small muted">{statusDetail(g, g.ds, event.seatingFinal)}</div>
                    </td>
                    <td>{g.ds === 'seated' ? g.party.length : '—'}</td>
                    <td className="small">{g.ds === 'seated' || g.ds === 'waitlisted' ? partyDiet(g.party) : '—'}</td>
                    <td className="small">{notes.length ? notes.join(' · ') : '—'}</td>
                    <td className="small muted" style={{ maxWidth: 260 }}>
                      {g.latestReply ? `“${truncate(g.latestReply.text, 120)}”` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// The hover card follows the mouse and always stays fully inside the window.
function HoverCard({ x, y, children }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = x + 14;
    if (left + w > vw - 8) left = x - 14 - w;
    let top = y + 14;
    if (top + h > vh - 8) top = y - 14 - h;
    setPos({ left: Math.max(8, Math.min(left, vw - w - 8)), top: Math.max(8, Math.min(top, vh - h - 8)) });
  }, [x, y, children]);

  return createPortal(
    <div
      ref={ref}
      className="tooltip"
      style={{ position: 'fixed', left: pos?.left ?? x + 14, top: pos?.top ?? y + 14, visibility: pos ? 'visible' : 'hidden' }}
    >
      {children}
    </div>,
    document.body
  );
}
