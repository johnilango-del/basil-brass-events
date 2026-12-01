-- Basil & Brass Events — the every-minute clock
-- Run this in Supabase → SQL Editor AFTER schema.sql and AFTER your site is live on Vercel.
--
-- Before running, replace the two placeholders below:
--   1. YOUR-APP-URL      → your Vercel address, e.g. https://basil-brass.vercel.app  (no slash at the end)
--   2. YOUR-CRON-SECRET  → exactly the same value you put in CRON_SECRET on Vercel
--
-- Safe to run again (for example if you change the URL or secret): it replaces the old schedule.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Remove any previous version of this job
select cron.unschedule(jobid)
from cron.job
where jobname = 'basil-brass-tick';

-- Call /api/tick every minute
select cron.schedule(
  'basil-brass-tick',
  '* * * * *',
  $$
  select net.http_post(
    url     := 'YOUR-APP-URL/api/tick',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer YOUR-CRON-SECRET'
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);

-- To check it is running, you can later run:
--   select * from cron.job_run_details order by start_time desc limit 10;
--   select * from net._http_response order by created desc limit 10;
--
-- To stop the clock:
--   select cron.unschedule('basil-brass-tick');
