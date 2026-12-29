import { notFound, redirect } from "next/navigation";
import { ProvaClient } from "@/components/gincana/prova-client";
import { BotaoVoltar } from "@/components/gincana/botao-voltar";
import { estadoDaProva } from "../../../actions";

export const dynamic = "force-dynamic";

/**
 * UMA PROVA DA GINCANA (migration 165): os pontos de cada participante e, no
 * leilão, o caixa do leiloeiro.
 */
export default async function ProvaPage(props: { params: Promise<{ id: string; provaId: string }> }) {
  const params = await props.params;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(params.id) || !uuid.test(params.provaId)) notFound();
  const estado = await estadoDaProva(params.provaId);
  if ("error" in estado) {
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        <BotaoVoltar para="/gincana" rotulo="Voltar para a Gincana" />
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-400">
          {estado.error}
        </p>
      </div>
    );
  }
  // o endereço com a gincana errada vai para o certo
  if (estado.gincana.id !== params.id) redirect(`/gincana/${estado.gincana.id}/prova/${estado.prova.id}`);
  return <ProvaClient inicial={estado} />;
}
