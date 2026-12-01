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

## How it works

1. **Upload.** The host uploads one Excel file per event: a **Guests** sheet (guest_id, name, email, vip) and an
   **Event** sheet (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).
   The file is checked first. Any problem is explained on screen in plain English (e.g. "Row 4, Priya Nair, has no
   email address") and nothing goes to guests until it's fixed. The check is forgiving: sheet names and column
   headings can use any capitals or spacing, blank rows are ignored, and VIP can be Yes/No, Y/N, True/False or 1/0.
2. **Invitations.** Every guest gets an email with a personal "Reply here" link, where they answer in their own words.
3. **Reading replies.** Each reply is read by AI (Gemini), which understands English, Hindi, Hinglish and Marathi.
   It works out whether they're coming, who they're bringing, dietary needs, allergies, parking and more. The guest
   gets a short "here's what we understood" email, and can reply again to correct it. Unclear replies get one
   friendly follow-up question.
4. **Reminders.** Anyone who hasn't replied gets up to 2 reminders, spaced by the reminder gap. People who declined
   or asked to be left alone are never chased.
5. **Closing.** When the RSVP window ends, seats are allocated within the venue capacity (VIPs first, then in reply
   order, parties never split). Anyone who doesn't fit is kindly waitlisted. The host gets one ESCALATION email per
   VIP who never replied, and a final headcount email with a ready-to-forward note for the caterer. The system never
   contacts the caterer itself.
6. **Live seating view.** A live page shows tables filling up as replies arrive, with a countdown to the close.

A clock (`/api/tick`, called every minute by Supabase) sends due reminders and closes events. It is safe to run
repeatedly: nothing is ever sent twice.

The same event_id can be uploaded more than once: each upload is a separate run with its own internal ID and its
own live page, and all of its emails still start with that event_id, e.g. "[EV-01] You're invited: …".

## Test mode

Test mode is always on. **Every email goes to the address in `EMAIL_TEST_RECIPIENT`** instead of the real guest or
host, so no real person is ever contacted. Each email keeps its normal subject (starting with the event ID), and the
first line of the body says who it was really meant for, for example:

> Test mode: meant for Priya Nair <priya.nair@example.com>

To act as a guest, open their invitation in the test inbox and use its "Reply here" link.

**Upgrading an existing database:** if you set up Supabase before repeat uploads were allowed, run
`supabase/schema.sql` once more in the Supabase SQL Editor. It is safe to run again and keeps your data.
