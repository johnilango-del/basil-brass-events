// Supabase client, created on the server only with the secret key.
import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { env } from './env';

let client = null;

// Accept the URL however it was pasted (spaces, "/rest/v1", trailing slashes)
// and reduce it to just https://<project>.supabase.co
function supabaseUrl() {
  let url = env('SUPABASE_URL').trim();
  let previous;
  do {
    previous = url;
    url = url.replace(/\/+$/, '').replace(/\/rest\/v1$/i, '');
  } while (url !== previous);
  return url;
}

export function db() {
  if (!client) {
    client = createClient(supabaseUrl(), env('SUPABASE_SECRET_KEY'), {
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
