'use client';

export default function ErrorPage({ reset }) {
  return (
    <div className="page narrow">
      <div className="card center fade-in">
        <h1>Something didn't go to plan</h1>
        <p className="muted">We're sorry about that. Please try again in a moment.</p>
        <p><button className="btn" onClick={() => reset()}>Try again</button></p>
      </div>
    </div>
  );
}
