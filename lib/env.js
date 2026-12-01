// Reads settings from environment variables (server only).
import 'server-only';

export function env(name) {
  const value = process.env[name];
  if (!value || !String(value).trim()) {
    // Logged for the developer; people on the site only ever see a friendly message.
    throw new Error(`Missing environment variable ${name}`);
  }
  return String(value).trim();
}

export function appUrl() {
  return env('APP_URL').replace(/\/+$/, '');
}
