import Link from "next/link";
import { LandPlot, Ruler } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A troca entre as duas medidas do encarregado de obra: o LOTE (os cantos do
 * terreno, com a área) e a CERCA (a metragem). O que ele salva fica só na tela
 * dele — e no escritório, na aba com o nome dele.
 */
export function TecnicoMedicoesTopo({ ativa }: { ativa: "lote" | "cerca" }) {
  const itens = [
    { chave: "lote", href: "/tecnico/medicoes", label: "Lote / terreno", icon: LandPlot },
    { chave: "cerca", href: "/tecnico/medicoes/cerca", label: "Medir cerca", icon: Ruler },
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-2">
      {itens.map((i) => {
        const Icon = i.icon;
        return (
          <Link
            key={i.chave}
            href={i.href}
            className={cn(
              "flex min-h-[48px] items-center justify-center gap-2 rounded-xl border-2 text-sm font-semibold",
              ativa === i.chave
                ? "border-produmar-500 bg-produmar-50 text-produmar-700 dark:border-produmar-600 dark:bg-slate-800 dark:text-produmar-300"
                : "border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400"
            )}
          >
            <Icon className="h-4 w-4" />
            {i.label}
          </Link>
        );
      })}
    </div>
  );
}
