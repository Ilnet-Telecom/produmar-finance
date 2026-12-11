"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

/** A aba de quem não é encarregado de obra: o que o escritório mediu. */
export const ABA_ESCRITORIO = "Escritório";

/**
 * As medições separadas por QUEM MEDIU — a do escritório numa aba e a de cada
 * encarregado de obra (o Magayver, por exemplo) na dele. `donos` diz, para cada
 * medição, o nome da aba; sem ele (ou com uma aba só) a lista vem inteira.
 */
export function useAbasDeQuemMediu<T extends { id: string }>(
  itens: T[],
  donos?: Record<string, string>
) {
  const abas = useMemo(() => {
    if (!donos) return [] as { label: string; total: number }[];
    const conta = new Map<string, number>();
    for (const m of itens) {
      const l = donos[m.id] ?? ABA_ESCRITORIO;
      conta.set(l, (conta.get(l) ?? 0) + 1);
    }
    // o escritório primeiro, mesmo vazio; os encarregados depois, em ordem
    const outros = [...conta.keys()].filter((l) => l !== ABA_ESCRITORIO).sort();
    if (outros.length === 0) return [];
    return [ABA_ESCRITORIO, ...outros].map((label) => ({ label, total: conta.get(label) ?? 0 }));
  }, [itens, donos]);

  const [escolhida, setEscolhida] = useState(ABA_ESCRITORIO);
  const aba = abas.some((a) => a.label === escolhida) ? escolhida : ABA_ESCRITORIO;
  const daAba =
    abas.length === 0 ? itens : itens.filter((m) => (donos?.[m.id] ?? ABA_ESCRITORIO) === aba);

  return { abas, aba, setAba: setEscolhida, daAba };
}

export function AbasDeQuemMediu({
  abas,
  aba,
  onChange,
}: {
  abas: { label: string; total: number }[];
  aba: string;
  onChange: (label: string) => void;
}) {
  if (abas.length === 0) return null;
  return (
    <div className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
      {abas.map((a) => (
        <button
          key={a.label}
          type="button"
          onClick={() => onChange(a.label)}
          className={cn(
            "flex-1 min-h-[40px] rounded-lg px-2 text-sm font-semibold transition-colors",
            a.label === aba
              ? "bg-white text-produmar-700 shadow-sm dark:bg-slate-700 dark:text-produmar-300"
              : "text-slate-500 dark:text-slate-400"
          )}
        >
          {a.label} ({a.total})
        </button>
      ))}
    </div>
  );
}
