import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlacarTelao } from "@/components/gincana/placar-telao";
import { estadoDaGincana } from "@/app/(app)/gincana/actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Placar da Gincana" };

/** O placar geral em tela cheia, sem menu, para o telão. Exige login. */
export default async function PlacarPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) notFound();
  const estado = await estadoDaGincana(params.id);
  if ("error" in estado) return <main className="p-8 text-center text-lg">{estado.error}</main>;
  return <PlacarTelao inicial={estado} />;
}
