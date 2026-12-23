"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type {
  Gincana,
  GincanaCobranca,
  GincanaParticipante,
  GincanaPonto,
  GincanaProva,
  GincanaProvaTipo,
} from "@/lib/types";

/**
 * GINCANA (migrations 164 e 165).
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
}

/** A tela de uma prova: os pontos dela e, no leilão, as cobranças. */
export interface EstadoDaProva {
  gincana: Gincana;
  prova: GincanaProva;
  participantes: GincanaParticipante[];
  cobrancas: GincanaCobranca[];
  pontos: GincanaPonto[];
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
    return "Rode as migrations 164 e 165 no Supabase para a gincana funcionar";
  if (error.code === "23505") return "Já tem um participante com esse nome nesta gincana";
  return error.message;
}

/** Centavos certos: 2617 → 2617, "12,345" vira 12.35. */
function centavos(v: number): number {
  return Math.round(Number(v) * 100) / 100;
}

function limparNome(nome: string, max = 60): string {
  return nome.replace(/\s+/g, " ").trim().slice(0, max);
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

/** A gincana nova, já com os participantes (as provas entram depois). */
export async function criarGincana(input: { nome: string; participantes: string[] }): Promise<ComId> {
  const nome = limparNome(input.nome, 80);
  if (!nome) return { error: "Escreva o nome da gincana." };

  // nomes repetidos (mesmo com maiúscula diferente) entram uma vez só
  const vistos = new Set<string>();
  const nomes: string[] = [];
  for (const bruto of input.participantes) {
    const n = limparNome(bruto);
    const chave = n.toLocaleLowerCase("pt-BR");
    if (n && !vistos.has(chave)) {
      vistos.add(chave);
      nomes.push(n);
    }
  }
  if (nomes.length === 0) return { error: "Escreva o nome de pelo menos um participante." };
  if (nomes.length > 200) return { error: "Cabem até 200 participantes numa gincana." };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: g, error } = await supabase
    .from("gincanas")
    .insert({ nome, created_by: user.id })
    .select("id")
    .single();
  if (error || !g) return { error: erroDaGincana(error ?? { message: "Não foi possível criar a gincana" }) };

  const { error: errP } = await supabase
    .from("gincana_participantes")
    .insert(nomes.map((n, i) => ({ gincana_id: g.id, nome: n, ordem: i + 1 })));
  if (errP) {
    // sem participantes a gincana não serve: desfaz para não ficar pela metade
    await supabase.from("gincanas").delete().eq("id", g.id);
    return { error: erroDaGincana(errP) };
  }

  revalidar();
  return { ok: true, id: g.id };
}

/** Mais um participante. Nos leilões, a carteira dele já começa cheia. */
export async function adicionarParticipante(gincanaId: string, nomeBruto: string): Promise<ComId> {
  const nome = limparNome(nomeBruto);
  if (!nome) return { error: "Escreva o nome do participante." };
  const supabase = createClient();

  const { data: ultimo, error: errU } = await supabase
    .from("gincana_participantes")
    .select("ordem")
    .eq("gincana_id", gincanaId)
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errU) return { error: erroDaGincana(errU) };

  const { data, error } = await supabase
    .from("gincana_participantes")
    .insert({ gincana_id: gincanaId, nome, ordem: Number(ultimo?.ordem ?? 0) + 1 })
    .select("id")
    .single();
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
    return { error: "Este participante já arrematou item no leilão — não dá para tirar da gincana." };
  if ((pRes.count ?? 0) > 0)
    return { error: "Este participante já tem pontos — zere os pontos dele antes de tirar da gincana." };

  const { error } = await supabase.from("gincana_participantes").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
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
  const [gRes, partRes, provRes, ptsRes] = await Promise.all([
    supabase.from("gincanas").select("id, nome, created_by, created_at").eq("id", id).single(),
    supabase.from("gincana_participantes").select("id, gincana_id, nome, token, ordem, created_at").eq("gincana_id", id).order("ordem"),
    supabase.from("gincana_provas").select("*").eq("gincana_id", id).order("ordem").order("created_at"),
    supabase.from("gincana_pontos").select("id, gincana_id, prova_id, participante_id, pontos").eq("gincana_id", id),
  ]);
  const erro = gRes.error ?? partRes.error ?? provRes.error ?? ptsRes.error;
  if (erro || !gRes.data) return { error: erroDaGincana(erro ?? { message: "Gincana não encontrada" }) };
  return {
    gincana: gRes.data as Gincana,
    participantes: (partRes.data as GincanaParticipante[]) ?? [],
    provas: ((provRes.data as GincanaProva[]) ?? []).map(normalizarProva),
    pontos: ((ptsRes.data as GincanaPonto[]) ?? []).map((p) => ({ ...p, pontos: Number(p.pontos) })),
  };
}

function normalizarProva(p: GincanaProva): GincanaProva {
  return { ...p, valor_inicial: p.valor_inicial == null ? null : Number(p.valor_inicial) };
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
}): Promise<ComId> {
  const nome = limparNome(input.nome, 80);
  if (!nome) return { error: "Escreva o nome da prova." };
  if (input.tipo !== "pontos" && input.tipo !== "leilao") return { error: "Escolha o tipo da prova." };
  let valor: number | null = null;
  if (input.tipo === "leilao") {
    valor = centavos(input.valorInicial ?? 0);
    if (!Number.isFinite(valor) || valor <= 0)
      return { error: "Informe quanto cada participante recebe para o leilão." };
  }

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
      ordem: Number(ultima?.ordem ?? 0) + 1,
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
    .eq("gincana_id", prova.gincana_id);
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

  const [gRes, partRes, cRes, ptsRes] = await Promise.all([
    supabase.from("gincanas").select("id, nome, created_by, created_at").eq("id", gincanaId).single(),
    supabase.from("gincana_participantes").select("id, gincana_id, nome, token, ordem, created_at").eq("gincana_id", gincanaId).order("ordem"),
    prova.tipo === "leilao"
      ? supabase
          .from("gincana_cobrancas")
          .select("*")
          .eq("prova_id", provaId)
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    supabase.from("gincana_pontos").select("id, gincana_id, prova_id, participante_id, pontos").eq("prova_id", provaId),
  ]);
  const erro = gRes.error ?? partRes.error ?? cRes.error ?? ptsRes.error;
  if (erro || !gRes.data) return { error: erroDaGincana(erro ?? { message: "Gincana não encontrada" }) };
  return {
    gincana: gRes.data as Gincana,
    prova: normalizarProva(prova as GincanaProva),
    participantes: (partRes.data as GincanaParticipante[]) ?? [],
    cobrancas: ((cRes.data as GincanaCobranca[]) ?? []).map((c) => ({ ...c, valor: Number(c.valor) })),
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
  item: string;
  valor: number;
}): Promise<ComId> {
  const item = limparNome(input.item, 120);
  if (!item) return { error: "Escreva qual foi o item arrematado." };
  const valor = centavos(input.valor);
  if (!Number.isFinite(valor) || valor <= 0) return { error: "Informe o valor do arremate." };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const [provaRes, partRes, cobRes] = await Promise.all([
    supabase.from("gincana_provas").select("id, gincana_id, tipo, valor_inicial").eq("id", input.provaId).single(),
    supabase.from("gincana_participantes").select("id, nome, gincana_id").eq("id", input.participanteId).single(),
    supabase
      .from("gincana_cobrancas")
      .select("valor, situacao")
      .eq("prova_id", input.provaId)
      .eq("participante_id", input.participanteId)
      .neq("situacao", "cancelada"),
  ]);
  const prova = provaRes.data;
  const p = partRes.data;
  const erro = provaRes.error ?? partRes.error ?? cobRes.error;
  if (erro || !prova || !p) return { error: erroDaGincana(erro ?? { message: "Leilão ou participante não encontrado" }) };
  if (prova.tipo !== "leilao") return { error: "Esta prova não é um leilão." };
  if (p.gincana_id !== prova.gincana_id) return { error: "Participante de outra gincana." };

  // o já pago e o já cobrado (esperando pagamento) saem da carteira
  const comprometido = (cobRes.data ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const pago = (cobRes.data ?? []).filter((c) => c.situacao === "paga").reduce((s, c) => s + Number(c.valor), 0);
  const saldo = centavos(Number(prova.valor_inicial) - pago);
  const livre = centavos(Number(prova.valor_inicial) - comprometido);
  if (valor > livre) {
    const fmt = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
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
      valor,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível cobrar" }) };

  revalidar(prova.gincana_id as string);
  return { ok: true, id: data.id };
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
