import { createClient } from "@/lib/supabase/server";
import { GincanasClient, type GincanaDaLista } from "@/components/gincana/gincanas-client";

export const dynamic = "force-dynamic";

/**
 * GINCANA — a lista das gincanas e o botão de criar uma nova (migration 164).
 * Cada gincana abre no caixa do leiloeiro (/gincana/<id>).
 */
export default async function GincanaPage() {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("gincanas")
    .select("id, nome, valor_inicial, created_at, gincana_participantes(count)")
    .order("created_at", { ascending: false });

  const gincanas: GincanaDaLista[] = (data ?? []).map((g) => ({
    id: g.id as string,
    nome: g.nome as string,
    valor_inicial: Number(g.valor_inicial),
    created_at: g.created_at as string,
    participantes:
      (g.gincana_participantes as unknown as { count: number }[] | null)?.[0]?.count ?? 0,
  }));

  return <GincanasClient gincanas={gincanas} migrationPendente={!!error} />;
}
