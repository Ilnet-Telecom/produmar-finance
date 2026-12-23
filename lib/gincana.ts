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
