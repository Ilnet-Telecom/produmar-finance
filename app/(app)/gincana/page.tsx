import { GincanaClient } from "@/components/gincana/gincana-client";
import { aGincana, estadoDaGincana } from "./actions";

export const dynamic = "force-dynamic";

/**
 * GINCANA (migrations 164 e 165) — a gincana é o conjunto das provas, então o
 * módulo abre direto nela: as provas (com pontos ou o leilão), o placar e os
 * participantes com a carteira de cada um.
 */
export default async function GincanaPage() {
  const g = await aGincana();
  const estado = "error" in g ? g : await estadoDaGincana(g.id);
  if ("error" in estado) {
    return (
      <div className="mx-auto max-w-3xl">
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-400">
          {estado.error}
        </p>
      </div>
    );
  }
  return <GincanaClient inicial={estado} />;
}
