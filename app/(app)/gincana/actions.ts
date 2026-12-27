"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { calcularPontualidade, ehProvaDePresenca, formatIlnet } from "@/lib/gincana";
import type {
  Gincana,
  GincanaBingoBola,
  GincanaBingoCartela,
  GincanaChamada,
  GincanaCobranca,
  GincanaCredito,
  GincanaItem,
  GincanaLance,
  GincanaMembro,
  GincanaPremio,
  GincanaPresenca,
  GincanaParticipante,
  GincanaPonto,
  GincanaProva,
  GincanaProvaTipo,
} from "@/lib/types";

/**
 * GINCANA (migrations 164 a 170).
 *
 * A gincana tem participantes (pessoas ou equipes) e várias PROVAS. A prova
 * comum dá pontos; o LEILÃO é a prova com dinheiro de brincadeira: o leiloeiro
 * lança o item arrematado, quem arrematou e o valor, e a cobrança aparece na
 * carteira do participante (/carteira/<token>), que paga pelo celular. O
 * placar soma os pontos de todas as provas.
 *
 * Tudo aqui passa pelo login e pelo RLS do módulo Gincana — só o "receber
 * pelo caixa" usa o servidor, porque o pagamento é a função do banco que só o
 * servidor chama.
 */

type Simples = { ok: true } | { error: string };
type ComId = { ok: true; id: string } | { error: string };

/** A tela da gincana: provas, participantes e o placar. */
export interface EstadoDaGincana {
  gincana: Gincana;
  participantes: GincanaParticipante[];
  provas: GincanaProva[];
  pontos: GincanaPonto[];
  /** Os membros das equipes (migration 176). */
  membros: GincanaMembro[];
  /** Os prêmios em IL$ das equipes nas provas (migration 176). */
  premios: GincanaPremio[];
}

/** A tela de uma prova: os pontos dela e, no leilão, as cobranças. */
export interface EstadoDaProva {
  gincana: Gincana;
  prova: GincanaProva;
  participantes: GincanaParticipante[];
  cobrancas: GincanaCobranca[];
  /** Os itens (lotes) do leilão com o lance inicial — vazio na prova com pontos. */
  itens: GincanaItem[];
  /** O dinheiro que o leiloeiro adicionou às carteiras do leilão. */
  creditos: GincanaCredito[];
  /** Os lances anotados no leilão, do mais novo para o mais antigo (migration 170). */
  lances: GincanaLance[];
  /** As bolas sorteadas do bingo, na ordem em que saíram (migration 174). */
  bolas: GincanaBingoBola[];
  /** As cartelas do bingo cadastradas (migration 175). */
  cartelas: GincanaBingoCartela[];
  pontos: GincanaPonto[];
  /** Os membros das equipes da gincana (migration 176). */
  membros: GincanaMembro[];
  /** Os prêmios em IL$ desta prova (migration 176). */
  premios: GincanaPremio[];
  /** Quem já chegou, do primeiro ao último — só na prova com QR (migration 179). */
  presencas: GincanaPresenca[];
  /** Os pontos dados nas chamadas, do mais novo ao mais antigo — só na prova de presença (migration 182). */
  chamadas: GincanaChamada[];
}

function erroDaGincana(error: { code?: string; message: string }): string {
  if (error.code === "42501" || error.code === "PGRST116")
    return "Seu usuário não tem o módulo Gincana";
  if (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "PGRST202" ||
    error.code === "PGRST204" ||
    error.code === "42703" ||
    /gincana.*(does not exist|not find)|(does not exist|not find).*gincana|prova_id/i.test(error.message)
  )
    return "Rode as migrations 164 a 180 no Supabase para a gincana funcionar";
  if (error.code === "23505") return "Já tem um participante com esse nome nesta gincana";
  return error.message;
}

/** Centavos certos: 2617 → 2617, "12,345" vira 12.35. */
function centavos(v: number): number {
  return Math.round(Number(v) * 100) / 100;
}

function limparNome(nome: string, max = 60): string {
  // os nomes da gincana são gravados em CAIXA ALTA
  return nome.replace(/\s+/g, " ").trim().toLocaleUpperCase("pt-BR").slice(0, max);
}

async function conferirAcesso(supabase: ReturnType<typeof createClient>): Promise<string | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "Não autenticado";
  const { data, error } = await supabase.rpc("user_can_write_module", { module_slug: "gincana" });
  if (error) return error.message;
  if (!data) return "Seu usuário não tem o módulo Gincana";
  return null;
}

function revalidar(gincanaId?: string) {
  revalidatePath("/gincana");
  if (gincanaId) revalidatePath(`/gincana/${gincanaId}`, "layout");
}

// ─────────────────────────────────────────────────────────────────────────────
// A GINCANA E OS PARTICIPANTES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A gincana é uma só: o conjunto das provas. O módulo abre direto nela e o que
 * se cadastra são as provas e os participantes. Se ainda não existe (ou se foi
 * recomeçada do zero), nasce aqui, vazia.
 */
export async function aGincana(): Promise<ComId> {
  const supabase = createClient();
  const { data: existente, error: errE } = await supabase
    .from("gincanas")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (errE) return { error: erroDaGincana(errE) };
  if (existente) return { ok: true, id: existente.id as string };

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: g, error } = await supabase
    .from("gincanas")
    .insert({ nome: "Gincana", created_by: user.id })
    .select("id")
    .single();
  if (error || !g) return { error: erroDaGincana(error ?? { message: "Não foi possível abrir a gincana" }) };
  return { ok: true, id: g.id as string };
}

/**
 * Mais um participante. Sem `provaId` é da gincana (pontos e placar); com o
 * `provaId` de um leilão é só daquele leilão — a brincadeira à parte, com a
 * carteira já cheia.
 */
export async function adicionarParticipante(
  gincanaId: string,
  nomeBruto: string,
  provaId?: string | null
): Promise<ComId> {
  const nome = limparNome(nomeBruto);
  if (!nome) return { error: "Escreva o nome do participante." };
  const supabase = createClient();

  if (provaId) {
    const { data: prova, error: errP } = await supabase
      .from("gincana_provas")
      .select("gincana_id, tipo")
      .eq("id", provaId)
      .single();
    if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Leilão não encontrado" }) };
    if (prova.tipo !== "leilao" || prova.gincana_id !== gincanaId) return { error: "Esta prova não é um leilão." };
  }

  let ultimoQ = supabase
    .from("gincana_participantes")
    .select("ordem")
    .eq("gincana_id", gincanaId);
  ultimoQ = provaId ? ultimoQ.eq("prova_id", provaId) : ultimoQ.is("prova_id", null);
  const { data: ultimo, error: errU } = await ultimoQ
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errU) return { error: erroDaGincana(errU) };

  const { data, error } = await supabase
    .from("gincana_participantes")
    .insert({
      gincana_id: gincanaId,
      nome,
      ordem: Number(ultimo?.ordem ?? 0) + 1,
      ...(provaId ? { prova_id: provaId } : {}),
    })
    .select("id")
    .single();
  if (error?.code === "23505")
    return { error: provaId ? "Já tem um participante com esse nome neste leilão" : "Já tem um participante com esse nome nesta gincana" };
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível incluir" }) };

  revalidar(gincanaId);
  return { ok: true, id: data.id };
}

/** Tira da gincana quem ainda não arrematou nada nem fez ponto. */
export async function removerParticipante(id: string): Promise<Simples> {
  const supabase = createClient();
  const [cRes, pRes] = await Promise.all([
    supabase
      .from("gincana_cobrancas")
      .select("id", { count: "exact", head: true })
      .eq("participante_id", id)
      .neq("situacao", "cancelada"),
    supabase
      .from("gincana_pontos")
      .select("id", { count: "exact", head: true })
      .eq("participante_id", id)
      .neq("pontos", 0),
  ]);
  const erro = cRes.error ?? pRes.error;
  if (erro) return { error: erroDaGincana(erro) };
  if ((cRes.count ?? 0) > 0)
    return { error: "Este participante já arrematou item no leilão — cancele a cobrança antes de tirar." };
  if ((pRes.count ?? 0) > 0)
    return { error: "Este participante já tem pontos — zere os pontos dele antes de tirar da gincana." };

  const { error } = await supabase.from("gincana_participantes").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/**
 * Solta o nome preso a um celular pelo QR único do leilão (migration 181). A
 * chave da carteira troca junto: o celular antigo perde o acesso.
 */
export async function liberarCelular(id: string): Promise<Simples> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("gincana_participantes")
    .update({ aparelho: null, token: randomBytes(16).toString("hex") })
    .eq("id", id)
    .not("prova_id", "is", null)
    .select("id");
  if (error) return { error: erroDaGincana(error) };
  if (!data?.length) return { error: "Participante não encontrado neste leilão." };
  revalidar();
  return { ok: true };
}

/** Apaga a gincana inteira: participantes, provas, pontos e caixa. */
export async function apagarGincana(id: string): Promise<Simples> {
  const supabase = createClient();
  const { error } = await supabase.from("gincanas").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/** Tudo da gincana, para a tela (e o placar) se atualizar sozinha. */
export async function estadoDaGincana(id: string): Promise<EstadoDaGincana | { error: string }> {
  const supabase = createClient();
  const [gRes, partRes, provRes, ptsRes, memRes, preRes] = await Promise.all([
    supabase.from("gincanas").select("id, nome, created_by, created_at").eq("id", id).single(),
    supabase.from("gincana_participantes").select("id, gincana_id, nome, token, ordem, prova_id, created_at").eq("gincana_id", id).is("prova_id", null).order("ordem"),
    supabase.from("gincana_provas").select("*").eq("gincana_id", id).order("ordem").order("created_at"),
    supabase.from("gincana_pontos").select("id, gincana_id, prova_id, participante_id, pontos").eq("gincana_id", id),
    supabase.from("gincana_membros").select("*").eq("gincana_id", id).order("ordem").order("created_at"),
    supabase.from("gincana_premios").select("*").eq("gincana_id", id).order("created_at"),
  ]);
  const erro = gRes.error ?? partRes.error ?? provRes.error ?? ptsRes.error ?? memRes.error ?? preRes.error;
  if (erro || !gRes.data) return { error: erroDaGincana(erro ?? { message: "Gincana não encontrada" }) };
  return {
    gincana: gRes.data as Gincana,
    participantes: (partRes.data as GincanaParticipante[]) ?? [],
    provas: ((provRes.data as GincanaProva[]) ?? []).map(normalizarProva),
    membros: (memRes.data as GincanaMembro[]) ?? [],
    premios: ((preRes.data as GincanaPremio[]) ?? []).map((p) => ({ ...p, valor: Number(p.valor) })),
    pontos: ((ptsRes.data as GincanaPonto[]) ?? []).map((p) => ({ ...p, pontos: Number(p.pontos) })),
  };
}

function normalizarProva(p: GincanaProva): GincanaProva {
  return {
    ...p,
    valor_inicial: p.valor_inicial == null ? null : Number(p.valor_inicial),
    bingo_total: p.bingo_total == null ? null : Number(p.bingo_total),
    // sem a migration 177 a coluna não vem: fica ligado, como era
    lance_pelo_celular: p.lance_pelo_celular !== false,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AS PROVAS E OS PONTOS
// ─────────────────────────────────────────────────────────────────────────────

/** Prova nova, no fim da lista. O leilão precisa do valor de cada carteira. */
export async function criarProva(input: {
  gincanaId: string;
  nome: string;
  tipo: GincanaProvaTipo;
  valorInicial?: number;
  /** Só no bingo: quantos números. */
  bingoTotal?: number;
  /** As instruções da prova (migration 178). */
  observacao?: string;
}): Promise<ComId> {
  const nome = limparNome(input.nome, 80);
  if (!nome) return { error: "Escreva o nome da prova." };
  if (input.tipo !== "pontos" && input.tipo !== "leilao" && input.tipo !== "bingo")
    return { error: "Escolha o tipo da prova." };
  let total: number | null = null;
  if (input.tipo === "bingo") {
    total = Math.round(Number(input.bingoTotal ?? 0));
    if (!Number.isFinite(total) || total < 2 || total > 999)
      return { error: "O bingo tem de ter de 2 a 999 números." };
  }
  let valor: number | null = null;
  if (input.tipo === "leilao") {
    valor = centavos(input.valorInicial ?? 0);
    if (!Number.isFinite(valor) || valor <= 0)
      return { error: "Informe quanto cada participante recebe para o leilão." };
  }

  const observacao = limparObservacao(input.observacao);
  if (observacao && observacao.length > MAX_OBSERVACAO)
    return { error: `A observação passou de ${MAX_OBSERVACAO} letras. Encurte um pouco.` };

  const supabase = createClient();
  const { data: ultima, error: errU } = await supabase
    .from("gincana_provas")
    .select("ordem")
    .eq("gincana_id", input.gincanaId)
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errU) return { error: erroDaGincana(errU) };

  const { data, error } = await supabase
    .from("gincana_provas")
    .insert({
      gincana_id: input.gincanaId,
      nome,
      tipo: input.tipo,
      valor_inicial: valor,
      bingo_total: total,
      ordem: Number(ultima?.ordem ?? 0) + 1,
      // só manda a coluna quando tem texto: a prova sem observação entra mesmo sem a migration 178
      ...(observacao ? { observacao } : {}),
    })
    .select("id")
    .single();
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível criar a prova" }) };

  revalidar(input.gincanaId);
  return { ok: true, id: data.id };
}

/** Apaga a prova com os pontos dela (e, no leilão, o caixa). */
export async function apagarProva(id: string): Promise<Simples> {
  const supabase = createClient();
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("gincana_id")
    .eq("id", id)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Prova não encontrada" }) };
  const { error } = await supabase.from("gincana_provas").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidar(prova.gincana_id as string);
  return { ok: true };
}

/**
 * Os pontos da prova, de uma vez: participante → pontos. Em branco tira os
 * pontos daquele participante nesta prova.
 */
export async function salvarPontos(input: {
  provaId: string;
  pontos: Record<string, number | null>;
}): Promise<Simples> {
  const supabase = createClient();
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("id, gincana_id")
    .eq("id", input.provaId)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Prova não encontrada" }) };

  const { data: parts, error: errPart } = await supabase
    .from("gincana_participantes")
    .select("id")
    .eq("gincana_id", prova.gincana_id)
    .is("prova_id", null);
  if (errPart) return { error: erroDaGincana(errPart) };
  const daGincana = new Set((parts ?? []).map((p) => p.id as string));

  const gravar: { gincana_id: string; prova_id: string; participante_id: string; pontos: number; updated_at: string }[] = [];
  const tirar: string[] = [];
  const agora = new Date().toISOString();
  for (const [participanteId, bruto] of Object.entries(input.pontos)) {
    if (!daGincana.has(participanteId)) continue;
    if (bruto == null || !Number.isFinite(Number(bruto))) {
      tirar.push(participanteId);
      continue;
    }
    const pontos = Math.round(Number(bruto) * 100) / 100;
    if (Math.abs(pontos) > 99_999_999) return { error: "Pontuação grande demais." };
    gravar.push({
      gincana_id: prova.gincana_id as string,
      prova_id: prova.id as string,
      participante_id: participanteId,
      pontos,
      updated_at: agora,
    });
  }

  if (gravar.length > 0) {
    const { error } = await supabase
      .from("gincana_pontos")
      .upsert(gravar, { onConflict: "prova_id,participante_id" });
    if (error) return { error: erroDaGincana(error) };
  }
  if (tirar.length > 0) {
    const { error } = await supabase
      .from("gincana_pontos")
      .delete()
      .eq("prova_id", prova.id)
      .in("participante_id", tirar);
    if (error) return { error: erroDaGincana(error) };
  }

  revalidar(prova.gincana_id as string);
  return { ok: true };
}

/** Tudo de uma prova: os pontos e, se for leilão, as cobranças. */
export async function estadoDaProva(provaId: string): Promise<EstadoDaProva | { error: string }> {
  const supabase = createClient();
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("*")
    .eq("id", provaId)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Prova não encontrada" }) };
  const gincanaId = prova.gincana_id as string;

  const leilao = prova.tipo === "leilao";
  const bingo = prova.tipo === "bingo";
  const [gRes, partRes, cRes, itRes, ptsRes, crRes, lRes, bRes, ctRes, memRes, preRes, chRes, chamRes] = await Promise.all([
    supabase.from("gincanas").select("id, nome, created_by, created_at").eq("id", gincanaId).single(),
    // o leilão tem os participantes dele; a prova com pontos, os da gincana
    leilao
      ? supabase.from("gincana_participantes").select("*").eq("prova_id", provaId).order("ordem")
      : supabase.from("gincana_participantes").select("id, gincana_id, nome, token, ordem, prova_id, created_at").eq("gincana_id", gincanaId).is("prova_id", null).order("ordem"),
    leilao
      ? supabase
          .from("gincana_cobrancas")
          .select("*")
          .eq("prova_id", provaId)
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    leilao
      ? supabase.from("gincana_itens").select("*").eq("prova_id", provaId).order("ordem").order("created_at")
      : Promise.resolve({ data: [], error: null }),
    supabase.from("gincana_pontos").select("id, gincana_id, prova_id, participante_id, pontos").eq("prova_id", provaId),
    leilao
      ? supabase.from("gincana_creditos").select("*").eq("prova_id", provaId).order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    leilao
      ? supabase.from("gincana_lances").select("*").eq("prova_id", provaId).order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    bingo
      ? supabase.from("gincana_bingo_bolas").select("id, prova_id, numero, ordem, created_at").eq("prova_id", provaId).order("ordem")
      : Promise.resolve({ data: [], error: null }),
    bingo
      ? supabase.from("gincana_bingo_cartelas").select("id, prova_id, identificacao, comprador, numeros, created_at").eq("prova_id", provaId).order("created_at")
      : Promise.resolve({ data: [], error: null }),
    leilao
      ? Promise.resolve({ data: [], error: null })
      : supabase.from("gincana_membros").select("*").eq("gincana_id", gincanaId).order("ordem").order("created_at"),
    leilao
      ? Promise.resolve({ data: [], error: null })
      : supabase.from("gincana_premios").select("*").eq("prova_id", provaId),
    prova.presenca_token
      ? supabase.from("gincana_presencas").select("id, prova_id, equipe_id, membro_id, aparelho, chegou_em").eq("prova_id", provaId).order("chegou_em")
      : Promise.resolve({ data: [], error: null }),
    ehProvaDePresenca(prova as GincanaProva)
      ? supabase.from("gincana_chamadas").select("id, equipe_id, created_at").eq("prova_id", provaId).order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  const erro = gRes.error ?? partRes.error ?? cRes.error ?? itRes.error ?? ptsRes.error ?? crRes.error ?? lRes.error ?? bRes.error ?? ctRes.error ?? memRes.error ?? preRes.error ?? chRes.error ?? chamRes.error;
  if (erro || !gRes.data) return { error: erroDaGincana(erro ?? { message: "Gincana não encontrada" }) };
  return {
    gincana: gRes.data as Gincana,
    prova: normalizarProva(prova as GincanaProva),
    participantes: (partRes.data as GincanaParticipante[]) ?? [],
    cobrancas: ((cRes.data as GincanaCobranca[]) ?? []).map((c) => ({ ...c, valor: Number(c.valor) })),
    itens: ((itRes.data as GincanaItem[]) ?? []).map((i) => ({ ...i, lance_inicial: Number(i.lance_inicial) })),
    creditos: ((crRes.data as GincanaCredito[]) ?? []).map((c) => ({ ...c, valor: Number(c.valor) })),
    lances: ((lRes.data as GincanaLance[]) ?? []).map((l) => ({ ...l, valor: Number(l.valor) })),
    bolas: ((bRes.data as GincanaBingoBola[]) ?? []).map((b) => ({ ...b, numero: Number(b.numero), ordem: Number(b.ordem) })),
    presencas: (chRes.data ?? []).map((c) => ({
      id: c.id as string,
      prova_id: c.prova_id as string,
      equipe_id: c.equipe_id as string,
      membro_id: c.membro_id as string,
      chegou_em: c.chegou_em as string,
      manual: !c.aparelho,
    })),
    chamadas: (chamRes.data as GincanaChamada[]) ?? [],
    cartelas: ((ctRes.data as GincanaBingoCartela[]) ?? []).map((c) => ({ ...c, numeros: (c.numeros ?? []).map(Number) })),
    membros: (memRes.data as GincanaMembro[]) ?? [],
    premios: ((preRes.data as GincanaPremio[]) ?? []).map((p) => ({ ...p, valor: Number(p.valor) })),
    pontos: ((ptsRes.data as GincanaPonto[]) ?? []).map((p) => ({ ...p, pontos: Number(p.pontos) })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// O LEILÃO: o caixa do leiloeiro
// ─────────────────────────────────────────────────────────────────────────────

/**
 * O item arrematado: vira uma cobrança no celular de quem arrematou. Não
 * deixa cobrar mais do que a carteira do leilão tem livre — o lance não
 * poderia ter valido.
 */
export async function cobrarItem(input: {
  provaId: string;
  participanteId: string;
  /** O item cadastrado no leilão; sem ele vale o nome digitado em `item`. */
  itemId?: string | null;
  item: string;
  valor: number;
}): Promise<ComId> {
  let item = limparNome(input.item, 120);
  const valor = centavos(input.valor);
  if (!Number.isFinite(valor) || valor <= 0) return { error: "Informe o valor do arremate." };

  const supabase = createClient();

  // item do cadastro: tem de ser deste leilão, estar disponível e o lance não
  // pode ficar abaixo do lance inicial
  let itemId: string | null = null;
  if (input.itemId) {
    const [itRes, valendoRes] = await Promise.all([
      supabase.from("gincana_itens").select("id, prova_id, nome, lance_inicial").eq("id", input.itemId).single(),
      supabase
        .from("gincana_cobrancas")
        .select("id", { count: "exact", head: true })
        .eq("item_id", input.itemId)
        .neq("situacao", "cancelada"),
    ]);
    const erroIt = itRes.error ?? valendoRes.error;
    if (erroIt || !itRes.data) return { error: erroDaGincana(erroIt ?? { message: "Item não encontrado" }) };
    if (itRes.data.prova_id !== input.provaId) return { error: "Este item é de outro leilão." };
    if ((valendoRes.count ?? 0) > 0) return { error: `"${itRes.data.nome}" já foi arrematado.` };
    const minimo = Number(itRes.data.lance_inicial);
    if (valor < minimo)
      return {
        error: `O lance não pode ficar abaixo do lance inicial de ${formatIlnet(minimo)}.`,
      };
    itemId = itRes.data.id as string;
    item = limparNome(itRes.data.nome as string, 120);
  }
  if (!item) return { error: "Escreva qual foi o item arrematado." };

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const [provaRes, partRes, cobRes, credRes] = await Promise.all([
    supabase.from("gincana_provas").select("id, gincana_id, tipo, valor_inicial").eq("id", input.provaId).single(),
    supabase.from("gincana_participantes").select("id, nome, gincana_id, prova_id").eq("id", input.participanteId).single(),
    supabase
      .from("gincana_cobrancas")
      .select("valor, situacao")
      .eq("prova_id", input.provaId)
      .eq("participante_id", input.participanteId)
      .neq("situacao", "cancelada"),
    supabase
      .from("gincana_creditos")
      .select("valor")
      .eq("prova_id", input.provaId)
      .eq("participante_id", input.participanteId),
  ]);
  const prova = provaRes.data;
  const p = partRes.data;
  const erro = provaRes.error ?? partRes.error ?? cobRes.error ?? credRes.error;
  if (erro || !prova || !p) return { error: erroDaGincana(erro ?? { message: "Leilão ou participante não encontrado" }) };
  if (prova.tipo !== "leilao") return { error: "Esta prova não é um leilão." };
  if (p.prova_id !== prova.id) return { error: `${p.nome} não está neste leilão.` };

  // a carteira: o inicial + o dinheiro adicionado; o já pago e o já cobrado
  // (esperando pagamento) saem dela
  const total = Number(prova.valor_inicial) + (credRes.data ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const comprometido = (cobRes.data ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const pago = (cobRes.data ?? []).filter((c) => c.situacao === "paga").reduce((s, c) => s + Number(c.valor), 0);
  const saldo = centavos(total - pago);
  const livre = centavos(total - comprometido);
  if (valor > livre) {
    const fmt = formatIlnet;
    return {
      error:
        livre < saldo
          ? `${p.nome} só pode gastar ${fmt(livre)}: a carteira tem ${fmt(saldo)} e ${fmt(saldo - livre)} já estão cobrados esperando pagamento.`
          : `${p.nome} só tem ${fmt(livre)} na carteira.`,
    };
  }

  const { data, error } = await supabase
    .from("gincana_cobrancas")
    .insert({
      gincana_id: prova.gincana_id,
      prova_id: prova.id,
      participante_id: p.id,
      item,
      ...(itemId ? { item_id: itemId } : {}),
      valor,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error?.code === "23505") return { error: `"${item}" já foi arrematado.` };
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível cobrar" }) };

  // o item arrematado vai para o telão: todo mundo vê quem levou e por quanto
  if (itemId) await supabase.from("gincana_provas").update({ item_no_telao: itemId }).eq("id", prova.id);

  revalidar(prova.gincana_id as string);
  return { ok: true, id: data.id };
}

/**
 * Cadastra (sem `id`) ou corrige (com `id`) um item do leilão: o nome e o
 * lance inicial. O novo entra no fim da lista.
 */
export async function salvarItem(input: {
  id?: string;
  provaId: string;
  nome: string;
  lanceInicial: number;
}): Promise<ComId> {
  const nome = limparNome(input.nome, 120);
  if (!nome) return { error: "Escreva o nome do item." };
  const lance = centavos(input.lanceInicial);
  if (!Number.isFinite(lance) || lance < 0) return { error: "Informe o lance inicial." };
  if (lance > 9_999_999_999) return { error: "Lance inicial grande demais." };

  const supabase = createClient();
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("id, gincana_id, tipo")
    .eq("id", input.provaId)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Leilão não encontrado" }) };
  if (prova.tipo !== "leilao") return { error: "Esta prova não é um leilão." };

  if (input.id) {
    const { data, error } = await supabase
      .from("gincana_itens")
      .update({ nome, lance_inicial: lance })
      .eq("id", input.id)
      .eq("prova_id", prova.id)
      .select("id");
    if (error) return { error: erroDaGincana(error) };
    if (!data || data.length === 0) return { error: "Item não encontrado." };
    revalidar(prova.gincana_id as string);
    return { ok: true, id: input.id };
  }

  const { data: ultimo, error: errU } = await supabase
    .from("gincana_itens")
    .select("ordem")
    .eq("prova_id", prova.id)
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errU) return { error: erroDaGincana(errU) };

  const { data, error } = await supabase
    .from("gincana_itens")
    .insert({
      gincana_id: prova.gincana_id,
      prova_id: prova.id,
      nome,
      lance_inicial: lance,
      ordem: Number(ultimo?.ordem ?? 0) + 1,
    })
    .select("id")
    .single();
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível cadastrar o item" }) };
  revalidar(prova.gincana_id as string);
  return { ok: true, id: data.id };
}

/** Tira um item do leilão — só se ninguém arrematou. */
export async function apagarItem(id: string): Promise<Simples> {
  const supabase = createClient();
  const { count, error: errC } = await supabase
    .from("gincana_cobrancas")
    .select("id", { count: "exact", head: true })
    .eq("item_id", id)
    .neq("situacao", "cancelada");
  if (errC) return { error: erroDaGincana(errC) };
  if ((count ?? 0) > 0) return { error: "Este item já foi arrematado — cancele a cobrança antes de tirar." };
  const { error } = await supabase.from("gincana_itens").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/**
 * O leiloeiro lança saldo avulso na carteira de um ou mais participantes do
 * leilão (o mesmo valor para cada um). Entra para todos ou para ninguém, e na
 * hora: o celular deles e o caixa mostram o saldo novo.
 */
export async function adicionarDinheiro(input: {
  provaId: string;
  participanteIds: string[];
  valor: number;
  motivo?: string;
}): Promise<Simples> {
  const ids = Array.from(new Set(input.participanteIds));
  if (ids.length === 0) return { error: "Escolha pelo menos um participante." };
  const valor = centavos(input.valor);
  if (!Number.isFinite(valor) || valor <= 0) return { error: "Informe quanto vai entrar na carteira." };
  if (valor > 9_999_999) return { error: "Valor grande demais." };
  const motivo = limparNome(input.motivo ?? "", 120) || null;

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const [provaRes, partRes] = await Promise.all([
    supabase.from("gincana_provas").select("id, gincana_id, tipo").eq("id", input.provaId).single(),
    supabase.from("gincana_participantes").select("id").eq("prova_id", input.provaId).in("id", ids),
  ]);
  const prova = provaRes.data;
  const erro = provaRes.error ?? partRes.error;
  if (erro || !prova) return { error: erroDaGincana(erro ?? { message: "Leilão não encontrado" }) };
  if (prova.tipo !== "leilao") return { error: "Esta prova não é um leilão." };
  if ((partRes.data ?? []).length !== ids.length)
    return { error: "Um dos escolhidos não está mais neste leilão. Escolha de novo." };

  const { error } = await supabase.from("gincana_creditos").insert(
    ids.map((id) => ({
      gincana_id: prova.gincana_id,
      prova_id: prova.id,
      participante_id: id,
      valor,
      motivo,
      created_by: user.id,
    }))
  );
  if (error) return { error: erroDaGincana(error) };

  revalidar(prova.gincana_id as string);
  return { ok: true };
}

/**
 * Desfaz um dinheiro adicionado por engano — só se a carteira ainda tiver o
 * valor (o que já foi gasto não volta).
 */
export async function desfazerDinheiro(id: string): Promise<Simples> {
  const supabase = createClient();
  const { data: cr, error: errC } = await supabase
    .from("gincana_creditos")
    .select("id, prova_id, participante_id, valor")
    .eq("id", id)
    .single();
  if (errC || !cr) return { error: erroDaGincana(errC ?? { message: "Lançamento não encontrado" }) };

  const [provaRes, credRes, cobRes] = await Promise.all([
    supabase.from("gincana_provas").select("valor_inicial").eq("id", cr.prova_id).single(),
    supabase.from("gincana_creditos").select("valor").eq("prova_id", cr.prova_id).eq("participante_id", cr.participante_id),
    supabase
      .from("gincana_cobrancas")
      .select("valor")
      .eq("prova_id", cr.prova_id)
      .eq("participante_id", cr.participante_id)
      .eq("situacao", "paga"),
  ]);
  const erro = provaRes.error ?? credRes.error ?? cobRes.error;
  if (erro || !provaRes.data) return { error: erroDaGincana(erro ?? { message: "Leilão não encontrado" }) };
  const total =
    Number(provaRes.data.valor_inicial) + (credRes.data ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const pago = (cobRes.data ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const saldo = centavos(total - pago);
  if (saldo < Number(cr.valor)) {
    const fmt = formatIlnet;
    return { error: `Não dá para desfazer: a carteira só tem ${fmt(saldo)} — parte desse dinheiro já foi gasta.` };
  }

  const { error } = await supabase.from("gincana_creditos").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/** Desfaz uma cobrança que ainda não foi paga (lance errado, item trocado). */
export async function cancelarCobranca(id: string): Promise<Simples> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("gincana_cobrancas")
    .update({ situacao: "cancelada" })
    .eq("id", id)
    .eq("situacao", "pendente")
    .select("id");
  if (error) return { error: erroDaGincana(error) };
  if (!data || data.length === 0) return { error: "Esta cobrança já foi paga — não dá mais para cancelar." };
  revalidar();
  return { ok: true };
}

/**
 * O leiloeiro recebe pelo caixa (o celular do participante acabou a bateria,
 * ficou em casa...). O dinheiro sai da carteira do mesmo jeito.
 */
export async function receberNoCaixa(cobrancaId: string): Promise<Simples> {
  const supabase = createClient();
  const semAcesso = await conferirAcesso(supabase);
  if (semAcesso) return { error: semAcesso };

  const { data: c, error: errC } = await supabase
    .from("gincana_cobrancas")
    .select("id, participante_id")
    .eq("id", cobrancaId)
    .single();
  if (errC || !c) return { error: erroDaGincana(errC ?? { message: "Cobrança não encontrada" }) };

  let admin;
  try {
    admin = createAdminClient();
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Servidor sem a chave do Supabase" };
  }
  const { data, error } = await admin.rpc("gincana_baixar_cobranca", {
    p_cobranca: c.id,
    p_participante: c.participante_id,
    p_pelo: "caixa",
  });
  if (error) return { error: erroDaGincana(error) };
  if (data !== "ok") return { error: String(data) };

  revalidar();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// O TELÃO E OS LANCES (migration 170)
// ─────────────────────────────────────────────────────────────────────────────

/** Põe um item no telão (ou tira, com `itemId` nulo). */
export async function levarAoTelao(provaId: string, itemId: string | null): Promise<Simples> {
  const supabase = createClient();
  if (itemId) {
    const { data: it, error: errI } = await supabase.from("gincana_itens").select("prova_id").eq("id", itemId).single();
    if (errI || !it) return { error: erroDaGincana(errI ?? { message: "Item não encontrado" }) };
    if (it.prova_id !== provaId) return { error: "Este item é de outro leilão." };
  }
  const { error } = await supabase.from("gincana_provas").update({ item_no_telao: itemId }).eq("id", provaId);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/**
 * Zera o leilão para começar do zero: apaga os participantes e os itens dele.
 * Junto vão os lances, as cobranças (o caixa) e o dinheiro adicionado. Ficam o
 * leilão, o valor de cada carteira e o link do telão. O prêmio das provas que
 * tinha sido lançado neste leilão volta a esperar, para ser lançado de novo.
 */
export async function zerarLeilao(provaId: string): Promise<Simples> {
  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("id, gincana_id, tipo")
    .eq("id", provaId)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Leilão não encontrado" }) };
  if (prova.tipo !== "leilao") return { error: "Esta prova não é um leilão." };

  // os participantes levam os lances, as cobranças e o dinheiro adicionado
  const { error: errPart } = await supabase.from("gincana_participantes").delete().eq("prova_id", provaId);
  if (errPart) return { error: erroDaGincana(errPart) };
  const { error: errIt } = await supabase.from("gincana_itens").delete().eq("prova_id", provaId);
  if (errIt) return { error: erroDaGincana(errIt) };
  await supabase.from("gincana_provas").update({ item_no_telao: null }).eq("id", provaId);
  // o prêmio lançado aqui perdeu o dinheiro: volta a esperar (sem a migration 176, nada a fazer)
  await supabase.from("gincana_premios").update({ lancado_em: null, leilao_id: null }).eq("leilao_id", provaId);

  revalidar(prova.gincana_id as string);
  return { ok: true };
}

const MAX_OBSERVACAO = 4000;

/** O texto das instruções: tira os espaços das pontas e as linhas em branco a mais. */
function limparObservacao(bruto: string | null | undefined): string | null {
  const t = (bruto ?? "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t || null;
}

/** Escreve ou corrige a observação (as instruções) da prova (migration 178). */
export async function mudarObservacao(provaId: string, texto: string): Promise<Simples> {
  const observacao = limparObservacao(texto);
  if (observacao && observacao.length > MAX_OBSERVACAO)
    return { error: `A observação passou de ${MAX_OBSERVACAO} letras. Encurte um pouco.` };
  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  const { data, error } = await supabase
    .from("gincana_provas")
    .update({ observacao })
    .eq("id", provaId)
    .select("id, gincana_id");
  if (error) return { error: erroDaGincana(error) };
  if (!data || data.length === 0) return { error: "Prova não encontrada." };
  revalidar(data[0].gincana_id as string);
  return { ok: true };
}

/** Liga ou desliga o lance pelo celular neste leilão (migration 177). */
export async function mudarLancePeloCelular(provaId: string, ligado: boolean): Promise<Simples> {
  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  const { data, error } = await supabase
    .from("gincana_provas")
    .update({ lance_pelo_celular: ligado })
    .eq("id", provaId)
    .eq("tipo", "leilao")
    .select("id");
  if (error) return { error: erroDaGincana(error) };
  if (!data || data.length === 0) return { error: "Leilão não encontrado." };
  revalidar();
  return { ok: true };
}

/**
 * O leiloeiro anota um lance: quem deu e quanto. Tem de passar do maior lance
 * do item (e do lance inicial) e caber no que o participante pode gastar. O
 * item vai para o telão, que mostra o lance na hora.
 */
export async function darLance(input: {
  provaId: string;
  itemId: string;
  participanteId: string;
  valor: number;
}): Promise<ComId> {
  const valor = centavos(input.valor);
  if (!Number.isFinite(valor) || valor <= 0) return { error: "Informe o valor do lance." };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const [provaRes, itRes, partRes, lancesRes, valendoRes, cobRes, credRes] = await Promise.all([
    supabase.from("gincana_provas").select("id, gincana_id, tipo, valor_inicial").eq("id", input.provaId).single(),
    supabase.from("gincana_itens").select("id, prova_id, nome, lance_inicial").eq("id", input.itemId).single(),
    supabase.from("gincana_participantes").select("id, nome, prova_id").eq("id", input.participanteId).single(),
    supabase.from("gincana_lances").select("valor").eq("item_id", input.itemId).order("valor", { ascending: false }).limit(1),
    supabase
      .from("gincana_cobrancas")
      .select("id", { count: "exact", head: true })
      .eq("item_id", input.itemId)
      .neq("situacao", "cancelada"),
    supabase
      .from("gincana_cobrancas")
      .select("valor")
      .eq("prova_id", input.provaId)
      .eq("participante_id", input.participanteId)
      .neq("situacao", "cancelada"),
    supabase.from("gincana_creditos").select("valor").eq("prova_id", input.provaId).eq("participante_id", input.participanteId),
  ]);
  const prova = provaRes.data;
  const it = itRes.data;
  const p = partRes.data;
  const erro =
    provaRes.error ?? itRes.error ?? partRes.error ?? lancesRes.error ?? valendoRes.error ?? cobRes.error ?? credRes.error;
  if (erro || !prova || !it || !p) return { error: erroDaGincana(erro ?? { message: "Leilão, item ou participante não encontrado" }) };
  if (prova.tipo !== "leilao") return { error: "Esta prova não é um leilão." };
  if (it.prova_id !== prova.id) return { error: "Este item é de outro leilão." };
  if (p.prova_id !== prova.id) return { error: `${p.nome} não está neste leilão.` };
  if ((valendoRes.count ?? 0) > 0) return { error: `"${it.nome}" já foi arrematado.` };

  const maior = Number(lancesRes.data?.[0]?.valor ?? 0);
  const minimo = Number(it.lance_inicial);
  if (maior > 0 && valor <= maior) return { error: `O lance tem de passar de ${formatIlnet(maior)}.` };
  if (valor < minimo) return { error: `O lance não pode ficar abaixo do lance inicial de ${formatIlnet(minimo)}.` };

  // o que a carteira pode gastar: inicial + adicionado − o já cobrado (pago ou esperando)
  const total = Number(prova.valor_inicial) + (credRes.data ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const comprometido = (cobRes.data ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const livre = centavos(total - comprometido);
  if (valor > livre) return { error: `${p.nome} só pode gastar ${formatIlnet(livre)}.` };

  const { data, error } = await supabase
    .from("gincana_lances")
    .insert({
      gincana_id: prova.gincana_id,
      prova_id: prova.id,
      item_id: it.id,
      participante_id: p.id,
      valor,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível anotar o lance" }) };

  await supabase.from("gincana_provas").update({ item_no_telao: it.id }).eq("id", prova.id);
  revalidar(prova.gincana_id as string);
  return { ok: true, id: data.id };
}

/** Apaga um lance anotado por engano. */
export async function desfazerLance(id: string): Promise<Simples> {
  const supabase = createClient();
  const { error } = await supabase.from("gincana_lances").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/**
 * Muda o valor com que cada participante começa no leilão. Vale para a
 * carteira de todos, na hora. Não deixa ficar abaixo do que alguém já gastou
 * (ou tem cobrado esperando pagamento), descontado o dinheiro adicionado.
 */
export async function mudarValorInicial(provaId: string, valorInicial: number): Promise<Simples> {
  const valor = centavos(valorInicial);
  if (!Number.isFinite(valor) || valor < 0) return { error: "Informe o valor inicial." };
  if (valor > 9_999_999) return { error: "Valor grande demais." };

  const supabase = createClient();
  const [provaRes, partRes, cobRes, credRes] = await Promise.all([
    supabase.from("gincana_provas").select("id, gincana_id, tipo").eq("id", provaId).single(),
    supabase.from("gincana_participantes").select("id, nome").eq("prova_id", provaId),
    supabase.from("gincana_cobrancas").select("participante_id, valor").eq("prova_id", provaId).neq("situacao", "cancelada"),
    supabase.from("gincana_creditos").select("participante_id, valor").eq("prova_id", provaId),
  ]);
  const erro = provaRes.error ?? partRes.error ?? cobRes.error ?? credRes.error;
  if (erro || !provaRes.data) return { error: erroDaGincana(erro ?? { message: "Leilão não encontrado" }) };
  if (provaRes.data.tipo !== "leilao") return { error: "Esta prova não é um leilão." };

  // quem mais precisa: o já cobrado menos o dinheiro que ganhou
  const soma = (rows: { participante_id: string; valor: number }[] | null, id: string) =>
    (rows ?? []).filter((r) => r.participante_id === id).reduce((s, r) => s + Number(r.valor), 0);
  let pior: { nome: string; precisa: number } | null = null;
  for (const p of partRes.data ?? []) {
    const precisa = centavos(soma(cobRes.data, p.id) - soma(credRes.data, p.id));
    if (!pior || precisa > pior.precisa) pior = { nome: p.nome as string, precisa };
  }
  if (pior && valor < pior.precisa)
    return {
      error: `Não pode ficar abaixo de ${formatIlnet(pior.precisa)}: ${pior.nome} já gastou isso no leilão.`,
    };

  const { error } = await supabase.from("gincana_provas").update({ valor_inicial: valor }).eq("id", provaId);
  if (error) return { error: erroDaGincana(error) };
  revalidar(provaRes.data.gincana_id as string);
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// O BINGO (migration 174)
// ─────────────────────────────────────────────────────────────────────────────

/** Sorteia a próxima bola: um número de 1 ao total que ainda não saiu. */
export async function sortearBola(provaId: string): Promise<{ ok: true; numero: number } | { error: string }> {
  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  const { data, error } = await supabase.rpc("gincana_sortear_bola", { p_prova: provaId });
  if (error) return { error: erroDaGincana(error) };
  if (data == null) return { error: "Todas as bolas já foram sorteadas." };
  revalidar();
  return { ok: true, numero: Number(data) };
}

/** Tira a última bola sorteada (foi sem querer). */
export async function desfazerUltimaBola(provaId: string): Promise<Simples> {
  const supabase = createClient();
  const { data: ultima, error: errU } = await supabase
    .from("gincana_bingo_bolas")
    .select("id")
    .eq("prova_id", provaId)
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errU) return { error: erroDaGincana(errU) };
  if (!ultima) return { error: "Nenhuma bola foi sorteada ainda." };
  const { error } = await supabase.from("gincana_bingo_bolas").delete().eq("id", ultima.id);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/** Rodada nova: todas as bolas voltam para o globo. */
export async function recomecarBingo(provaId: string): Promise<Simples> {
  const supabase = createClient();
  const { error } = await supabase.from("gincana_bingo_bolas").delete().eq("prova_id", provaId);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/** Muda quantos números o bingo tem. Não deixa ficar abaixo de uma bola que já saiu. */
export async function mudarTotalDoBingo(provaId: string, total: number): Promise<Simples> {
  const n = Math.round(Number(total));
  if (!Number.isFinite(n) || n < 2 || n > 999) return { error: "O bingo tem de ter de 2 a 999 números." };
  const supabase = createClient();
  const { data: maior, error: errM } = await supabase
    .from("gincana_bingo_bolas")
    .select("numero")
    .eq("prova_id", provaId)
    .order("numero", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errM) return { error: erroDaGincana(errM) };
  if (maior && Number(maior.numero) > n)
    return { error: `Já saiu a bola ${maior.numero}. Para ter menos números, recomece o bingo antes.` };
  const { error } = await supabase.from("gincana_provas").update({ bingo_total: n }).eq("id", provaId).eq("tipo", "bingo");
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// AS CARTELAS DO BINGO (migration 175)
// ─────────────────────────────────────────────────────────────────────────────

/** Cartela nova (sem id) ou corrigida (com id): quem/qual é e os números dela. */
export async function salvarCartela(input: {
  provaId: string;
  id?: string;
  identificacao: string;
  /** Quem comprou; vazio = não vendida, não concorre (migration 180). */
  comprador: string;
  numeros: number[];
}): Promise<Simples> {
  const identificacao = limparNome(input.identificacao, 60);
  if (!identificacao) return { error: "Escreva o número ou o nome da cartela." };
  const numeros = Array.from(new Set((input.numeros ?? []).map((n) => Math.round(Number(n))))).sort((a, b) => a - b);
  if (numeros.length === 0) return { error: "Marque os números da cartela." };

  const supabase = createClient();
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("gincana_id, tipo, bingo_total")
    .eq("id", input.provaId)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Bingo não encontrado" }) };
  if (prova.tipo !== "bingo") return { error: "Esta prova não é um bingo." };
  const total = Number(prova.bingo_total ?? 75);
  const fora = numeros.filter((n) => !Number.isFinite(n) || n < 1 || n > total);
  if (fora.length > 0) return { error: `O bingo vai de 1 a ${total}: tire o ${fora.join(", ")}.` };

  const comprador = limparNome(input.comprador ?? "", 80) || null;
  const linha = { identificacao, comprador, numeros };
  const { error } = input.id
    ? await supabase.from("gincana_bingo_cartelas").update(linha).eq("id", input.id).eq("prova_id", input.provaId)
    : await supabase
        .from("gincana_bingo_cartelas")
        .insert({ ...linha, prova_id: input.provaId, gincana_id: prova.gincana_id });
  if (error) {
    if (error.code === "23505") return { error: `Já tem uma cartela ${identificacao} neste bingo.` };
    return { error: erroDaGincana(error) };
  }
  revalidar();
  return { ok: true };
}

/** Só o nome de quem comprou, direto da lista (migration 180). Vazio = não vendida. */
export async function salvarComprador(id: string, nome: string): Promise<Simples> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("gincana_bingo_cartelas")
    .update({ comprador: limparNome(nome ?? "", 80) || null })
    .eq("id", id)
    .select("id");
  if (error) return { error: erroDaGincana(error) };
  if (!data || data.length === 0) return { error: "Esta cartela não existe mais, ou o seu login não tem o módulo Gincana." };
  revalidar();
  return { ok: true };
}

export async function apagarCartela(id: string): Promise<Simples> {
  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  // o .select() devolve o que foi apagado: sem ele, o banco que não apaga nada
  // (a linha que o login não enxerga) passava por "apagada"
  const { data, error } = await supabase.from("gincana_bingo_cartelas").delete().eq("id", id).select("id");
  if (error) return { error: erroDaGincana(error) };
  if (!data || data.length === 0) {
    const { data: ainda } = await supabase.from("gincana_bingo_cartelas").select("id").eq("id", id).maybeSingle();
    if (ainda) return { error: "O banco não deixou apagar esta cartela. Confira se o seu login tem o módulo Gincana." };
    // já não existe: quem queria apagar fica satisfeito
  }
  revalidar();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// AS EQUIPES, OS MEMBROS E O PRÊMIO EM IL$ DAS PROVAS (migration 176)
// ─────────────────────────────────────────────────────────────────────────────

/** Mais um membro na equipe. */
export async function adicionarMembro(equipeId: string, nomeBruto: string): Promise<Simples> {
  const nome = limparNome(nomeBruto);
  if (!nome) return { error: "Escreva o nome do membro." };
  const supabase = createClient();
  const { data: equipe, error: errE } = await supabase
    .from("gincana_participantes")
    .select("gincana_id, prova_id")
    .eq("id", equipeId)
    .single();
  if (errE || !equipe) return { error: erroDaGincana(errE ?? { message: "Equipe não encontrada" }) };
  if (equipe.prova_id) return { error: "Isto não é uma equipe da gincana." };
  const { data: ultimo } = await supabase
    .from("gincana_membros")
    .select("ordem")
    .eq("equipe_id", equipeId)
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { error } = await supabase.from("gincana_membros").insert({
    gincana_id: equipe.gincana_id,
    equipe_id: equipeId,
    nome,
    ordem: Number(ultimo?.ordem ?? 0) + 1,
  });
  if (error?.code === "23505") return { error: `${nome} já é membro desta equipe.` };
  if (error) return { error: erroDaGincana(error) };
  revalidar(equipe.gincana_id as string);
  return { ok: true };
}

export async function removerMembro(id: string): Promise<Simples> {
  const supabase = createClient();
  const { error } = await supabase.from("gincana_membros").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/**
 * O prêmio em IL$ de cada equipe nesta prova: equipe → valor. Em branco tira o
 * prêmio. O prêmio que já foi lançado no caixa do leilão não muda mais.
 */
export async function salvarPremios(input: {
  provaId: string;
  premios: Record<string, number | null>;
}): Promise<Simples> {
  const supabase = createClient();
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("id, gincana_id, tipo")
    .eq("id", input.provaId)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Prova não encontrada" }) };
  if (prova.tipo === "leilao") return { error: "O leilão não dá prêmio." };

  const [{ data: equipes, error: errE }, { data: atuais, error: errA }] = await Promise.all([
    supabase.from("gincana_participantes").select("id").eq("gincana_id", prova.gincana_id).is("prova_id", null),
    supabase.from("gincana_premios").select("equipe_id, valor, lancado_em").eq("prova_id", prova.id),
  ]);
  if (errE || errA) return { error: erroDaGincana((errE ?? errA)!) };
  const daGincana = new Set((equipes ?? []).map((e) => e.id as string));
  const lancados = new Set((atuais ?? []).filter((a) => a.lancado_em).map((a) => a.equipe_id as string));

  const gravar: { gincana_id: string; prova_id: string; equipe_id: string; valor: number }[] = [];
  const tirar: string[] = [];
  for (const [equipeId, bruto] of Object.entries(input.premios)) {
    if (!daGincana.has(equipeId) || lancados.has(equipeId)) continue;
    const valor = bruto == null ? 0 : centavos(bruto);
    if (!Number.isFinite(valor) || valor < 0) return { error: "Valor de prêmio inválido." };
    if (valor === 0) tirar.push(equipeId);
    else gravar.push({ gincana_id: prova.gincana_id as string, prova_id: prova.id as string, equipe_id: equipeId, valor });
  }
  if (gravar.length > 0) {
    const { error } = await supabase.from("gincana_premios").upsert(gravar, { onConflict: "prova_id,equipe_id" });
    if (error) return { error: erroDaGincana(error) };
  }
  if (tirar.length > 0) {
    const { error } = await supabase
      .from("gincana_premios")
      .delete()
      .eq("prova_id", prova.id)
      .in("equipe_id", tirar)
      .is("lancado_em", null);
    if (error) return { error: erroDaGincana(error) };
  }
  revalidar(prova.gincana_id as string);
  return { ok: true };
}

export interface ResultadoDoLancamento {
  lancados: number;
  total: number;
  creditos: number;
  sem_membros: string[];
  novos: string[];
}

/**
 * Lança no caixa do leilão os prêmios que estão esperando: cada prêmio é
 * dividido entre os membros da equipe e vira dinheiro adicionado na carteira
 * de cada um. Quem não está no leilão entra nele pelo nome.
 */
export async function lancarPremiosNoLeilao(
  leilaoId: string
): Promise<{ ok: true; resultado: ResultadoDoLancamento } | { error: string }> {
  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  const { data, error } = await supabase.rpc("gincana_lancar_premios", { p_leilao: leilaoId });
  if (error) return { error: erroDaGincana(error) };
  const r = (data ?? {}) as Partial<ResultadoDoLancamento>;
  revalidar();
  return {
    ok: true,
    resultado: {
      lancados: Number(r.lancados ?? 0),
      total: Number(r.total ?? 0),
      creditos: Number(r.creditos ?? 0),
      sem_membros: r.sem_membros ?? [],
      novos: r.novos ?? [],
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// A PRESENÇA PELO QR CODE (migration 179)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cria o QR de presença da prova, ou muda o dia e a hora do início. O QR já
 * impresso continua valendo quando se muda o horário.
 */
export async function salvarPresenca(input: { provaId: string; dia: string; hora: string }): Promise<Simples> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dia)) return { error: "Informe o dia da prova." };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.hora)) return { error: "Informe a hora do início." };
  // o horário do Maranhão, que não tem horário de verão
  const inicio = new Date(`${input.dia}T${input.hora}:00-03:00`);
  if (Number.isNaN(inicio.getTime())) return { error: "Dia inválido." };

  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("id, gincana_id, tipo, presenca_token")
    .eq("id", input.provaId)
    .single();
  if (errP || !prova) return { error: erroDaGincana(errP ?? { message: "Prova não encontrada" }) };
  if (prova.tipo !== "pontos") return { error: "O QR de presença é só da prova com pontos." };

  const { error } = await supabase
    .from("gincana_provas")
    .update({
      presenca_inicio: inicio.toISOString(),
      presenca_token: (prova.presenca_token as string | null) ?? randomBytes(16).toString("hex"),
    })
    .eq("id", prova.id);
  if (error) return { error: erroDaGincana(error) };
  revalidar(prova.gincana_id as string);
  return { ok: true };
}

/** O organizador marca a chegada de quem está sem celular, com a hora de agora. */
export async function marcarChegada(provaId: string, membroId: string): Promise<Simples> {
  const supabase = createClient();
  const acesso = await conferirAcesso(supabase);
  if (acesso) return { error: acesso };
  const [pRes, mRes] = await Promise.all([
    supabase.from("gincana_provas").select("id, gincana_id, presenca_token").eq("id", provaId).single(),
    supabase.from("gincana_membros").select("id, gincana_id, equipe_id").eq("id", membroId).single(),
  ]);
  const erro = pRes.error ?? mRes.error;
  if (erro || !pRes.data || !mRes.data) return { error: erroDaGincana(erro ?? { message: "Membro não encontrado" }) };
  if (!pRes.data.presenca_token || pRes.data.gincana_id !== mRes.data.gincana_id)
    return { error: "Esta prova não tem o QR de presença." };
  const { error } = await supabase.from("gincana_presencas").insert({
    gincana_id: pRes.data.gincana_id,
    prova_id: provaId,
    equipe_id: mRes.data.equipe_id,
    membro_id: membroId,
  });
  if (error?.code === "23505") return { error: "A chegada deste membro já está registrada." };
  if (error) return { error: erroDaGincana(error) };
  return { ok: true };
}

/** Tira uma chegada registrada por engano; o membro (e o celular) pode registrar de novo. */
export async function apagarChegada(id: string): Promise<Simples> {
  const supabase = createClient();
  const { data, error } = await supabase.from("gincana_presencas").delete().eq("id", id).select("id");
  if (error) return { error: erroDaGincana(error) };
  if (!data || data.length === 0) return { error: "Esta chegada não foi encontrada." };
  return { ok: true };
}

/** Lança no placar os pontos da pontualidade, calculados das chegadas. Só depois do início. */
export async function lancarPontualidade(provaId: string): Promise<Simples> {
  const estado = await estadoDaProva(provaId);
  if ("error" in estado) return estado;
  const inicio = estado.prova.presenca_inicio;
  if (!inicio) return { error: "Esta prova não tem o QR de presença." };
  if (Date.now() < new Date(inicio).getTime()) return { error: "Espere o início da prova para lançar os pontos." };
  const r = calcularPontualidade(estado.presencas, inicio, estado.participantes.map((p) => p.id));
  if (!r.primeiro) return { error: "Ninguém registrou a chegada até o início da prova." };
  return salvarPontos({
    provaId,
    pontos: Object.fromEntries(Object.entries(r.equipes).map(([id, e]) => [id, e.pontos])),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// A PROVA DE PRESENÇA: 1 ponto por chamada (migration 182)
// ─────────────────────────────────────────────────────────────────────────────

/** A equipe se reuniu no local na chamada: ganha 1 ponto, somado no placar. */
export async function marcarChamada(provaId: string, equipeId: string): Promise<Simples> {
  const { error } = await createClient().rpc("gincana_marcar_chamada", { p_prova: provaId, p_equipe: equipeId });
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}

/** Marcou a equipe errada: apaga a chamada e tira o ponto. */
export async function desfazerChamada(id: string): Promise<Simples> {
  const { error } = await createClient().rpc("gincana_desfazer_chamada", { p_chamada: id });
  if (error) return { error: erroDaGincana(error) };
  revalidar();
  return { ok: true };
}
