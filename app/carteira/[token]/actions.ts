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
 * o saldo é o valor inicial do leilão, mais o dinheiro que o leiloeiro
 * adicionou, menos o que ele já pagou nele. O item que está no telão aparece
 * aqui e o participante dá o lance pelo celular (migration 172).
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

/** O item que está no telão agora, para o participante dar o lance (migration 172). */
export interface LeilaoAoVivo {
  item: { id: string; nome: string; lance_inicial: number };
  /** O maior lance até agora: quanto, de quem, e se é dele. */
  maior: { valor: number; nome: string; meu: boolean } | null;
  /** Quantos lances o item já teve. */
  lances: number;
  /** O item já foi arrematado: por quem e por quanto. */
  arremate: { nome: string; valor: number; meu: boolean; pago: boolean } | null;
  /** O que a carteira ainda pode gastar (saldo − o já cobrado esperando pagamento). */
  livre: number;
  /** O leiloeiro deixou dar lance pelo celular (migration 177). */
  lancePeloCelular: boolean;
}

export interface EstadoDaCarteira {
  gincana: string;
  nome: string;
  leiloes: LeilaoDaCarteira[];
  cobrancas: CobrancaDaCarteira[];
  creditos: CreditoDaCarteira[];
  /** A soma dos pontos do participante em todas as provas. */
  pontos: number;
  /** O item no telão agora, se o leiloeiro pôs um. */
  aoVivo: LeilaoAoVivo | null;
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
    admin = createAdminClient({ semCache: true });
  } catch {
    return { error: "O sistema está sem conexão com o banco. Avise o leiloeiro." };
  }
  const p = await participanteDoLink(admin, token);
  if (!p) return { error: "Link de carteira inválido. Peça o seu link ao leiloeiro." };

  // participante do leilão: a carteira é só daquele leilão (migration 167)
  const [gRes, provRes, cRes, ptsRes, crRes] = await Promise.all([
    admin.from("gincanas").select("nome").eq("id", p.gincana_id).single(),
    p.prova_id
      ? admin.from("gincana_provas").select("*").eq("id", p.prova_id).eq("tipo", "leilao")
      : Promise.resolve({
          data: [] as { id: string; nome: string; valor_inicial: number; item_no_telao: string | null; lance_pelo_celular?: boolean }[],
          error: null,
        }),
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

  const aoVivo = await leilaoAoVivo(admin, p, provRes.data?.[0] ?? null, leiloes[0] ?? null, cobrancas);

  return {
    // no topo da carteira: o nome do leilão (ou da gincana, para quem é dela)
    gincana: leiloes[0]?.nome ?? (gRes.data.nome as string),
    nome: p.nome,
    leiloes,
    cobrancas,
    creditos,
    pontos: p.prova_id ? 0 : (ptsRes.data ?? []).reduce((s, x) => s + Number(x.pontos), 0),
    aoVivo,
  };
}

/** O item no telão, o maior lance e o arremate — o que o celular mostra para dar lance. */
async function leilaoAoVivo(
  admin: ReturnType<typeof createAdminClient>,
  p: Participante,
  prova: { id: string; item_no_telao: string | null; lance_pelo_celular?: boolean } | null,
  leilao: LeilaoDaCarteira | null,
  cobrancas: CobrancaDaCarteira[]
): Promise<LeilaoAoVivo | null> {
  if (!prova?.item_no_telao || !leilao) return null;
  const [itRes, lancesRes, cobRes] = await Promise.all([
    admin.from("gincana_itens").select("id, nome, lance_inicial").eq("id", prova.item_no_telao).maybeSingle(),
    admin
      .from("gincana_lances")
      .select("valor, participante_id")
      .eq("item_id", prova.item_no_telao)
      .order("valor", { ascending: false }),
    admin
      .from("gincana_cobrancas")
      .select("participante_id, valor, situacao")
      .eq("item_id", prova.item_no_telao)
      .neq("situacao", "cancelada")
      .maybeSingle(),
  ]);
  if (!itRes.data) return null;
  const maiorRow = lancesRes.data?.[0] ?? null;
  const ids = [maiorRow?.participante_id, cobRes.data?.participante_id].filter((x): x is string => !!x && x !== p.id);
  const { data: nomes } = ids.length
    ? await admin.from("gincana_participantes").select("id, nome").in("id", ids)
    : { data: [] as { id: string; nome: string }[] };
  const nomeDe = (id: string) => (id === p.id ? p.nome : (nomes ?? []).find((n) => n.id === id)?.nome ?? "—");

  const comprometido = cobrancas
    .filter((c) => c.prova_id === prova.id && c.situacao !== "cancelada")
    .reduce((s, c) => s + c.valor, 0);
  const pago = cobrancas
    .filter((c) => c.prova_id === prova.id && c.situacao === "paga")
    .reduce((s, c) => s + c.valor, 0);

  return {
    item: { id: itRes.data.id as string, nome: itRes.data.nome as string, lance_inicial: Number(itRes.data.lance_inicial) },
    maior: maiorRow
      ? { valor: Number(maiorRow.valor), nome: nomeDe(maiorRow.participante_id as string), meu: maiorRow.participante_id === p.id }
      : null,
    lances: (lancesRes.data ?? []).length,
    arremate: cobRes.data
      ? {
          nome: nomeDe(cobRes.data.participante_id as string),
          valor: Number(cobRes.data.valor),
          meu: cobRes.data.participante_id === p.id,
          pago: cobRes.data.situacao === "paga",
        }
      : null,
    // o saldo menos o que já está cobrado esperando pagamento
    livre: Math.round((leilao.saldo - (comprometido - pago)) * 100) / 100,
    // sem a migration 177 a coluna não vem: fica ligado, como era
    lancePeloCelular: prova.lance_pelo_celular !== false,
  };
}

/**
 * O participante dá o lance pelo celular, no item que está no telão. A função
 * do banco trava o item e confere tudo (migration 172): o lance passa do maior,
 * respeita o lance inicial e cabe na carteira.
 */
export async function ofertarLance(
  token: string,
  itemId: string,
  valor: number
): Promise<{ ok: true } | { error: string }> {
  let admin;
  try {
    admin = createAdminClient({ semCache: true });
  } catch {
    return { error: "O sistema está sem conexão com o banco. Avise o leiloeiro." };
  }
  const p = await participanteDoLink(admin, token);
  if (!p) return { error: "Link de carteira inválido. Peça o seu link ao leiloeiro." };
  const v = Math.round(Number(valor) * 100) / 100;
  if (!Number.isFinite(v) || v <= 0) return { error: "Informe o valor do lance." };
  if (v > 9_999_999) return { error: "Valor grande demais." };

  // o leiloeiro pode desligar o lance pelo celular (migration 177)
  if (p.prova_id) {
    const { data: leilao } = await admin.from("gincana_provas").select("*").eq("id", p.prova_id).maybeSingle();
    if (leilao && (leilao as { lance_pelo_celular?: boolean }).lance_pelo_celular === false)
      return { error: "O leiloeiro desligou o lance pelo celular. Levante a mão para dar o seu lance." };
  }

  const { data, error } = await admin.rpc("gincana_dar_lance", {
    p_participante: p.id,
    p_item: itemId,
    p_valor: v,
  });
  if (error) return { error: "Não foi possível dar o lance agora. Tente de novo." };
  if (data !== "ok") return { error: String(data) };
  return { ok: true };
}

/** Paga o item arrematado: sai da carteira, entra no caixa do leiloeiro. */
export async function pagarCobranca(token: string, cobrancaId: string): Promise<{ ok: true } | { error: string }> {
  let admin;
  try {
    admin = createAdminClient({ semCache: true });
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
