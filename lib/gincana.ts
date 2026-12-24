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

/**
 * AS CARTELAS PERTO DE GANHAR (migration 175): ganha quem completa a cartela.
 * Devolve as cartelas com `limite` números ou menos faltando, das mais perto
 * (BINGO primeiro) para as mais longe; empate fica na ordem do nome.
 */
export function cartelasPerto(
  cartelas: { id: string; identificacao: string; numeros: number[] }[],
  sorteadas: Iterable<number>,
  limite = 5
): CartelaPerto[] {
  const saiu = new Set(sorteadas);
  return cartelas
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
