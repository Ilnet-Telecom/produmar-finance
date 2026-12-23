"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Gincana, GincanaCobranca, GincanaParticipante } from "@/lib/types";

/**
 * GINCANA — o caixa do leiloeiro (migration 164).
 *
 * O leiloeiro lança o item arrematado, quem arrematou e o valor; a cobrança
 * aparece na carteira do participante (/carteira/<token>), que paga pelo
 * celular. Tudo aqui passa pelo login e pelo RLS do módulo Gincana — só o
 * "receber pelo caixa" usa o servidor, porque o pagamento é a função do banco
 * que só o servidor chama.
 */

type Simples = { ok: true } | { error: string };
type ComId = { ok: true; id: string } | { error: string };

export interface EstadoDaGincana {
  gincana: Gincana;
  participantes: GincanaParticipante[];
  cobrancas: GincanaCobranca[];
}

function erroDaGincana(error: { code?: string; message: string }): string {
  if (error.code === "42501" || error.code === "PGRST116")
    return "Seu usuário não tem o módulo Gincana";
  if (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "PGRST202" ||
    /gincana.*(does not exist|not find)|(does not exist|not find).*gincana/i.test(error.message)
  )
    return "Rode a migration 164 no Supabase para a gincana funcionar";
  if (error.code === "23505") return "Já tem um participante com esse nome nesta gincana";
  return error.message;
}

/** Centavos certos: 2617 → 2617, "12,345" vira 12.35. */
function centavos(v: number): number {
  return Math.round(Number(v) * 100) / 100;
}

function limparNome(nome: string): string {
  return nome.replace(/\s+/g, " ").trim().slice(0, 60);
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

/** A gincana nova, já com os participantes e a carteira de cada um. */
export async function criarGincana(input: {
  nome: string;
  valorInicial: number;
  participantes: string[];
}): Promise<ComId> {
  const nome = input.nome.replace(/\s+/g, " ").trim();
  if (!nome) return { error: "Escreva o nome da gincana." };
  const valor = centavos(input.valorInicial);
  if (!Number.isFinite(valor) || valor <= 0)
    return { error: "Informe quanto cada participante recebe." };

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
    .insert({ nome, valor_inicial: valor, created_by: user.id })
    .select("id")
    .single();
  if (error || !g) return { error: erroDaGincana(error ?? { message: "Não foi possível criar a gincana" }) };

  const { error: errP } = await supabase.from("gincana_participantes").insert(
    nomes.map((n, i) => ({ gincana_id: g.id, nome: n, saldo: valor, ordem: i + 1 }))
  );
  if (errP) {
    // sem participantes a gincana não serve: desfaz para não ficar pela metade
    await supabase.from("gincanas").delete().eq("id", g.id);
    return { error: erroDaGincana(errP) };
  }

  revalidatePath("/gincana");
  return { ok: true, id: g.id };
}

/** Mais um participante, com a carteira cheia do valor da gincana. */
export async function adicionarParticipante(gincanaId: string, nomeBruto: string): Promise<ComId> {
  const nome = limparNome(nomeBruto);
  if (!nome) return { error: "Escreva o nome do participante." };
  const supabase = createClient();

  const { data: g, error: errG } = await supabase
    .from("gincanas")
    .select("valor_inicial")
    .eq("id", gincanaId)
    .single();
  if (errG || !g) return { error: erroDaGincana(errG ?? { message: "Gincana não encontrada" }) };

  const { data: ultimo } = await supabase
    .from("gincana_participantes")
    .select("ordem")
    .eq("gincana_id", gincanaId)
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await supabase
    .from("gincana_participantes")
    .insert({
      gincana_id: gincanaId,
      nome,
      saldo: Number(g.valor_inicial),
      ordem: Number(ultimo?.ordem ?? 0) + 1,
    })
    .select("id")
    .single();
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível incluir" }) };

  revalidatePath(`/gincana/${gincanaId}`);
  return { ok: true, id: data.id };
}

/** Tira da gincana quem ainda não arrematou nada (quem tem cobrança fica). */
export async function removerParticipante(id: string): Promise<Simples> {
  const supabase = createClient();
  const { count, error: errC } = await supabase
    .from("gincana_cobrancas")
    .select("id", { count: "exact", head: true })
    .eq("participante_id", id)
    .neq("situacao", "cancelada");
  if (errC) return { error: erroDaGincana(errC) };
  if ((count ?? 0) > 0)
    return { error: "Este participante já tem item arrematado — não dá para tirar da gincana." };

  const { error } = await supabase.from("gincana_participantes").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidatePath("/gincana");
  return { ok: true };
}

/**
 * O item arrematado: vira uma cobrança no celular de quem arrematou. Não
 * deixa cobrar mais do que a carteira tem — o lance não poderia ter valido.
 */
export async function cobrarItem(input: {
  gincanaId: string;
  participanteId: string;
  item: string;
  valor: number;
}): Promise<ComId> {
  const item = input.item.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!item) return { error: "Escreva qual foi o item arrematado." };
  const valor = centavos(input.valor);
  if (!Number.isFinite(valor) || valor <= 0) return { error: "Informe o valor do arremate." };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: p, error: errP } = await supabase
    .from("gincana_participantes")
    .select("id, nome, saldo, gincana_id")
    .eq("id", input.participanteId)
    .single();
  if (errP || !p) return { error: erroDaGincana(errP ?? { message: "Participante não encontrado" }) };
  if (p.gincana_id !== input.gincanaId) return { error: "Participante de outra gincana." };

  // o que já está cobrado e não pago também sai da carteira
  const { data: pendentes, error: errPend } = await supabase
    .from("gincana_cobrancas")
    .select("valor")
    .eq("participante_id", p.id)
    .eq("situacao", "pendente");
  if (errPend) return { error: erroDaGincana(errPend) };
  const jaCobrado = (pendentes ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const livre = centavos(Number(p.saldo) - jaCobrado);
  if (valor > livre) {
    const fmt = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    return {
      error:
        jaCobrado > 0
          ? `${p.nome} só pode gastar ${fmt(livre)}: a carteira tem ${fmt(Number(p.saldo))} e ${fmt(jaCobrado)} já estão cobrados esperando pagamento.`
          : `${p.nome} só tem ${fmt(livre)} na carteira.`,
    };
  }

  const { data, error } = await supabase
    .from("gincana_cobrancas")
    .insert({
      gincana_id: input.gincanaId,
      participante_id: p.id,
      item,
      valor,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error || !data) return { error: erroDaGincana(error ?? { message: "Não foi possível cobrar" }) };

  revalidatePath(`/gincana/${input.gincanaId}`);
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
  revalidatePath("/gincana");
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

  revalidatePath("/gincana");
  return { ok: true };
}

/** Apaga a gincana inteira: participantes, carteiras e cobranças. */
export async function apagarGincana(id: string): Promise<Simples> {
  const supabase = createClient();
  const { error } = await supabase.from("gincanas").delete().eq("id", id);
  if (error) return { error: erroDaGincana(error) };
  revalidatePath("/gincana");
  return { ok: true };
}

/** Tudo da gincana, para o caixa se atualizar sozinho a cada poucos segundos. */
export async function estadoDaGincana(id: string): Promise<EstadoDaGincana | { error: string }> {
  const supabase = createClient();
  const [gRes, pRes, cRes] = await Promise.all([
    supabase.from("gincanas").select("*").eq("id", id).single(),
    supabase.from("gincana_participantes").select("*").eq("gincana_id", id).order("ordem"),
    supabase
      .from("gincana_cobrancas")
      .select("*")
      .eq("gincana_id", id)
      .order("created_at", { ascending: false }),
  ]);
  const erro = gRes.error ?? pRes.error ?? cRes.error;
  if (erro || !gRes.data) return { error: erroDaGincana(erro ?? { message: "Gincana não encontrada" }) };
  return {
    gincana: gRes.data as Gincana,
    participantes: (pRes.data as GincanaParticipante[]) ?? [],
    cobrancas: (cRes.data as GincanaCobranca[]) ?? [],
  };
}
