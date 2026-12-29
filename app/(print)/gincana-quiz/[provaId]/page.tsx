import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QuizTelao } from "@/components/gincana/quiz-telao";
import { estadoDaGincana, estadoDaProva } from "@/app/(app)/gincana/actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Quiz ILNET" };

/** O quiz em tela cheia, sem menu, para o telão. Exige login: ele grava os pontos no placar. */
export default async function QuizPage(props: { params: Promise<{ provaId: string }> }) {
  const params = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(params.provaId)) notFound();
  const prova = await estadoDaProva(params.provaId);
  if ("error" in prova) return <main className="p-8 text-center text-lg">{prova.error}</main>;
  if (prova.prova.tipo !== "pontos") notFound();
  const gincana = await estadoDaGincana(prova.gincana.id);
  if ("error" in gincana) return <main className="p-8 text-center text-lg">{gincana.error}</main>;
  return (
    <QuizTelao
      provaId={prova.prova.id}
      gincanaId={prova.gincana.id}
      equipes={prova.participantes.map((p) => ({ id: p.id, nome: p.nome }))}
      pontosDaGincana={gincana.pontos}
    />
  );
}
