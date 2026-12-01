import LiveView from './LiveView';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Live seating · Basil & Brass Events',
  robots: { index: false, follow: false },
};

export default async function EventPage({ params }) {
  const { id } = await params;
  return <LiveView id={id} />;
}
