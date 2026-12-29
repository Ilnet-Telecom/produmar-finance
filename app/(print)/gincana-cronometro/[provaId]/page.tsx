import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CronometroTelao } from "@/components/gincana/cronometro-telao";
import { estadoDaProva } from "@/app/(app)/gincana/actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Cronômetro da prova" };

/** O cronômetro em tela cheia, sem menu, para o telão. Exige login: ele grava os pontos no placar. */
export default async function CronometroPage(props: { params: Promise<{ provaId: string }> }) {
  const params = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(params.provaId)) notFound();
  const estado = await estadoDaProva(params.provaId);
  if ("error" in estado) return <main className="p-8 text-center text-lg">{estado.error}</main>;
  if (estado.prova.tipo !== "pontos") notFound();
  return <CronometroTelao inicial={estado} />;
}
