# Basil & Brass Events: RSVP & headcount system

Upload one Excel file per event. The system emails every guest, reads their replies with AI,
chases anyone who hasn't replied, seats people within the venue capacity, and emails the host a final headcount.
It never contacts the caterer. The host gets a ready-to-forward note instead.

**Stack:** Next.js on Vercel · Supabase · Gemini (gemini-3.5-flash) · Resend · ExcelJS

## Setup in short
1. Supabase → SQL Editor → run `supabase/schema.sql`.
2. Vercel → import this project → add the environment variables listed in `.env.example`.
3. After the first deploy, fill in `supabase/cron.sql` (your site URL + CRON_SECRET) and run it in the SQL Editor.
4. Open the site, upload `sample-files/EV-01-good-guest-list.xlsx`, and start the event.

Test mode is always on: every email goes to `EMAIL_TEST_RECIPIENT`, with
"Test mode: meant for name <email>" as the first line.
