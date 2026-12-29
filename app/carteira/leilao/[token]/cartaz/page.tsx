import type { Metadata } from "next";
import { CartazDoLeilao } from "@/components/gincana/leilao-cartaz";
import { entradaDoLeilao } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "QR code do leilão",
  robots: { index: false, follow: false },
};

/** O QR único, grande, para o telão ou para imprimir. */
export default async function CartazPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const estado = await entradaDoLeilao(params.token);
  if ("error" in estado) return <main className="p-8 text-center text-lg text-slate-700">{estado.error}</main>;
  return <CartazDoLeilao token={params.token} leilao={estado.leilao} />;
}
