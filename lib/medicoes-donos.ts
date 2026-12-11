import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Para as telas do ESCRITÓRIO: o nome da aba de cada medição. A do encarregado
 * de obra (papel `tecnico` — o Magayver, por exemplo) vai para a aba com o nome
 * dele; o resto fica em "Escritório" (o padrão das abas, quando falta aqui).
 *
 * Usa o service-role porque a RLS de profiles só deixa ver o próprio perfil.
 * Best-effort: sem a chave, a lista vem inteira, sem abas.
 */
export async function donosDasMedicoes(
  medicoes: { id: string; created_by?: string | null }[]
): Promise<Record<string, string> | undefined> {
  const ids = [...new Set(medicoes.map((m) => m.created_by).filter((x): x is string => !!x))];
  if (ids.length === 0) return undefined;
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("profiles").select("id, full_name, email, role").in("id", ids);
    const nomeDoEncarregado = new Map<string, string>();
    for (const p of (data ?? []) as {
      id: string;
      full_name: string | null;
      email: string;
      role: string;
    }[]) {
      if (p.role !== "tecnico") continue;
      const nome = (p.full_name || p.email.split("@")[0]).trim().split(/\s+/)[0];
      nomeDoEncarregado.set(p.id, nome.charAt(0).toUpperCase() + nome.slice(1).toLowerCase());
    }
    const donos: Record<string, string> = {};
    for (const m of medicoes) {
      const nome = m.created_by ? nomeDoEncarregado.get(m.created_by) : undefined;
      if (nome) donos[m.id] = nome;
    }
    return donos;
  } catch {
    return undefined;
  }
}
