"use server";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A CARTEIRA DO PARTICIPANTE DO LEILÃO (migrations 164 a 167) — sem login.
 *
 * Quem abre é o celular do participante, pelo link pessoal. A chave do link
 * (token) é conferida no banco a cada chamada: sem ela certa não se vê nem se
 * paga nada, e uma carteira nunca enxerga a de outro participante.
 *
 * O participante é cadastrado dentro do leilão e a carteira é daquele leilão:
 * o saldo é o valor inicial do leilão menos o que ele já pagou nele.
 */

const TOKEN = /^[0-9a-f]{32}$/;

export interface CobrancaDaCarteira {
  id: string;
  prova_id: string;
  item: string;
  valor: number;
  situacao: "pendente" | "paga" | "cancelada";
  pago_pelo: "celular" | "caixa" | null;
  pago_em: string | null;
  created_at: string;
}

export interface LeilaoDaCarteira {
  id: string;
  nome: string;
  valorInicial: number;
  /** O dinheiro que o leiloeiro adicionou (migration 169). */
  adicionado: number;
  saldo: number;
}

/** Dinheiro que o leiloeiro colocou na carteira (migration 169). */
export interface CreditoDaCarteira {
  id: string;
  prova_id: string;
  valor: number;
  motivo: string | null;
  created_at: string;
}

export interface EstadoDaCarteira {
  gincana: string;
  nome: string;
  leiloes: LeilaoDaCarteira[];
  cobrancas: CobrancaDaCarteira[];
  creditos: CreditoDaCarteira[];
  /** A soma dos pontos do participante em todas as provas. */
  pontos: number;
}

type Participante = { id: string; nome: string; gincana_id: string; prova_id: string | null };

async function participanteDoLink(
  admin: ReturnType<typeof createAdminClient>,
  token: string
): Promise<Participante | null> {
  if (!TOKEN.test(token)) return null;
  const { data } = await admin
    .from("gincana_participantes")
    .select("id, nome, gincana_id, prova_id")
    .eq("token", token)
    .maybeSingle();
  return (data as Participante | null) ?? null;
}

/** Saldos e cobranças da carteira — a tela pede de novo a cada poucos segundos. */
export async function estadoDaCarteira(token: string): Promise<EstadoDaCarteira | { error: string }> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { error: "O sistema está sem conexão com o banco. Avise o leiloeiro." };
  }
  const p = await participanteDoLink(admin, token);
  if (!p) return { error: "Link de carteira inválido. Peça o seu link ao leiloeiro." };

  // participante do leilão: a carteira é só daquele leilão (migration 167)
  const [gRes, provRes, cRes, ptsRes, crRes] = await Promise.all([
    admin.from("gincanas").select("nome").eq("id", p.gincana_id).single(),
    p.prova_id
      ? admin.from("gincana_provas").select("id, nome, valor_inicial").eq("id", p.prova_id).eq("tipo", "leilao")
      : Promise.resolve({ data: [] as { id: string; nome: string; valor_inicial: number }[], error: null }),
    admin
      .from("gincana_cobrancas")
      .select("id, prova_id, item, valor, situacao, pago_pelo, pago_em, created_at")
      .eq("participante_id", p.id)
      .order("created_at", { ascending: false }),
    admin.from("gincana_pontos").select("pontos").eq("participante_id", p.id),
    admin
      .from("gincana_creditos")
      .select("id, prova_id, valor, motivo, created_at")
      .eq("participante_id", p.id)
      .order("created_at", { ascending: false }),
  ]);
  if (gRes.error || !gRes.data || provRes.error || cRes.error || crRes.error)
    return { error: "Não foi possível ler a carteira. Tente de novo." };

  const cobrancas = ((cRes.data ?? []) as CobrancaDaCarteira[]).map((c) => ({ ...c, valor: Number(c.valor) }));
  const creditos = ((crRes.data ?? []) as CreditoDaCarteira[]).map((c) => ({ ...c, valor: Number(c.valor) }));
  const leiloes: LeilaoDaCarteira[] = (provRes.data ?? []).map((l) => {
    const valorInicial = Number(l.valor_inicial);
    const pago = cobrancas
      .filter((c) => c.prova_id === l.id && c.situacao === "paga")
      .reduce((s, c) => s + c.valor, 0);
    const adicionado = creditos.filter((c) => c.prova_id === l.id).reduce((s, c) => s + c.valor, 0);
    return {
      id: l.id as string,
      nome: l.nome as string,
      valorInicial,
      adicionado,
      saldo: Math.round((valorInicial + adicionado - pago) * 100) / 100,
    };
  });

  return {
    // no topo da carteira: o nome do leilão (ou da gincana, para quem é dela)
    gincana: leiloes[0]?.nome ?? (gRes.data.nome as string),
    nome: p.nome,
    leiloes,
    cobrancas,
    creditos,
    pontos: p.prova_id ? 0 : (ptsRes.data ?? []).reduce((s, x) => s + Number(x.pontos), 0),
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
