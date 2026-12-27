"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { cartelaConcorre, cartelasPerto, type CartelaPerto } from "@/lib/gincana";

/**
 * O TELÃO DO LEILÃO (migration 170) — sem login, só mostra.
 *
 * Abre pelo link do leilão (/telao/<token>) no computador ligado ao projetor
 * ou à TV. A chave do link é conferida no banco a cada chamada. Mostra o item
 * que o leiloeiro pôs no telão, os lances, quem arrematou e por quanto, e a
 * confirmação quando o arrematador paga. Não grava nada.
 */

const TOKEN = /^[0-9a-f]{32}$/;

export interface LanceDoTelao {
  id: string;
  nome: string;
  valor: number;
  created_at: string;
}

export interface ArremateDoTelao {
  id: string;
  item_id: string | null;
  item: string;
  nome: string;
  valor: number;
  situacao: "pendente" | "paga";
  pago_em: string | null;
}

export interface EstadoDoTelao {
  leilao: string;
  item: { id: string; nome: string; lance_inicial: number } | null;
  /** Os lances do item no telão, do maior para o menor. */
  lances: LanceDoTelao[];
  /** O arremate do item no telão, se já saiu. */
  arremate: ArremateDoTelao | null;
  /** Os últimos arremates do leilão (pagos ou esperando), do mais novo. */
  ultimos: ArremateDoTelao[];
  /** Os últimos pagamentos, do mais novo — para o aviso de pagamento confirmado. */
  pagamentos: ArremateDoTelao[];
  itensTotal: number;
  itensVendidos: number;
}

export async function estadoDoTelao(token: string): Promise<EstadoDoTelao | { error: string }> {
  if (!TOKEN.test(token ?? "")) return { error: "Link do telão inválido." };

  let admin;
  try {
    admin = createAdminClient({ semCache: true });
  } catch {
    return { error: "O servidor está sem a chave do banco." };
  }

  const { data: prova, error: errP } = await admin
    .from("gincana_provas")
    .select("id, nome, tipo, item_no_telao")
    .eq("telao_token", token)
    .maybeSingle();
  if (errP) return { error: "Não foi possível abrir o telão agora." };
  if (!prova || prova.tipo !== "leilao") return { error: "Link do telão inválido." };

  const [partRes, itensRes, cobRes, lancesRes] = await Promise.all([
    admin.from("gincana_participantes").select("id, nome").eq("prova_id", prova.id),
    admin.from("gincana_itens").select("id, nome, lance_inicial").eq("prova_id", prova.id),
    admin
      .from("gincana_cobrancas")
      .select("id, item_id, item, participante_id, valor, situacao, pago_em, created_at")
      .eq("prova_id", prova.id)
      .neq("situacao", "cancelada")
      .order("created_at", { ascending: false }),
    prova.item_no_telao
      ? admin
          .from("gincana_lances")
          .select("id, participante_id, valor, created_at")
          .eq("item_id", prova.item_no_telao)
          .order("valor", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  const erro = partRes.error ?? itensRes.error ?? cobRes.error ?? lancesRes.error;
  if (erro) return { error: "Não foi possível abrir o telão agora." };

  const nomes = new Map((partRes.data ?? []).map((p) => [p.id as string, p.nome as string]));
  const nomeDe = (id: string) => nomes.get(id) ?? "—";

  const arremates: ArremateDoTelao[] = (cobRes.data ?? []).map((c) => ({
    id: c.id as string,
    item_id: (c.item_id as string | null) ?? null,
    item: c.item as string,
    nome: nomeDe(c.participante_id as string),
    valor: Number(c.valor),
    situacao: c.situacao as "pendente" | "paga",
    pago_em: (c.pago_em as string | null) ?? null,
  }));

  const itemRow = (itensRes.data ?? []).find((i) => i.id === prova.item_no_telao) ?? null;
  const vendidosIds = new Set(arremates.map((a) => a.item_id).filter(Boolean));

  return {
    leilao: prova.nome as string,
    item: itemRow
      ? { id: itemRow.id as string, nome: itemRow.nome as string, lance_inicial: Number(itemRow.lance_inicial) }
      : null,
    lances: (lancesRes.data ?? []).map((l) => ({
      id: l.id as string,
      nome: nomeDe(l.participante_id as string),
      valor: Number(l.valor),
      created_at: l.created_at as string,
    })),
    arremate: itemRow ? arremates.find((a) => a.item_id === itemRow.id) ?? null : null,
    ultimos: arremates.slice(0, 8),
    pagamentos: arremates
      .filter((a) => a.situacao === "paga" && a.pago_em)
      .sort((a, b) => (b.pago_em ?? "").localeCompare(a.pago_em ?? ""))
      .slice(0, 10),
    itensTotal: (itensRes.data ?? []).length,
    itensVendidos: (itensRes.data ?? []).filter((i) => vendidosIds.has(i.id as string)).length,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// O TELÃO DO BINGO (migration 174) — o mesmo link, quando a prova é um bingo
// ─────────────────────────────────────────────────────────────────────────────

export interface EstadoDoBingo {
  bingo: string;
  total: number;
  /** As bolas sorteadas, na ordem de chamada (a primeira primeiro). */
  bolas: { id: string; numero: number; ordem: number }[];
  /** As cartelas a 5 bolas ou menos de completar, das mais perto (migration 175). */
  perto: CartelaPerto[];
  /** Quantas cartelas concorrem (as que têm comprador, migration 180). */
  cartelasTotal: number;
}

export async function estadoDoBingo(token: string): Promise<EstadoDoBingo | { error: string }> {
  if (!TOKEN.test(token ?? "")) return { error: "Link do telão inválido." };

  let admin;
  try {
    admin = createAdminClient({ semCache: true });
  } catch {
    return { error: "O servidor está sem a chave do banco." };
  }

  const { data: prova, error: errP } = await admin
    .from("gincana_provas")
    .select("id, nome, tipo, bingo_total")
    .eq("telao_token", token)
    .maybeSingle();
  if (errP) return { error: "Não foi possível abrir o telão agora." };
  if (!prova || prova.tipo !== "bingo") return { error: "Link do telão inválido." };

  const [bolasRes, cartelasRes] = await Promise.all([
    admin.from("gincana_bingo_bolas").select("id, numero, ordem").eq("prova_id", prova.id).order("ordem"),
    admin.from("gincana_bingo_cartelas").select("id, identificacao, comprador, numeros").eq("prova_id", prova.id),
  ]);
  if (bolasRes.error) return { error: "Não foi possível abrir o telão agora." };
  const bolas = bolasRes.data;
  // sem a migration 175 o telão segue, só sem as cartelas
  const cartelas = (cartelasRes.data ?? []).map((c) => ({
    id: c.id as string,
    identificacao: c.identificacao as string,
    comprador: (c.comprador as string | null) ?? null,
    numeros: ((c.numeros as number[] | null) ?? []).map(Number),
  }));

  return {
    bingo: prova.nome as string,
    total: Number(prova.bingo_total ?? 75),
    bolas: (bolas ?? []).map((b) => ({ id: b.id as string, numero: Number(b.numero), ordem: Number(b.ordem) })),
    perto: cartelasPerto(cartelas, (bolas ?? []).map((b) => Number(b.numero)), 5),
    cartelasTotal: cartelas.filter(cartelaConcorre).length,
  };
}

/** Que telão é este link: leilão ou bingo. */
export async function tipoDoTelao(token: string): Promise<"leilao" | "bingo" | null> {
  if (!TOKEN.test(token ?? "")) return null;
  try {
    const { data } = await createAdminClient({ semCache: true }).from("gincana_provas").select("tipo").eq("telao_token", token).maybeSingle();
    return data?.tipo === "bingo" ? "bingo" : data?.tipo === "leilao" ? "leilao" : null;
  } catch {
    return null;
  }
}
