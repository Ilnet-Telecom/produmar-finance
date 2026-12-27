"use server";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * UM QR SÓ PARA TODOS NO LEILÃO (migration 181) — sem login.
 *
 * O link leva a chave do leilão (a mesma do telão). A pessoa toca no nome dela
 * e recebe a chave da própria carteira. O nome fica preso ao celular que o
 * escolheu: a chave só sai para esse celular.
 */

const TOKEN = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const SEM_BANCO = "O sistema está sem conexão com o banco. Avise o leiloeiro.";
const SEM_LEILAO = "Este QR code não vale mais. Avise o leiloeiro.";

type Admin = ReturnType<typeof createAdminClient>;

export interface EntradaDoLeilao {
  leilao: string;
  participantes: { id: string; nome: string; ocupado: boolean }[];
}

async function leilaoDoLink(token: string): Promise<{ admin: Admin; id: string; nome: string } | { error: string }> {
  if (!TOKEN.test(token ?? "")) return { error: SEM_LEILAO };
  let admin: Admin;
  try {
    admin = createAdminClient({ semCache: true });
  } catch {
    return { error: SEM_BANCO };
  }
  const { data, error } = await admin
    .from("gincana_provas")
    .select("id, nome")
    .eq("telao_token", token)
    .eq("tipo", "leilao")
    .maybeSingle();
  if (error) return { error: "Não foi possível abrir agora. Tente de novo." };
  if (!data) return { error: SEM_LEILAO };
  return { admin, id: data.id as string, nome: data.nome as string };
}

/** Os nomes para a pessoa escolher. Nunca devolve a chave da carteira. */
export async function entradaDoLeilao(token: string): Promise<EntradaDoLeilao | { error: string }> {
  const l = await leilaoDoLink(token);
  if ("error" in l) return l;
  const { data, error } = await l.admin.from("gincana_participantes").select("id, nome, aparelho").eq("prova_id", l.id);
  if (error) return { error: "Não foi possível abrir a lista agora. Tente de novo." };
  return {
    leilao: l.nome,
    participantes: (data ?? [])
      .map((p) => ({ id: p.id as string, nome: p.nome as string, ocupado: !!p.aparelho }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
  };
}

/** A carteira que este celular já escolheu, se houver. */
export async function carteiraDesteCelular(token: string, aparelho: string): Promise<{ carteira: string | null }> {
  if (!TOKEN.test(aparelho ?? "")) return { carteira: null };
  const l = await leilaoDoLink(token);
  if ("error" in l) return { carteira: null };
  const { data } = await l.admin
    .from("gincana_participantes")
    .select("token")
    .eq("prova_id", l.id)
    .eq("aparelho", aparelho)
    .maybeSingle();
  return { carteira: (data?.token as string) ?? null };
}

export async function escolherMeuNome(
  token: string,
  participanteId: string,
  aparelho: string
): Promise<{ carteira: string } | { error: string }> {
  if (!UUID.test(participanteId ?? "") || !TOKEN.test(aparelho ?? "")) return { error: "Escolha o seu nome na lista." };
  const l = await leilaoDoLink(token);
  if ("error" in l) return l;

  // só pega o nome livre: se dois tocarem juntos, um leva e o outro é avisado
  const { data, error } = await l.admin
    .from("gincana_participantes")
    .update({ aparelho })
    .eq("id", participanteId)
    .eq("prova_id", l.id)
    .is("aparelho", null)
    .select("token")
    .maybeSingle();
  if (data) return { carteira: data.token as string };
  if (error && error.code !== "23505") return { error: "Não foi possível abrir agora. Tente de novo." };

  // este celular já tem um nome (ou a resposta anterior se perdeu): volta para ele
  const { carteira } = await carteiraDesteCelular(token, aparelho);
  if (carteira) return { carteira };
  return { error: "Esse nome já foi aberto em outro celular. Se é você, peça ao leiloeiro para liberar." };
}
