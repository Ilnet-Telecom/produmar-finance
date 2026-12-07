"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

/**
 * ALIMENTAÇÃO — a lista de quem come o bandeco e a marcação de cada dia
 * (migration 154). A lista é à parte do cadastro de Colaboradores: quem veio
 * fazer só uma diária ou outro serviço também come, sem virar colaborador.
 */

type Resultado = { ok: true; id: string } | { error: string };
type Simples = { ok: true } | { error: string };

const DATA = /^\d{4}-\d{2}-\d{2}$/;

function erroDaAlimentacao(error: { code?: string; message: string }): string {
  if (error.code === "42501" || error.code === "PGRST116")
    return "Seu usuário não tem permissão para marcar a alimentação";
  if (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /alimentacao.*(does not exist|not find)|(does not exist|not find).*alimentacao/i.test(
      error.message
    )
  )
    return "Rode a migration 154 no Supabase para guardar a alimentação";
  return error.message;
}

async function usuario(supabase: ReturnType<typeof createClient>) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

/** O valor de cada refeição hoje (155). Sem a config, R$ 15,00. */
async function valorDaRefeicao(supabase: ReturnType<typeof createClient>): Promise<number> {
  const { data } = await supabase
    .from("alimentacao_config")
    .select("valor_refeicao")
    .eq("id", 1)
    .maybeSingle();
  const v = Number((data as { valor_refeicao?: number } | null)?.valor_refeicao);
  return Number.isFinite(v) && v >= 0 ? v : 15;
}

/**
 * Troca o valor da refeição. Vale para o que for marcado daqui para frente:
 * o que já foi marcado guarda o valor que tinha (155).
 */
export async function salvarValorRefeicao(valor: number): Promise<Simples> {
  const v = Math.round(Number(valor) * 100) / 100;
  if (!Number.isFinite(v) || v < 0) return { error: "Informe o valor da refeição." };
  const supabase = createClient();
  const user = await usuario(supabase);
  if (!user) return { error: "Não autenticado" };
  const { error } = await supabase
    .from("alimentacao_config")
    .upsert({ id: 1, valor_refeicao: v, updated_by: user.id, updated_at: new Date().toISOString() });
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205")
      return { error: "Rode a migration 155 no Supabase para guardar o valor da refeição" };
    return { error: erroDaAlimentacao(error) };
  }
  revalidatePath("/alimentacao");
  return { ok: true };
}

/** Põe alguém na lista de quem come, ou corrige o nome e o recado. */
export async function salvarPessoa(
  id: string | null,
  p: {
    nome: string;
    observacao: string | null;
    /** A ficha do colaborador (157). undefined = não mexe; null = desliga. */
    diarista_id?: string | null;
  }
): Promise<Resultado> {
  const nome = p.nome.trim().replace(/\s+/g, " ").toUpperCase();
  if (!nome) return { error: "Escreva o nome." };

  const supabase = createClient();
  const user = await usuario(supabase);
  if (!user) return { error: "Não autenticado" };

  const linha: Record<string, unknown> = { nome, observacao: p.observacao?.trim() || null };
  if (p.diarista_id !== undefined) linha.diarista_id = p.diarista_id || null;
  const { data, error } = id
    ? await supabase.from("alimentacao_pessoas").update(linha).eq("id", id).select("id").single()
    : await supabase
        .from("alimentacao_pessoas")
        .insert({ ...linha, created_by: user.id })
        .select("id")
        .single();
  if (error) {
    if (error.code === "23505")
      return { error: "Este colaborador já está ligado a outra pessoa da lista." };
    if (error.code === "PGRST204" || /diarista_id/i.test(error.message))
      return { error: "Rode a migration 157 no Supabase para ligar a pessoa à ficha do colaborador" };
    return { error: erroDaAlimentacao(error) };
  }

  revalidatePath("/alimentacao");
  return { ok: true, id: (data as { id: string }).id };
}

/** Arquiva (sai da lista do dia) ou traz de volta. O que comeu continua contando. */
export async function arquivarPessoa(id: string, ativo: boolean): Promise<Simples> {
  const supabase = createClient();
  const { error } = await supabase
    .from("alimentacao_pessoas")
    .update({ ativo })
    .eq("id", id)
    .select("id")
    .single();
  if (error) return { error: erroDaAlimentacao(error) };
  revalidatePath("/alimentacao");
  return { ok: true };
}

/**
 * Apaga quem foi cadastrado por engano. Quem já comeu algum dia não apaga —
 * sumiria da conta dos meses passados; esse se arquiva.
 */
export async function apagarPessoa(id: string): Promise<Simples> {
  const supabase = createClient();
  const { count, error: e1 } = await supabase
    .from("alimentacao_refeicoes")
    .select("id", { count: "exact", head: true })
    .eq("pessoa_id", id);
  if (e1) return { error: erroDaAlimentacao(e1) };
  if ((count ?? 0) > 0)
    return {
      error: `Já tem ${count} ${count === 1 ? "refeição marcada" : "refeições marcadas"} — apagar tiraria da conta dos meses. Use "Arquivar".`,
    };

  const { error } = await supabase.from("alimentacao_pessoas").delete().eq("id", id);
  if (error) return { error: erroDaAlimentacao(error) };
  revalidatePath("/alimentacao");
  return { ok: true };
}

/** Onde a pessoa trabalhou no dia em que comeu (157). */
export interface OndeComeu {
  obra_id: string;
  sector_id: string | null;
}

/** Sem a 157 no banco, as colunas da obra não existem. */
function erroDaMarcacao(error: { code?: string; message: string }): string {
  if (
    error.code === "PGRST204" ||
    error.code === "42703" ||
    /(obra_id|sector_id).*(column|schema cache)|(column|schema cache).*(obra_id|sector_id)/i.test(
      error.message
    )
  )
    return "Rode a migration 157 no Supabase para mandar a comida para a obra";
  return erroDaAlimentacao(error);
}

/**
 * Tudo o que a marcação mexe fora da Alimentação: a despesa da obra (Obras) e
 * a diária azul na ficha do colaborador (Colaboradores). O banco faz as duas
 * coisas sozinho (157).
 */
function revalidarTudo() {
  revalidatePath("/alimentacao");
  revalidatePath("/diaristas");
  revalidatePath("/tecnico/diaristas");
  revalidatePath("/obras");
}

/**
 * Marca (comeu) ou desmarca uma pessoa num dia. Marcar diz também a obra e o
 * setor: a refeição vira despesa da obra e, se a pessoa tem ficha de
 * colaborador, a diária do dia entra azul, a confirmar (157).
 */
export async function marcarRefeicao(
  pessoaId: string,
  data: string,
  comeu: boolean,
  onde?: OndeComeu | null
): Promise<Simples> {
  if (!pessoaId || !DATA.test(data)) return { error: "Dia inválido." };
  if (comeu && !onde?.obra_id) return { error: "Escolha a obra em que ele trabalhou." };
  const supabase = createClient();
  const user = await usuario(supabase);
  if (!user) return { error: "Não autenticado" };

  const { error } = comeu
    ? // o mesmo dia não conta duas vezes: a unique do banco segura, e o
      // ignoreDuplicates faz a segunda marcação passar sem erro
      await supabase.from("alimentacao_refeicoes").upsert(
        {
          pessoa_id: pessoaId,
          data,
          valor: await valorDaRefeicao(supabase),
          obra_id: onde!.obra_id,
          sector_id: onde!.sector_id || null,
          created_by: user.id,
        },
        { onConflict: "pessoa_id,data", ignoreDuplicates: true }
      )
    : await supabase
        .from("alimentacao_refeicoes")
        .delete()
        .eq("pessoa_id", pessoaId)
        .eq("data", data);
  if (error) return { error: erroDaMarcacao(error) };

  revalidarTudo();
  return { ok: true };
}

/** "Marcar os outros": marca de uma vez quem ainda não estava marcado no dia, todos na mesma obra. */
export async function marcarVarios(
  pessoaIds: string[],
  data: string,
  onde: OndeComeu
): Promise<Simples> {
  if (!DATA.test(data)) return { error: "Dia inválido." };
  if (!onde?.obra_id) return { error: "Escolha a obra em que eles trabalharam." };
  const ids = [...new Set(pessoaIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true };
  const supabase = createClient();
  const user = await usuario(supabase);
  if (!user) return { error: "Não autenticado" };

  const valor = await valorDaRefeicao(supabase);
  const { error } = await supabase.from("alimentacao_refeicoes").upsert(
    ids.map((pessoa_id) => ({
      pessoa_id,
      data,
      valor,
      obra_id: onde.obra_id,
      sector_id: onde.sector_id || null,
      created_by: user.id,
    })),
    { onConflict: "pessoa_id,data", ignoreDuplicates: true }
  );
  if (error) return { error: erroDaMarcacao(error) };

  revalidarTudo();
  return { ok: true };
}

/**
 * Dias antigos: a comida que foi marcada antes da 157 ficou SEM obra. Aqui ela
 * ganha a obra e o setor sem desmarcar ninguém — o banco refaz a despesa da
 * obra e lança a diária azul de quem tem ficha (159). Só mexe na marcação que
 * está sem obra: a que já tem obra continua como está.
 */
export async function porObraNaComida(
  pessoaIds: string[],
  data: string,
  onde: OndeComeu
): Promise<Simples> {
  if (!DATA.test(data)) return { error: "Dia inválido." };
  if (!onde?.obra_id) return { error: "Escolha a obra em que eles trabalharam." };
  const ids = [...new Set(pessoaIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true };
  const supabase = createClient();
  const user = await usuario(supabase);
  if (!user) return { error: "Não autenticado" };

  const { error } = await supabase
    .from("alimentacao_refeicoes")
    .update({ obra_id: onde.obra_id, sector_id: onde.sector_id || null })
    .eq("data", data)
    .in("pessoa_id", ids)
    .is("obra_id", null);
  if (error) return { error: erroDaMarcacao(error) };

  revalidarTudo();
  return { ok: true };
}

/**
 * Fim do expediente: a diária azul que veio da alimentação vira dia todo
 * (verde) ou meia diária (amarelo, valendo metade). Quem faz a conta é o
 * banco (157), com o valor que foi congelado no dia.
 */
export async function confirmarDiaria(diaId: string, meia: boolean): Promise<Simples> {
  if (!diaId) return { error: "Diária não encontrada." };
  const supabase = createClient();
  const user = await usuario(supabase);
  if (!user) return { error: "Não autenticado" };

  const { error } = await supabase.rpc("confirmar_diaria_alimentacao", {
    p_dia: diaId,
    p_meia: meia,
  });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883")
      return { error: "Rode a migration 157 no Supabase para confirmar a diária" };
    if (error.code === "42501") return { error: "Seu usuário não pode confirmar diárias" };
    return { error: error.message };
  }

  revalidarTudo();
  return { ok: true };
}
