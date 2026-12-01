-- Basil & Brass Events — RSVP & headcount system
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- It is safe to run more than once.

create extension if not exists pgcrypto;

-- ─────────────────────────────────────────────────────────────
-- EVENTS: one row per uploaded Excel file
-- ─────────────────────────────────────────────────────────────
create table if not exists public.events (
  id                    uuid primary key default gen_random_uuid(),
  event_code            text not null,                 -- e.g. EV-01 (from the "Event" sheet); the same code may be uploaded more than once
  event_name            text not null,
  venue_capacity        integer not null check (venue_capacity > 0),
  host_email            text not null,
  reminder_gap_minutes  numeric not null check (reminder_gap_minutes > 0),
  rsvp_window_minutes   numeric not null check (rsvp_window_minutes > 0),
  status                text not null default 'active'
                        check (status in ('active', 'closing', 'closed')),
  started_at            timestamptz not null default now(),   -- when the first emails went out
  closes_at             timestamptz not null,                 -- started_at + rsvp_window_minutes
  closing_started_at    timestamptz,
  seating_done_at       timestamptz,
  report_sent_at        timestamptz,
  closed_at             timestamptz,
  created_at            timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────
-- GUESTS: one row per guest, with everything we learn from replies
-- ─────────────────────────────────────────────────────────────
create table if not exists public.guests (
  id                      uuid primary key default gen_random_uuid(),
  event_id                uuid not null references public.events(id) on delete cascade,
  guest_code              text not null,                -- e.g. G001
  row_number              integer,                      -- row in the Excel sheet
  name                    text not null,
  email                   text not null,
  vip                     boolean not null default false,
  reply_token             text not null unique,         -- personal "Reply here" link

  -- live RSVP status
  status                  text not null default 'pending'
                          check (status in ('pending', 'attending', 'declined', 'unclear', 'opted_out')),
  plus_ones_count         integer not null default 0,
  plus_ones               jsonb not null default '[]'::jsonb,  -- [{name, dietary, allergies}]
  dietary                 text,                         -- guest's own dietary category
  allergies               text,
  accessibility_needs     text,
  parking                 text not null default 'not_mentioned'
                          check (parking in ('yes', 'no', 'not_mentioned')),
  late_arrival            text,
  replied_on_behalf       boolean not null default false,
  replied_by              text,                         -- e.g. "Anita, her assistant"
  host_notes              text,
  last_reply_text         text,
  replied_at              timestamptz,                  -- time of the reply that set the current answer (used for seating order)
  last_replied_at         timestamptz,                  -- time of the most recent reply of any kind
  out_of_office_at        timestamptz,

  -- chasing
  invited_at              timestamptz,
  reminder_count          integer not null default 0,
  last_reminder_at        timestamptz,
  clarification_sent      boolean not null default false,
  clarification_sent_at   timestamptz,
  opted_out               boolean not null default false,

  -- close-of-RSVP results
  final_status            text check (final_status in ('ATTENDING', 'DECLINED', 'WAITLISTED', 'NO_REPLY')),
  seats_allocated         integer not null default 0,
  escalation_sent_at      timestamptz,
  waitlist_email_sent_at  timestamptz,

  created_at              timestamptz not null default now(),
  unique (event_id, guest_code)
);

create index if not exists guests_event_idx on public.guests(event_id);

-- Each upload is its own run (with its own id), so the same event_id can be uploaded again.
-- (Removes the old one-run-per-event-ID rule from databases created with an earlier version of this file.)
alter table public.events drop constraint if exists events_event_code_key;
create index if not exists events_code_idx on public.events(event_code);

-- ─────────────────────────────────────────────────────────────
-- MESSAGES: every email sent and every reply received
-- ─────────────────────────────────────────────────────────────
create table if not exists public.messages (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid references public.events(id) on delete cascade,
  guest_id          uuid references public.guests(id) on delete cascade,
  direction         text not null check (direction in ('outbound', 'inbound')),
  kind              text not null,   -- invitation, reminder, clarification, confirmation, waitlist,
                                     -- escalation, final_report, file_check, reply
  intended_to       text,            -- the real address it was meant for
  sent_to           text,            -- where it actually went (test recipient in test mode)
  subject           text,
  body_text         text,
  body_html         text,
  provider_id       text,            -- Resend email id
  delivery_status   text,            -- sent / failed / received
  error             text,
  ai_result         jsonb,           -- what Gemini understood (for replies)
  processed         boolean not null default true,  -- replies start false until read by AI
  process_attempts  integer not null default 0,
  created_at        timestamptz not null default now()
);

create index if not exists messages_event_idx on public.messages(event_id, created_at);
create index if not exists messages_guest_idx on public.messages(guest_id, created_at);
create index if not exists messages_unprocessed_idx on public.messages(processed) where processed = false;

-- Lock the tables down: only the server (using the secret key) can read or write.
alter table public.events   enable row level security;
alter table public.guests   enable row level security;
alter table public.messages enable row level security;
