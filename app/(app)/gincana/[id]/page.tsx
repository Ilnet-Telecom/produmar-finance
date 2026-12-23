import { notFound } from "next/navigation";
import { LeilaoClient } from "@/components/gincana/leilao-client";
import { estadoDaGincana } from "../actions";

export const dynamic = "force-dynamic";

/**
 * O CAIXA DO LEILOEIRO (migration 164): cobra o item arrematado, acompanha
 * quem já pagou pelo celular e mostra o link da carteira de cada participante.
 */
export default async function LeilaoPage({ params }: { params: { id: string } }) {
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) notFound();
  const estado = await estadoDaGincana(params.id);
  if ("error" in estado) {
    return (
      <div className="mx-auto max-w-3xl">
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-400">
          {estado.error}
        </p>
      </div>
    );
  }
  return <LeilaoClient inicial={estado} />;
}
