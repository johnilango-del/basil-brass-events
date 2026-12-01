import { notFound } from 'next/navigation';
import { findGuestByToken } from '@/lib/replies';
import { firstName } from '@/lib/format';
import ReplyForm from './ReplyForm';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Your RSVP · Basil & Brass Events',
  robots: { index: false, follow: false },
};

export default async function ReplyPage({ params }) {
  const { token } = await params;
  const guest = await findGuestByToken(token);
  if (!guest) notFound();

  const event = guest.event;
  const closed = event.status !== 'active' || new Date(event.closes_at) <= new Date();

  return (
    <div className="page narrow">
      <div className="invitation fade-in">
        <p className="ornament">✦ ✦ ✦</p>
        <p className="eyebrow">Basil &amp; Brass Events</p>
        <p className="invited-line">You are warmly invited to</p>
        <h1>{event.event_name}</h1>
        <ReplyForm
          token={token}
          guestFirstName={firstName(guest.name)}
          eventName={event.event_name}
          closed={closed}
          hasReplied={guest.status !== 'pending'}
        />
      </div>
    </div>
  );
}
