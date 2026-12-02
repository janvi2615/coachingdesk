export interface PublicEnvConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  apiBaseUrl: string;
  publicAppUrl: string;
  platformUpiId: string;
  isSupabaseConfigured: boolean;
}

const PLACEHOLDER_URL = "https://your-project.supabase.co";
const PLACEHOLDER_ANON_KEY = "your-supabase-anon-key";

export function resolveApiBaseUrl(rawConfigured: string, currentHostname?: string): string {
  const cleaned = rawConfigured.trim().replace(/\/+$/, "");
  if (cleaned === "/api") {
    return "/api";
  }

  const browserHost =
    currentHostname ?? (typeof window !== "undefined" ? window.location.hostname : "");

  const isLanHost =
    /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(browserHost) ||
    browserHost.endsWith(".local");

  if (isLanHost) {
    if (
      !cleaned ||
      cleaned.startsWith("http://127.0.0.1") ||
      cleaned.startsWith("http://localhost")
    ) {
      return `http://${browserHost}:8000`;
    }
  }

  if (cleaned) {
    return cleaned;
  }

  if (browserHost && browserHost !== "localhost" && browserHost !== "127.0.0.1") {
    return "/api";
  }
  return "http://127.0.0.1:8000";
}

export function getPublicEnv(): PublicEnvConfig {
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  const configuredApiUrl = (
    import.meta.env.VITE_API_URL ??
    import.meta.env.VITE_API_BASE_URL ??
    ""
  ).trim();
  const apiBaseUrl = resolveApiBaseUrl(configuredApiUrl);
  const publicAppUrl = (import.meta.env.VITE_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  const platformUpiId = (import.meta.env.VITE_PLATFORM_UPI_ID ?? "").trim();

  const isSupabaseConfigured =
    Boolean(supabaseUrl) &&
    Boolean(supabaseAnonKey) &&
    supabaseUrl !== PLACEHOLDER_URL &&
    supabaseAnonKey !== PLACEHOLDER_ANON_KEY;

  return {
    supabaseUrl,
    supabaseAnonKey,
    apiBaseUrl,
    publicAppUrl,
    platformUpiId,
    isSupabaseConfigured,
  };
}
