-- One table: every summarized link, kept for good.
create table if not exists public.summaries (
  id          bigint generated always as identity primary key,
  url         text not null,
  title       text,
  summary     text not null,
  model       text not null,
  created_at  timestamptz not null default now(),
  constraint summaries_url_key unique (url),
  constraint summaries_url_length check (char_length(url) <= 2048)
);

-- The list is read newest first, and the spend guard counts the last 24 hours.
create index if not exists summaries_created_at_idx
  on public.summaries (created_at desc);

-- Closed to the public API: Row Level Security is on and there are no
-- policies, so the public (anon) key can neither read nor write this table.
-- Only the server-side key, which never leaves the server, gets through,
-- and it gets exactly what the app does: read and insert. Nothing in the app
-- updates or deletes a row, so its key cannot either.
alter table public.summaries enable row level security;
revoke all on table public.summaries from anon, authenticated, service_role;
grant select, insert on table public.summaries to service_role;
