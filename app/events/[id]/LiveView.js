'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DIETARY_LABEL, truncate } from '@/lib/format';

const REFRESH_MS = 10_000;
const BUBBLE_MS = 8_000;
const CELL = 210; // space for one round table
const TABLE_R = 44;
const CHAIR_DIST = 70;
const CHAIR_R = 11;
const BENCH_GAP = 30;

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
  const tables = Array.from({ length: tableCount }, () => Array(10).fill(null));

  const freeIn = (t) => t.filter((s) => s === null).length;
  const place = (members) => {
    const size = members.length;
    let table = tables.find((t) => freeIn(t) >= size);
    const slots = [];
    if (table) {
      for (let i = 0; i < 10 && slots.length < size; i++) if (table[i] === null) slots.push([tables.indexOf(table), i]);
    } else {
      for (let ti = 0; ti < tables.length && slots.length < size; ti++)
        for (let i = 0; i < 10 && slots.length < size; i++) if (tables[ti][i] === null) slots.push([ti, i]);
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
  const [hover, setHover] = useState(null); // { guestId, memberIdx, x, y }
  const seenReplies = useRef(null);
  const wrapRef = useRef(null);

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
        if (isNew) fresh[g.id] = { text: truncate(g.latestReply.text, 46), until: Date.now() + BUBBLE_MS };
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

  // Geometry
  const cols = Math.min(layout.tables.length, 4);
  const rows = Math.ceil(layout.tables.length / cols);
  const width = cols * CELL;
  const perBenchRow = Math.max(1, Math.floor((width - 40) / BENCH_GAP));
  const benchRows = Math.max(1, Math.ceil(layout.bench.length / perBenchRow));
  const benchTop = rows * CELL + 46; // set slightly apart, in the shadows
  const height = benchTop + 50 + benchRows * BENCH_GAP + 20;

  const chairPos = new Map(); // guestId → {x, y} of the guest's own chair
  const chairs = [];
  layout.tables.forEach((table, ti) => {
    const cx = (ti % cols) * CELL + CELL / 2;
    const cy = Math.floor(ti / cols) * CELL + CELL / 2;
    table.forEach((slot, i) => {
      const angle = (i * 36 - 90) * (Math.PI / 180);
      const x = cx + Math.cos(angle) * CHAIR_DIST;
      const y = cy + Math.sin(angle) * CHAIR_DIST;
      chairs.push({ key: `t${ti}-${i}`, x, y, slot });
      if (slot?.isGuest) chairPos.set(slot.guest.id, { x, y });
    });
  });
  const benchChairs = layout.bench.map((slot, i) => {
    const x = 20 + BENCH_GAP / 2 + (i % perBenchRow) * BENCH_GAP;
    const y = benchTop + 50 + Math.floor(i / perBenchRow) * BENCH_GAP + BENCH_GAP / 2 - 6;
    if (slot.isGuest) chairPos.set(slot.guest.id, { x, y });
    return { key: `b${i}`, x, y, slot };
  });

  function chairFill(slot) {
    if (!slot) return COLORS.empty;
    if (slot.ds === 'seated') return slot.isGuest ? COLORS.seated : COLORS.plusOne;
    if (slot.ds === 'waitlisted') return slot.isGuest ? COLORS.seated : COLORS.plusOne;
    if (slot.ds === 'waiting') return COLORS.waiting;
    return COLORS.declined;
  }

  function showHover(e, slot) {
    if (!slot || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    setHover({
      guestId: slot.guest.id,
      memberName: slot.member?.name,
      isGuest: slot.isGuest,
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      maxX: rect.width,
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
            y={y + 3}
            textAnchor="middle"
            fontSize={slot.isGuest ? 8 : 7.5}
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
    <div className="page">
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
        {!event.seatingFinal && (
          <p className="muted small" style={{ margin: '0 0 12px' }}>
            Seats are held in reply order (VIPs first) and confirmed when RSVPs close.
          </p>
        )}

        <div className="venue" ref={wrapRef} onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="Seating plan">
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
                cx={(ti % cols) * CELL + CELL / 2}
                cy={Math.floor(ti / cols) * CELL + CELL / 2}
                r={CELL * 0.52}
                fill="url(#pool)"
              />
            ))}

            {/* Tables */}
            {layout.tables.map((_, ti) => {
              const cx = (ti % cols) * CELL + CELL / 2;
              const cy = Math.floor(ti / cols) * CELL + CELL / 2;
              return (
                <g key={`table${ti}`}>
                  <circle cx={cx} cy={cy} r={TABLE_R} fill="url(#tabletop)" stroke="rgba(224,180,90,0.45)" strokeWidth={1} />
                  <circle cx={cx} cy={cy} r={TABLE_R - 6} fill="none" stroke="rgba(224,180,90,0.12)" strokeWidth={0.8} />
                  <circle cx={cx} cy={cy - 14} r={2.2} fill="#f6d58a" filter="url(#glow-brass)" />
                  <text
                    x={cx}
                    y={cy + 10}
                    textAnchor="middle"
                    fontSize={18}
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

            {/* Waitlist bench */}
            <g>
              <rect
                x={10}
                y={benchTop}
                width={width - 20}
                height={height - benchTop - 10}
                rx={14}
                fill="#0a0806"
                stroke="rgba(243,233,216,0.07)"
                strokeDasharray="3 5"
              />
              <text
                x={26}
                y={benchTop + 28}
                fontSize={9}
                letterSpacing="2.4"
                fill="#9a8e7b"
                fontFamily="var(--font-sans), Inter, Arial, sans-serif"
                fontWeight={500}
              >
                WAITLIST BENCH
              </text>
              {layout.bench.length === 0 && (
                <text x={26} y={benchTop + 62} fontSize={11} fill="#6b6152" fontFamily="var(--font-sans), Inter, Arial, sans-serif">
                  No one on the waitlist
                </text>
              )}
              {benchChairs.map(renderChair)}
            </g>

            {/* Speech bubbles */}
            {Object.entries(bubbles).map(([guestId, b]) => {
              const pos = chairPos.get(guestId);
              if (!pos) return null;
              const w = Math.min(b.text.length * 5.6 + 20, 250);
              const h = 26;
              const bx = Math.max(4, Math.min(pos.x - w / 2, width - w - 4));
              const by = Math.max(4, pos.y - CHAIR_R - h - 10);
              return (
                <g key={`bubble-${guestId}`} className="bubble" pointerEvents="none">
                  <g filter="url(#bubble-shadow)">
                    <rect x={bx} y={by} width={w} height={h} rx={13} fill={COLORS.cream} />
                    <path d={`M ${pos.x - 6} ${by + h - 1} L ${pos.x} ${by + h + 7} L ${pos.x + 6} ${by + h - 1} Z`} fill={COLORS.cream} />
                  </g>
                  <text
                    x={bx + w / 2}
                    y={by + 17}
                    textAnchor="middle"
                    fontSize={10.5}
                    fill="#1a140d"
                    fontFamily="var(--font-sans), Inter, Arial, sans-serif"
                  >
                    “{b.text}”
                  </text>
                </g>
              );
            })}
          </svg>

          {hoverGuest && (
            <div
              className="tooltip"
              style={{
                left: Math.max(8, Math.min(hover.x + 14, (hover.maxX || 600) - 268)),
                top: hover.y + 14,
              }}
            >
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
              {hoverGuest.latestReply && <div className="tt-quote">“{truncate(hoverGuest.latestReply.text, 140)}”</div>}
            </div>
          )}
        </div>

        {layout.unplaced.length > 0 && (
          <p className="muted small" style={{ marginTop: 10 }}>
            Also on the list, without a spare chair to show them at:{' '}
            {layout.unplaced.map((g) => `${g.name} (${STATUS_TEXT[g.ds].toLowerCase()})`).join(', ')}.
          </p>
        )}
        <p className="muted small" style={{ marginTop: 10 }}>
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
