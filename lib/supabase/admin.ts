import { createClient } from "@supabase/supabase-js";

/**
 * Service-role Supabase client — server-side only.
 * Bypasses RLS; never expose this to the browser.
 * Requires SUPABASE_SERVICE_ROLE_KEY in your environment variables.
 *
 * `semCache`: lê sempre do banco. Numa página sem login o Next guarda a
 * resposta das consultas deste client e devolve a cópia velha ao recarregar.
 */
export function createAdminClient({ semCache = false }: { semCache?: boolean } = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY não configurados"
    );
  }

  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    ...(semCache
      ? { global: { fetch: (url: RequestInfo | URL, init?: RequestInit) => fetch(url, { ...init, cache: "no-store" }) } }
      : {}),
  });
}
