/**
 * A MOEDA DO LEILÃO DA GINCANA: o ILNET (migration 170).
 *
 * É dinheiro de brincadeira, sem valor: o leilão inteiro (caixa, carteira no
 * celular e telão) escreve os valores em ILNET em vez de R$.
 */

export const MOEDA = "ILNET";

/** 2617 → "2.617,00" */
export function numeroIlnet(valor: number): string {
  return Number(valor || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 2617 → "ILNET 2.617,00" */
export function formatIlnet(valor: number): string {
  return `${MOEDA} ${numeroIlnet(valor)}`;
}
