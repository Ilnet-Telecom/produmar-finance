import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Desde o Next 15, `cookies()` é assíncrono. Em vez de tornar o createClient()
 * assíncrono — e ter de pôr `await` em cada tela e cada ação do sistema —, os
 * cookies são lidos só na hora em que o Supabase pede. Ele aceita getAll e
 * setAll assíncronos.
 */
export function createClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        async getAll() {
          return (await cookies()).getAll();
        },
        async setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
          try {
            const cookieStore = await cookies();
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Chamado de Server Component - safe ignore (o proxy refresca a sessão)
          }
        }
      }
    }
  );
}
