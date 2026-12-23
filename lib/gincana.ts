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
