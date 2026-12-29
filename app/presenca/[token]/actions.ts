"use server";

import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { diaDaPresenca, horaDaPresenca, janelaDaPresenca } from "@/lib/gincana";

/**
 * A PRESENÇA PELO QR CODE (migration 179) — sem login.
 *
 * O membro aponta a câmera para o QR no local da prova e esta página abre: ele
 * toca no nome (a equipe vem do cadastro), e a hora da chegada é gravada pelo relógio do
 * banco. A chave do link é conferida a cada chamada. Cada membro registra uma
 * vez, e cada celular (um cookie) registra uma pessoa só.
 */

const TOKEN = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const COOKIE = "gincana_aparelho";

export interface ChegadaRegistrada {
  nome: string;
  equipe: string;
  chegou_em: string;
}

export interface EstadoDaPresenca {
  prova: string;
  inicio: string;
  observacao: string | null;
  equipes: { id: string; nome: string; membros: { id: string; nome: string; chegou: boolean }[] }[];
  /** O que este celular já registrou. */
  minha: ChegadaRegistrada | null;
}

type Admin = ReturnType<typeof createAdminClient>;

async function provaDoLink(admin: Admin, token: string) {
  if (!TOKEN.test(token ?? "")) return null;
  const { data } = await admin
    .from("gincana_provas")
    .select("id, gincana_id, nome, observacao, presenca_inicio")
    .eq("presenca_token", token)
    .maybeSingle();
  if (!data?.presenca_inicio) return null;
  return data as { id: string; gincana_id: string; nome: string; observacao: string | null; presenca_inicio: string };
}

async function aparelhoDoCookie(): Promise<string | null> {
  const v = (await cookies()).get(COOKIE)?.value ?? "";
  return TOKEN.test(v) ? v : null;
}

export async function estadoDaPresenca(token: string): Promise<EstadoDaPresenca | { error: string }> {
  let admin: Admin;
  try {
    admin = createAdminClient({ semCache: true });
  } catch {
    return { error: "O sistema está sem conexão com o banco. Avise o organizador." };
  }
  const prova = await provaDoLink(admin, token);
  if (!prova) return { error: "Este QR code não vale mais. Avise o organizador." };

  const [eqRes, memRes, preRes] = await Promise.all([
    admin.from("gincana_participantes").select("id, nome").eq("gincana_id", prova.gincana_id).is("prova_id", null).order("ordem"),
    admin.from("gincana_membros").select("id, equipe_id, nome").eq("gincana_id", prova.gincana_id).order("nome"),
    admin.from("gincana_presencas").select("membro_id, aparelho, chegou_em").eq("prova_id", prova.id),
  ]);
  if (eqRes.error || memRes.error || preRes.error)
    return { error: "Não foi possível abrir a lista agora. Tente de novo." };

  const membros = memRes.data ?? [];
  const presencas = preRes.data ?? [];
  const chegaram = new Set(presencas.map((p) => p.membro_id as string));
  const aparelho = await aparelhoDoCookie();
  const minhaRow = aparelho ? presencas.find((p) => p.aparelho === aparelho) : undefined;
  const eu = minhaRow ? membros.find((m) => m.id === minhaRow.membro_id) : undefined;

  return {
    prova: prova.nome,
    inicio: prova.presenca_inicio,
    observacao: prova.observacao,
    equipes: (eqRes.data ?? []).map((e) => ({
      id: e.id as string,
      nome: e.nome as string,
      membros: membros
        .filter((m) => m.equipe_id === e.id)
        .map((m) => ({ id: m.id as string, nome: m.nome as string, chegou: chegaram.has(m.id as string) })),
    })),
    minha:
      minhaRow && eu
        ? {
            nome: eu.nome as string,
            equipe: ((eqRes.data ?? []).find((e) => e.id === eu.equipe_id)?.nome as string) ?? "",
            chegou_em: minhaRow.chegou_em as string,
          }
        : null,
  };
}

export async function registrarChegada(
  token: string,
  membroId: string
): Promise<{ ok: true; chegada: ChegadaRegistrada } | { error: string }> {
  let admin: Admin;
  try {
    admin = createAdminClient({ semCache: true });
  } catch {
    return { error: "O sistema está sem conexão com o banco. Avise o organizador." };
  }
  const prova = await provaDoLink(admin, token);
  if (!prova) return { error: "Este QR code não vale mais. Avise o organizador." };
  if (!UUID.test(membroId ?? "")) return { error: "Escolha o seu nome na lista." };

  const { abre, fecha } = janelaDaPresenca(prova.presenca_inicio);
  const agora = Date.now();
  if (agora < abre)
    return { error: `O registro abre no dia ${diaDaPresenca(abre)} às ${horaDaPresenca(abre)}.` };
  if (agora > fecha) return { error: "O registro desta prova já encerrou." };

  const { data: membro } = await admin
    .from("gincana_membros")
    .select("id, nome, equipe_id")
    .eq("id", membroId)
    .eq("gincana_id", prova.gincana_id)
    .maybeSingle();
  if (!membro) return { error: "Seu nome não está mais na lista. Avise o organizador." };

  let aparelho = await aparelhoDoCookie();
  if (!aparelho) {
    aparelho = randomBytes(16).toString("hex");
    (await cookies()).set(COOKIE, aparelho, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/presenca",
      maxAge: 60 * 60 * 24 * 60,
    });
  }

  // a hora é a do banco (default now()); as chaves únicas seguram o registro repetido
  const { data: nova, error } = await admin
    .from("gincana_presencas")
    .insert({
      gincana_id: prova.gincana_id,
      prova_id: prova.id,
      equipe_id: membro.equipe_id,
      membro_id: membro.id,
      aparelho,
    })
    .select("chegou_em")
    .single();
  if (error?.code === "23505")
    return {
      error: /aparelho/.test(`${error.message} ${error.details ?? ""}`)
        ? "Este celular já registrou uma pessoa. Quem está sem celular deve falar com o organizador."
        : `A chegada de ${membro.nome} já foi registrada. Se não foi você, avise o organizador.`,
    };
  if (error || !nova) return { error: "Não foi possível registrar agora. Tente de novo." };

  const { data: equipe } = await admin.from("gincana_participantes").select("nome").eq("id", membro.equipe_id).maybeSingle();
  return {
    ok: true,
    chegada: {
      nome: membro.nome as string,
      equipe: (equipe?.nome as string) ?? "",
      chegou_em: nova.chegou_em as string,
    },
  };
}
