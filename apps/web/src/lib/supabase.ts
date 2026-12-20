import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { getPublicEnv } from "./env";

let cachedClient: SupabaseClient | null | undefined;

export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient !== undefined) {
    return cachedClient;
  }

  const env = getPublicEnv();
  if (!env.isSupabaseConfigured) {
    cachedClient = null;
    return cachedClient;
  }

  cachedClient = createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: typeof window !== "undefined" ? window.localStorage : undefined,
    },
  });
  return cachedClient;
}
