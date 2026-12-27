/**
 * A MOEDA DO LEILÃO DA GINCANA: o ILNET (migration 170).
 *
 * É dinheiro de brincadeira, sem valor: o leilão inteiro (caixa, carteira no
 * celular e telão) escreve os valores com o símbolo IL$ em vez de R$.
 */

/** O símbolo, como o R$ do real. */
export const MOEDA = "IL$";

/** 2617 → "2.617,00" */
export function numeroIlnet(valor: number): string {
  return Number(valor || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 2617 → "IL$ 2.617,00" */
export function formatIlnet(valor: number): string {
  return `${MOEDA} ${numeroIlnet(valor)}`;
}

/**
 * A LETRA DO BINGO (migration 174): no bingo de 75 números cada coluna tem uma
 * letra — B (1–15), I (16–30), N (31–45), G (46–60), O (61–75). Nos outros
 * tamanhos não tem letra.
 */
export function letraDoBingo(numero: number, total: number | null | undefined): string | null {
  if (total !== 75 || numero < 1 || numero > 75) return null;
  return "BINGO"[Math.floor((numero - 1) / 15)];
}

/** Uma cartela perto de ganhar: quantos e quais números ainda faltam. */
export interface CartelaPerto {
  id: string;
  identificacao: string;
  /** Os números da cartela que ainda não saíram (vazio = BINGO). */
  faltam: number[];
  total: number;
}

/** Só concorre a cartela que tem o nome do comprador (migration 180). */
export function cartelaConcorre(c: { comprador: string | null }): boolean {
  return !!c.comprador?.trim();
}

/**
 * AS CARTELAS PERTO DE GANHAR (migration 175): ganha quem completa a cartela.
 * Devolve as cartelas com `limite` números ou menos faltando, das mais perto
 * (BINGO primeiro) para as mais longe; empate fica na ordem do nome.
 * A cartela sem comprador fica de fora.
 */
export function cartelasPerto(
  cartelas: { id: string; identificacao: string; comprador: string | null; numeros: number[] }[],
  sorteadas: Iterable<number>,
  limite = 5
): CartelaPerto[] {
  const saiu = new Set(sorteadas);
  return cartelas
    .filter(cartelaConcorre)
    .map((c) => ({
      id: c.id,
      identificacao: c.identificacao,
      faltam: c.numeros.filter((n) => !saiu.has(n)).sort((a, b) => a - b),
      total: c.numeros.length,
    }))
    .filter((c) => c.faltam.length <= limite)
    .sort(
      (a, b) =>
        a.faltam.length - b.faltam.length ||
        a.identificacao.localeCompare(b.identificacao, "pt-BR", { numeric: true })
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// A PRESENÇA PELO QR — a prova de pontualidade (migration 179)
// ─────────────────────────────────────────────────────────────────────────────

/** Quantos pontos vale cada uma das três disputas. */
export const PONTOS_DA_PONTUALIDADE = 3;
/** A segunda disputa conta quem chegou até tantos minutos antes do início. */
export const MINUTOS_ANTES = 10;
/** O QR aceita registro de tantas horas antes do início até tantas depois. */
const ABRE_HORAS_ANTES = 3;
const FECHA_HORAS_DEPOIS = 12;

const FUSO = "America/Fortaleza";

/** "08:47" ou, com segundos, "08:47:12" — sempre no horário do Maranhão. */
export function horaDaPresenca(quando: string | number, segundos = false): string {
  return new Date(quando).toLocaleTimeString("pt-BR", {
    timeZone: FUSO,
    hour: "2-digit",
    minute: "2-digit",
    ...(segundos ? { second: "2-digit" } : {}),
  });
}

/** "25/12/2026" no horário do Maranhão. */
export function diaDaPresenca(quando: string | number): string {
  return new Date(quando).toLocaleDateString("pt-BR", { timeZone: FUSO });
}

/** A hora-limite da segunda disputa (10 minutos antes do início). */
export function limiteDaAntecedencia(inicio: string): number {
  return new Date(inicio).getTime() - MINUTOS_ANTES * 60_000;
}

export function janelaDaPresenca(inicio: string): { abre: number; fecha: number } {
  const t = new Date(inicio).getTime();
  return { abre: t - ABRE_HORAS_ANTES * 3_600_000, fecha: t + FECHA_HORAS_DEPOIS * 3_600_000 };
}

export interface ResultadoDaPontualidade {
  /** O primeiro membro a chegar até o início. */
  primeiro: { membro_id: string; equipe_id: string; chegou_em: string } | null;
  /** Por equipe: quantos até 10 min antes, quantos até o início e os pontos. */
  equipes: Record<string, { antes: number; inicio: number; pontos: number }>;
  /** As equipes que ganham cada contagem (mais de uma = empate). */
  venceAntes: string[];
  venceInicio: string[];
}

/**
 * OS 9 PONTOS DA PONTUALIDADE: 3 para a equipe do membro que chegou primeiro,
 * 3 para a que tinha mais membros 10 minutos antes e 3 para a que tinha mais
 * membros no início. No empate, cada equipe empatada leva os 3. Quem chegou
 * depois do início fica registrado, mas não conta.
 */
export function calcularPontualidade(
  presencas: { membro_id: string; equipe_id: string; chegou_em: string }[],
  inicio: string,
  equipeIds: string[]
): ResultadoDaPontualidade {
  const t = new Date(inicio).getTime();
  const limite = limiteDaAntecedencia(inicio);
  const equipes: ResultadoDaPontualidade["equipes"] = {};
  for (const id of equipeIds) equipes[id] = { antes: 0, inicio: 0, pontos: 0 };

  let primeiro: ResultadoDaPontualidade["primeiro"] = null;
  for (const p of presencas) {
    const e = equipes[p.equipe_id];
    const quando = new Date(p.chegou_em).getTime();
    if (!e || quando > t) continue;
    e.inicio++;
    if (quando <= limite) e.antes++;
    if (!primeiro || quando < new Date(primeiro.chegou_em).getTime()) primeiro = p;
  }

  const vencedoras = (campo: "antes" | "inicio") => {
    const maior = Math.max(0, ...equipeIds.map((id) => equipes[id][campo]));
    return maior === 0 ? [] : equipeIds.filter((id) => equipes[id][campo] === maior);
  };
  const venceAntes = vencedoras("antes");
  const venceInicio = vencedoras("inicio");
  if (primeiro) equipes[primeiro.equipe_id].pontos += PONTOS_DA_PONTUALIDADE;
  for (const id of [...venceAntes, ...venceInicio]) equipes[id].pontos += PONTOS_DA_PONTUALIDADE;
  return { primeiro, equipes, venceAntes, venceInicio };
}

/** A prova de presença por chamada (migration 182) é a prova com pontos que tem "presença" no nome. */
export function ehProvaDePresenca(p: { tipo: string; nome: string }): boolean {
  return p.tipo === "pontos" && /presen[çc]a/i.test(p.nome);
}
