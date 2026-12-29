import type { Metadata } from "next";
import { CartazDaPresenca } from "@/components/gincana/presenca-cartaz";
import { estadoDaPresenca } from "../actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "QR code de presença",
  robots: { index: false, follow: false },
};

/** O cartaz com o QR grande, para imprimir ou deixar numa tela no local. */
export default async function CartazPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const estado = await estadoDaPresenca(params.token);
  if ("error" in estado) return <main className="p-8 text-center text-lg text-slate-700">{estado.error}</main>;
  return <CartazDaPresenca token={params.token} prova={estado.prova} inicio={estado.inicio} />;
}
