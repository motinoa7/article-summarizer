// Applies every SQL file in supabase/migrations once, in name order, then
// proves the table is closed to the public API.
//
//   node --env-file=.env.local scripts/migrate.mjs
//
// The connection string comes from the environment (`vercel env pull` writes
// it); it is never printed and never committed.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

const connection =
  process.env.POSTGRES_URL_NON_POOLING ?? process.env.POSTGRES_URL ?? process.env.DATABASE_URL;
if (!connection) {
  console.error("No Postgres connection string in the environment (POSTGRES_URL_NON_POOLING).");
  process.exit(1);
}

const directory = path.join(import.meta.dirname, "..", "supabase", "migrations");
const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();

const sql = postgres(connection, { ssl: "require", max: 1, onnotice: () => {} });

try {
  // The bookkeeping table lives in a schema the public API does not expose.
  await sql`create schema if not exists app_private`;
  await sql`
    create table if not exists app_private.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )`;

  for (const file of files) {
    const [done] = await sql`select 1 from app_private.schema_migrations where name = ${file}`;
    if (done) {
      console.log(`skip   ${file}`);
      continue;
    }
    const text = await readFile(path.join(directory, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into app_private.schema_migrations (name) values (${file})`;
    });
    console.log(`apply  ${file}`);
  }

  const [state] = await sql`
    select
      c.relrowsecurity as rls,
      (select count(*)::int from pg_policies p
        where p.schemaname = 'public' and p.tablename = 'summaries') as policies,
      has_table_privilege('anon', 'public.summaries', 'select') as anon_select,
      has_table_privilege('anon', 'public.summaries', 'insert') as anon_insert,
      (select count(*)::int from public.summaries) as rows
    from pg_class c
    where c.oid = 'public.summaries'::regclass`;

  console.log(
    `proof  rls=${state.rls} policies=${state.policies} anon_select=${state.anon_select} ` +
      `anon_insert=${state.anon_insert} rows=${state.rows}`,
  );
  if (!state.rls || state.policies !== 0 || state.anon_select || state.anon_insert) {
    console.error("The table is not closed to the public API as intended.");
    process.exitCode = 1;
  }
} finally {
  await sql.end({ timeout: 5 });
}
