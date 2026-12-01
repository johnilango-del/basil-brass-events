'use client';

import { useState } from 'react';

export default function ReplyForm({ token, guestFirstName, eventName, closed, hasReplied }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);

  async function send(e) {
    e.preventDefault();
    if (!text.trim()) {
      setError('Please write a few words before sending. Even a simple "yes" or "no" is perfect.');
      return;
    }
    setSending(true);
    setError('');
    try {
      const res = await fetch(`/api/reply/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) setDone({ closed: data.closed });
      else setError(data?.message || "We couldn't send that just now. Please try again in a moment.");
    } catch {
      setError("We couldn't send your reply just now. Please check your connection and try again.");
    }
    setSending(false);
  }

  if (done) {
    return (
      <div className="center reply-body fade-in" style={{ textAlign: 'center' }}>
        <h2>Thank you, {guestFirstName}</h2>
        {done.closed ? (
          <p className="muted">
            RSVPs for {eventName} have now closed, but we've kept your note and the host will see it.
          </p>
        ) : (
          <p className="muted">
            We've received your reply. You'll get a short email from us shortly with what we understood, so you can check
            we've got it right. If anything changes, just come back to this page and write to us again.
          </p>
        )}
        <p className="signature">Warm regards, the Basil &amp; Brass Events team</p>
      </div>
    );
  }

  return (
    <form onSubmit={send}>
      <h2>Dear {guestFirstName},</h2>
      {closed ? (
        <p className="muted">
          RSVPs for {eventName} have closed, but you're very welcome to leave us a note and we'll make sure the host sees it.
        </p>
      ) : hasReplied ? (
        <p className="muted">
          Thank you for replying already. If anything has changed, or we got something wrong, just tell us below in your
          own words and we'll update it.
        </p>
      ) : (
        <p className="muted">
          Just write to us as you would in an email, in English, Hindi, Hinglish or Marathi. It helps to know:
        </p>
      )}
      {!closed && !hasReplied && (
        <ul className="questions">
          <li>Will you be joining us?</li>
          <li>Are you bringing anyone? If so, what's their name?</li>
          <li>Any dietary needs or allergies, for you and your guest?</li>
          <li>Will you need parking? (optional)</li>
        </ul>
      )}
      <label htmlFor="reply" className="small muted" style={{ display: 'block', marginBottom: 6 }}>
        Your reply
      </label>
      <textarea
        id="reply"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="e.g. Yes, I'll be there with my husband Rohan. We're both vegetarian, and I'm allergic to peanuts. We'll need parking."
        maxLength={8000}
      />
      {error && <div className="notice problem">{error}</div>}
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn" type="submit" disabled={sending}>
          {sending ? (
            <>
              <span className="spinner" /> Sending…
            </>
          ) : (
            'Send my reply'
          )}
        </button>
      </div>
    </form>
  );
}
