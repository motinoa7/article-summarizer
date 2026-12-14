// Applies every SQL file in supabase/migrations once, in name order, then
// proves the table is closed to the public API.
//
//   npm run db:migrate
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

// prepare: false keeps this working through a transaction-mode pooler too.
const sql = postgres(connection, { ssl: "require", max: 1, prepare: false, onnotice: () => {} });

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
      has_table_privilege('service_role', 'public.summaries', 'select') as server_select,
      has_table_privilege('service_role', 'public.summaries', 'insert') as server_insert,
      has_table_privilege('service_role', 'public.summaries', 'delete') as server_delete,
      (select count(*)::int from public.summaries) as rows
    from pg_class c
    where c.oid = 'public.summaries'::regclass`;

  console.log(
    `proof  rls=${state.rls} policies=${state.policies} anon_select=${state.anon_select} ` +
      `anon_insert=${state.anon_insert} server_select=${state.server_select} ` +
      `server_insert=${state.server_insert} server_delete=${state.server_delete} rows=${state.rows}`,
  );
  const closed = state.rls && state.policies === 0 && !state.anon_select && !state.anon_insert;
  const serverExact = state.server_select && state.server_insert && !state.server_delete;
  if (!closed || !serverExact) {
    console.error("The table's access is not what the migration intends.");
    process.exitCode = 1;
  }
} finally {
  await sql.end({ timeout: 5 });
}
