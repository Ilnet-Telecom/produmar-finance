"use server";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A CARTEIRA DO PARTICIPANTE DA GINCANA (migration 164) — sem login.
 *
 * Quem abre é o celular do participante, pelo link pessoal. A chave do link
 * (token) é conferida no banco a cada chamada: sem ela certa não se vê nem se
 * paga nada, e uma carteira nunca enxerga a de outro participante.
 */

const TOKEN = /^[0-9a-f]{32}$/;

export interface CobrancaDaCarteira {
  id: string;
  item: string;
  valor: number;
  situacao: "pendente" | "paga" | "cancelada";
  pago_pelo: "celular" | "caixa" | null;
  pago_em: string | null;
  created_at: string;
}

export interface EstadoDaCarteira {
  gincana: string;
  nome: string;
  saldo: number;
  valorInicial: number;
  cobrancas: CobrancaDaCarteira[];
}

type Participante = { id: string; nome: string; saldo: number; gincana_id: string };

async function participanteDoLink(
  admin: ReturnType<typeof createAdminClient>,
  token: string
): Promise<Participante | null> {
  if (!TOKEN.test(token)) return null;
  const { data } = await admin
    .from("gincana_participantes")
    .select("id, nome, saldo, gincana_id")
    .eq("token", token)
    .maybeSingle();
  return (data as Participante | null) ?? null;
}

/** Saldo e cobranças da carteira — a tela pede de novo a cada poucos segundos. */
export async function estadoDaCarteira(token: string): Promise<EstadoDaCarteira | { error: string }> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { error: "O sistema está sem conexão com o banco. Avise o leiloeiro." };
  }
  const p = await participanteDoLink(admin, token);
  if (!p) return { error: "Link de carteira inválido. Peça o seu link ao leiloeiro." };

  const [gRes, cRes] = await Promise.all([
    admin.from("gincanas").select("nome, valor_inicial").eq("id", p.gincana_id).single(),
    admin
      .from("gincana_cobrancas")
      .select("id, item, valor, situacao, pago_pelo, pago_em, created_at")
      .eq("participante_id", p.id)
      .order("created_at", { ascending: false }),
  ]);
  if (gRes.error || !gRes.data) return { error: "Não foi possível ler a carteira. Tente de novo." };

  return {
    gincana: gRes.data.nome as string,
    nome: p.nome,
    saldo: Number(p.saldo),
    valorInicial: Number(gRes.data.valor_inicial),
    cobrancas: ((cRes.data ?? []) as CobrancaDaCarteira[]).map((c) => ({ ...c, valor: Number(c.valor) })),
  };
}

/** Paga o item arrematado: sai da carteira, entra no caixa do leiloeiro. */
export async function pagarCobranca(token: string, cobrancaId: string): Promise<{ ok: true } | { error: string }> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { error: "O sistema está sem conexão com o banco. Avise o leiloeiro." };
  }
  const p = await participanteDoLink(admin, token);
  if (!p) return { error: "Link de carteira inválido. Peça o seu link ao leiloeiro." };

  const { data, error } = await admin.rpc("gincana_baixar_cobranca", {
    p_cobranca: cobrancaId,
    p_participante: p.id,
    p_pelo: "celular",
  });
  if (error) return { error: "Não foi possível pagar agora. Tente de novo." };
  if (data !== "ok") return { error: String(data) };
  return { ok: true };
}
