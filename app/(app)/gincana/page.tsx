import { createClient } from "@/lib/supabase/server";
import { GincanasClient, type GincanaDaLista } from "@/components/gincana/gincanas-client";

export const dynamic = "force-dynamic";

/**
 * GINCANA — a lista das gincanas e o botão de criar uma nova (migrations 164
 * e 165). Cada gincana abre com o placar, as provas e os participantes.
 */
export default async function GincanaPage() {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("gincanas")
    .select("id, nome, created_at, gincana_participantes(count), gincana_provas(count)")
    .order("created_at", { ascending: false });

  const contar = (v: unknown) => (v as { count: number }[] | null)?.[0]?.count ?? 0;
  const gincanas: GincanaDaLista[] = (data ?? []).map((g) => ({
    id: g.id as string,
    nome: g.nome as string,
    created_at: g.created_at as string,
    participantes: contar(g.gincana_participantes),
    provas: contar(g.gincana_provas),
  }));

  return <GincanasClient gincanas={gincanas} migrationPendente={!!error} />;
}
