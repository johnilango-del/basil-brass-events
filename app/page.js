'use client';

import { useRef, useState } from 'react';

const SORRY = "We couldn't reach our system just now. Please check your internet connection and try again.";

async function postFile(url, file) {
  const form = new FormData();
  form.append('file', file);
  try {
    const res = await fetch(url, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    return data || { ok: false, problems: [SORRY] };
  } catch {
    return { ok: false, problems: [SORRY] };
  }
}

function minutesText(n) {
  if (!n) return '—';
  return `${n} minute${Number(n) === 1 ? '' : 's'}`;
}

export default function UploadPage() {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [over, setOver] = useState(false);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [check, setCheck] = useState(null);
  const [started, setStarted] = useState(null);
  const [startProblems, setStartProblems] = useState([]);

  async function choose(f) {
    if (!f) return;
    setFile(f);
    setCheck(null);
    setStarted(null);
    setStartProblems([]);
    setChecking(true);
    const data = await postFile('/api/check', f);
    if (!data.problems && data.message) data.problems = [data.message];
    setCheck(data);
    setChecking(false);
  }

  async function start() {
    if (!file) return;
    setStarting(true);
    setStartProblems([]);
    const data = await postFile('/api/start', file);
    setStarting(false);
    if (data.ok) setStarted(data);
    else setStartProblems(data.problems || [data.message || SORRY]);
  }

  function reset() {
    setFile(null);
    setCheck(null);
    setStarted(null);
    setStartProblems([]);
    if (inputRef.current) inputRef.current.value = '';
  }

  const s = check?.summary;

  return (
    <div className="page narrow">
      <p className="eyebrow">An evening, beautifully counted</p>
      <h1>Let's get your guests' replies in</h1>
      <p className="lede">
        Upload your guest list and we'll take it from there: invitations, gentle reminders, reading every reply, seating
        within your venue's capacity, and a final headcount sent straight to you.
      </p>

      {!started && (
        <div className="card fade-in">
          <h2>1. Upload your guest list</h2>
          <p className="muted small">
            One Excel file (.xlsx) per event, with a <strong>Guests</strong> sheet (guest_id, name, email, vip) and an{' '}
            <strong>Event</strong> sheet (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes,
            rsvp_window_minutes).
          </p>

          <label
            className={`dropzone${over ? ' over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              choose(e.dataTransfer.files?.[0]);
            }}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => choose(e.target.files?.[0])}
            />
            <strong>{file ? file.name : 'Choose your Excel file'}</strong>
            <span className="muted small">{file ? 'Tap to choose a different file' : 'or drag it here'}</span>
          </label>

          {checking && <p className="muted">Reading your guest list carefully…</p>}
        </div>
      )}

      {check && !started && (
        <div className="card fade-in">
          <h2>2. Our check</h2>

          {check.problems?.length > 0 ? (
            <div className="notice problem">
              <strong>
                We found {check.problems.length === 1 ? 'one thing' : `${check.problems.length} things`} to fix before we
                can send any invitations:
              </strong>
              <ul>
                {check.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
              <p className="small" style={{ margin: '10px 0 0' }}>
                Nothing has been sent to your guests.
                {check.hostEmailed ? " We've also emailed this list to the host so it's easy to find later." : ''} Once
                it's fixed, just upload the file again.
              </p>
            </div>
          ) : (
            <div className="notice good">
              <strong>Everything looks lovely.</strong> Your guest list is ready to go.
            </div>
          )}

          {check.warnings?.length > 0 && (
            <div className="notice warning">
              <strong>Worth knowing before you start:</strong>
              <ul>
                {check.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {s && (s.eventName || s.guestCount > 0) && (
            <div className="facts">
              <div className="fact">
                <div className="label">Event</div>
                <div className="value">{s.eventName || '—'}</div>
              </div>
              <div className="fact">
                <div className="label">Event ID</div>
                <div className="value">{s.eventCode || '—'}</div>
              </div>
              <div className="fact">
                <div className="label">Guests</div>
                <div className="value">
                  {s.guestCount}
                  {s.vipCount ? <span className="small muted"> · {s.vipCount} VIP</span> : null}
                </div>
              </div>
              <div className="fact">
                <div className="label">Venue seats</div>
                <div className="value">{s.capacity || '—'}</div>
              </div>
              <div className="fact">
                <div className="label">Reminders every</div>
                <div className="value">{minutesText(s.reminderGap)}</div>
              </div>
              <div className="fact">
                <div className="label">RSVPs close after</div>
                <div className="value">{minutesText(s.rsvpWindow)}</div>
              </div>
            </div>
          )}

          {startProblems.length > 0 && (
            <div className="notice problem">
              <ul>
                {startProblems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="row" style={{ marginTop: 18 }}>
            {check.ok ? (
              <button className="btn" onClick={start} disabled={starting}>
                {starting ? (
                  <>
                    <span className="spinner" /> Sending invitations…
                  </>
                ) : (
                  `Start the event and invite ${s?.guestCount || ''} guest${s?.guestCount === 1 ? '' : 's'}`
                )}
              </button>
            ) : null}
            <button className="btn ghost" onClick={reset} disabled={starting}>
              Upload a different file
            </button>
          </div>
          {check.ok && (
            <p className="muted small" style={{ marginTop: 12 }}>
              Test mode is on: every email goes to your test inbox, labelled with who it was meant for.
            </p>
          )}
        </div>
      )}

      {started && (
        <div className="card center fade-in">
          <p className="eyebrow">You're all set</p>
          <h2>Invitations are on their way</h2>
          <p className="muted">
            We've sent {started.invited} of {started.guestCount} invitation{started.guestCount === 1 ? '' : 's'} for{' '}
            <strong>{started.eventCode}</strong>
            {started.invited < started.guestCount ? ', and the rest will follow within a minute' : ''}. We'll chase
            anyone who doesn't reply, and send you the final headcount when RSVPs close.
          </p>
          <div className="row" style={{ justifyContent: 'center', marginTop: 18 }}>
            <a className="btn brass" href={started.liveUrl}>
              Watch the live seating plan
            </a>
            <button className="btn ghost" onClick={reset}>
              Start another event
            </button>
          </div>
          <p className="muted small" style={{ marginTop: 16 }}>
            Bookmark the seating plan link so you can come back to it any time.
          </p>
        </div>
      )}
    </div>
  );
}
