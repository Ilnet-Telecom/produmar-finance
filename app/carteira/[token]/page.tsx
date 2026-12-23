import type { Metadata, Viewport } from "next";
import { CarteiraClient } from "@/components/gincana/carteira-client";
import { estadoDaCarteira } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Carteira da gincana",
  description: "Dinheiro de brincadeira, sem valor: o saldo e os pagamentos do leilão da gincana",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Carteira" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#a21caf",
};

/**
 * CARTEIRA DA GINCANA — o celular do participante, sem login (migration 164).
 * O link pessoal é a chave: a página confere no banco e mostra só esta carteira.
 */
export default async function CarteiraPage({ params }: { params: { token: string } }) {
  const estado = await estadoDaCarteira(params.token);
  return <CarteiraClient token={params.token} inicial={estado} />;
}
