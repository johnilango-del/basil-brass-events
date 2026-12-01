// Supabase client, created on the server only with the secret key.
import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { env } from './env';

let client = null;

export function db() {
  if (!client) {
    client = createClient(env('SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

// Small helper: run a query and throw if Supabase reports a problem.
export async function must(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(`Database: ${error.message}`);
  return data;
}
