import type { Metadata, Viewport } from "next";
import { EntradaDoLeilaoClient } from "@/components/gincana/leilao-entrada";
import { entradaDoLeilao } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Entrar no leilão",
  description: "Dinheiro de brincadeira: escolha o seu nome e abra a sua carteira",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#1d4ed8" };

/** O QR único do leilão abre aqui, no celular do participante, sem login (migration 181). */
export default async function EntradaPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  return <EntradaDoLeilaoClient token={params.token} inicial={await entradaDoLeilao(params.token)} />;
}
