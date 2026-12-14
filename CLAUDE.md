# Article summarizer: working rules for the agent

A small public app: a server route fetches a pasted link, a language model summarizes it through
Vercel AI Gateway, and Supabase Postgres keeps the result. Read `README.md` for the architecture.

## Commands

- `npm run verify` runs the type check, the unit tests, a production build and the client bundle
  scan. Run it before every commit and every deploy. All four must pass.
- `npm run db:migrate` applies `supabase/migrations` and proves the table is closed to the public
  API. It reads `.env.local`, which comes from `vercel env pull .env.local`.
- `node scripts/smoke.mjs <url>` checks a deployment end to end. Run it after every deploy.

## Rules

1. **The server boundary holds.** `lib/db.ts` and `lib/llm.ts` import `server-only`. Never import
   them from a client component and never add a `NEXT_PUBLIC_` variable. `npm run check:bundle`
   must print 0 findings; if it finds something, fix the import, never the check.
2. **Secrets are never printed, pasted or committed.** `.env.example` holds names only. When a
   command might echo a value, mask it.
3. **The schema changes only through migration files** in `supabase/migrations`, applied by the
   script. Nothing is edited in a dashboard.
4. **Every failure says whose fault it is.** A new failure mode gets its own code and sentence:
   `UserError` for the link, `ProviderError` for the model service, a reference id for ours.
5. **Anything a stranger controls is untrusted**: the pasted link, every redirect target, the page
   text. New code that fetches or renders goes through the existing guards.
6. **Free tiers only.** No paid plan, no purchased credit.
7. **Outward steps wait for the owner's word**: a push, a deploy, accepting terms, anything that
   costs money or changes who can see something.
8. **This project stands alone.** It shares nothing with any other project on this machine: no
   code, no data, no credentials, no database.
