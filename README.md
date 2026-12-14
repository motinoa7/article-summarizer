# Article summarizer

Paste a link. The server fetches the page, a language model writes a short summary, and the link
and the summary are saved in Postgres. The page lists everything saved, read from the database on
every load.

**Live:** https://article-summarizer-zeta-nine.vercel.app

**Stack:** Next.js 16 (App Router) on Vercel · Supabase Postgres · Vercel AI Gateway · TypeScript

Built with Claude Code as the development environment: the agent wrote the code, probed the models
and ran the checks listed below. The task, its limits (free tiers only, no key in the client) and
the approvals were mine. [How it was set up](#how-it-was-set-up-from-claude-code) lists what ran
through an MCP server and what through a CLI.

## Architecture

```mermaid
flowchart LR
  subgraph B["Browser"]
    F["Form<br/>the only client component"]
  end

  subgraph V["Vercel functions, Frankfurt"]
    P["GET /<br/>server component"]
    R["POST /api/summarize<br/>validate, guard, fetch,<br/>extract, summarize, save"]
    H["GET /api/health<br/>row count"]
  end

  S[("Supabase Postgres<br/>table: summaries<br/>RLS on, no policies")]
  G["Vercel AI Gateway<br/>auth: deployment OIDC token"]
  W["The article's site"]
  C["Vercel Cron<br/>once a day"]

  F -- "POST url" --> R
  R -- "step 2: cache lookup<br/>step 7: insert" --> S
  R -- "step 4: bounded fetch" --> W
  R -- "step 6: one chat completion" --> G
  P -- "select, newest first" --> S
  F -. "router.refresh()" .-> P
  C -- "GET" --> H
  H -- "count" --> S
```

### Data flow

Steps 1 to 7 carry the same numbers in the comments of
[`app/api/summarize/route.ts`](app/api/summarize/route.ts).

1. **Validate.** The pasted text becomes one canonical `https://` URL: fragment and tracking
   parameters dropped, credentials, odd ports and non-web schemes refused. A literal internal
   address is refused here, before anything else runs.
2. **Cache lookup.** The canonical URL is unique in the table. A link that was summarized before
   is answered from Postgres: no fetch, no model call.
3. **Spend guard.** New summaries are capped per rolling 24 hours (`DAILY_LIMIT`, default 150).
4. **Fetch.** Ten seconds for the whole fetch, at most 2 MB, HTML or plain text only. Redirects are
   followed by hand, and every hop is resolved and checked against internal address ranges. A link
   that only redirected inside its own site (http to https, the bare domain to www) is saved under
   the address it landed on, so two spellings of one article share one row.
5. **Extract.** A pure function turns HTML into text and prefers `<article>` over `<main>` over
   `<body>`. At most 12,000 characters go to the model, which bounds the cost of one call.
6. **Summarize.** One call to the gateway. The page text is framed as untrusted data.
7. **Save.** One insert. If two identical requests race, the unique index decides and the loser
   returns the winner's row.
8. **List.** The form calls `router.refresh()`, and the server component reads the table again.

### What runs where, and where state lives

| | |
|---|---|
| **Client** | One component: the form. It knows a single thing about the backend, the path `/api/summarize`. No environment variables, no database client, no model call. |
| **Server** | Everything else: the page that reads the list and the route that does the work. `lib/db.ts` and `lib/llm.ts` import `server-only`, so the build fails if a client component ever imports them. |
| **State** | One Postgres table. Functions keep nothing between requests. |
| **Secrets** | None in Git and none in the browser. The Supabase credentials are injected into the project by Vercel's Supabase integration, so nobody copied them by hand. The model credential is the deployment's own short-lived OIDC token, so there is no provider key to store or leak. |
| **Cost** | Supabase is on its free plan and the model is one the gateway's free tier serves. The Vercel team is a Pro team I already had for other work; the app uses one function region, one daily cron and no paid add-on. |

"No API keys in the client" is checked, not assumed: `npm run check:bundle` scans every file the
browser can download after a build and fails on anything that belongs on the server.

## A public endpoint that fetches strangers' links

- **Server-side request forgery.** The route never calls loopback, private, link-local (cloud
  metadata) or other reserved ranges, in IPv4 or IPv6, including internal IPv4 addresses written as
  IPv6. A redirect target is checked like the original link. The guard has its own test file,
  [`tests/net-guard.test.ts`](tests/net-guard.test.ts).
- **Prompt injection.** The article arrives inside `<article>` tags with an instruction, placed
  before it, never to follow anything inside. The summary is rendered as text, never as HTML.
- **Spend.** The cache and the daily cap bound what a stranger can cost. The cap is global, not
  per visitor, and it is soft under concurrency. Both are on the 100x list.
- **Database.** Row Level Security is on with no policies and the public roles are revoked, so the
  public key cannot read or write the table. The server key gets what the app does, read and
  insert, and nothing else. The migration script ends with a query that proves all of it, and I
  checked from outside as well: a request with the public key is answered `permission denied`,
  and so is a delete with the server key.
- **Errors say whose fault it is.** A bad link gets a 4xx and a sentence the person can act on. A
  model-service failure (credit, rate limit, outage) gets a 503 that says the link is fine. Our own
  failure gets a 500 with a reference id. Every outcome is one JSON log line with that id.
- **Health.** `GET /api/health` asks the database for a row count, and a daily cron calls it.
  Supabase pauses free projects that sit idle, so the same call is meant to keep this one awake.

## The model was measured, not assumed

Calls go through Vercel AI Gateway, so the model is a setting (`SUMMARY_MODEL`) and not a
dependency. Claude Haiku was my first choice. The gateway's free tier does not serve it, and the
brief says free tiers only, so I probed 26 of the cheapest language models in the catalogue with
a short Hebrew text and kept the one that was fast and correct:

| Model | Result on the free tier |
|---|---|
| `anthropic/claude-haiku-5.5`, `anthropic/claude-haiku-4.5` | 403, not on the free tier |
| `openai/gpt-5-nano` | Answered, but used its output budget on reasoning and returned no text |
| `openai/gpt-4.1-nano` | Correct Hebrew, 3.8 s |
| `mistral/ministral-8b` | 0.8 s, with a grammar error in Hebrew |
| **`google/gemini-2.5-flash-lite`** | **Correct Hebrew, about 1 s. The default.** |

Small models tend to answer in English whatever they read: a Hebrew news page came back summarized
in English. The request now names the article's script when it is not Latin
(`dominantScript` in [`lib/extract.ts`](lib/extract.ts)), and the summary follows it.

Measured on eight live pages before the first deploy, seven of which had enough text to
summarize: 0.3 to 1.5 s to fetch and extract, 1.0 to 1.7 s for the model, about 600 to 6,300
input tokens and 100 to 170 output tokens per summary.

## How it was set up from Claude Code

| Step | Through |
|---|---|
| Find how a deployment authenticates to the gateway without a key | Vercel MCP, `search_vercel_documentation` |
| Model catalogue and prices | Vercel MCP, `list_ai_gateway_models` |
| Team and plan check before creating anything | Vercel MCP, `get_team`; Vercel CLI, `vercel api` |
| Create the project and link the folder | Vercel CLI, `vercel project add`, `vercel link` |
| Accept the Supabase marketplace terms | Vercel CLI, `vercel integration accept-terms supabase`, after my explicit yes |
| Provision Supabase on the free plan in Frankfurt and inject its credentials | Vercel CLI, `vercel integration add supabase --plan free -m region=fra1` |
| Apply the schema and prove the table is closed | `npm run db:migrate`, a migration file from this repo |
| Deploy | Vercel CLI, `vercel deploy --prod` |
| Verify the deployment end to end | `node scripts/smoke.mjs <url>` |
| Read what the function logged | Vercel MCP, `get_runtime_logs` |

Three things worth knowing about that table:

- **Reads through MCP, writes through the CLI.** In my setup the Vercel MCP connector is
  read-scoped: its `create_project` call answered 403, so every write went through the CLI.
- **One step waited for my word.** Accepting the Supabase marketplace terms is a legal consent.
  The agent stopped there, went on with everything that did not depend on it, and ran the accept
  command only after I said yes.
- **The Supabase MCP was left out on purpose.** My Supabase account also holds a client's
  production database, and I did not want an agent session that could reach it. The schema here
  is one migration file, applied by a script that proves the result, so the MCP was not needed.
  On a shared stack I would connect it scoped to one project, read-only first.

The repo carries the agent's working rules in [`CLAUDE.md`](CLAUDE.md) and two slash commands in
[`.claude/commands`](.claude/commands): `/verify` before a commit and `/smoke` after a deploy.

## What I would change at 100x the traffic

In the order things would break:

1. **Take the model call out of the request.** Today one request holds a function open for the
   fetch and the model call, about 2 to 3 seconds. At 100x the provider's rate limits and function
   concurrency are the first wall. The route would insert a `pending` row, put a job on a queue and
   return at once; a worker fetches, summarizes and marks the row `done`; the page polls or
   streams. The same `pending` row removes duplicate work when two people paste one new link.
2. **Rate limit per visitor at the edge.** The global daily cap protects the budget but lets one
   visitor use it all. A per-IP token bucket in the firewall, in front of the function, fixes that
   and costs no function time.
3. **Stop reading the whole table on every page view.** The list is rendered on each request and
   is not paginated. I would cache the page, revalidate it by tag when a row is inserted, and page
   through older rows by `created_at`, which is already indexed.
4. **Harden the fetcher.** Pin the address that was checked so DNS cannot change between the check
   and the request, limit concurrency per host, and move fetching into the isolated worker from
   point 1.
5. **Alert on the signals that already exist.** The logs carry the outcome, the duration and the
   token counts of every request. I would alert on the rate of `provider_error` and track cost per
   summary, and add product events (pasted, summarized, came back) in PostHog.
6. **A budget and a fallback at the gateway.** A spend limit on the project and a second model to
   fall back to, so one provider's outage is a slower summary and not an error.
7. **CI.** `npm run verify` runs locally today. On a team it runs on every pull request, with a
   preview deployment per branch.

## Run it

```bash
npm install
vercel link                  # a Vercel project with the Supabase integration connected
vercel env pull .env.local   # database credentials and a short-lived OIDC token
npm run db:migrate           # applies supabase/migrations, then proves the table is closed
npm run dev
```

```bash
npm run verify               # type check, unit tests, production build, client bundle scan
node scripts/smoke.mjs https://article-summarizer-zeta-nine.vercel.app
```

## Known limits

- Pages that build their content in the browser, and sites that refuse automated readers, get a
  clear error. There is no headless browser.
- Text extraction is a small pure function, not a full readability parser.
- The daily cap is global and soft, and the list is not paginated (see 100x, points 2 and 3). The
  list would stop at the API's default of 1,000 rows.
- A host is resolved once to check it and again by the request, so a hostile DNS server has a
  narrow window (see 100x, point 4).
- No CI and no alerting yet.
