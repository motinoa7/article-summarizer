import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type SummaryRow = {
  id: number;
  url: string;
  title: string | null;
  summary: string;
  model: string;
  created_at: string;
};

export const SUMMARY_COLUMNS = "id, url, title, summary, model, created_at";

let client: SupabaseClient | undefined;

/**
 * The only database client in the app, and it exists on the server only
 * (`server-only` makes the build fail if a client component imports it).
 * The table has Row Level Security on and no policies, so the public key
 * cannot read or write it; only this server-side key can.
 */
export function db(): SupabaseClient {
  if (client) return client;

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Supabase is not configured: SUPABASE_URL and a server-side key are required");
  }

  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
