import type { Metadata, Viewport } from "next";
import { CarteiraClient } from "@/components/gincana/carteira-client";
import { estadoDaCarteira } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Carteira do leilão",
  description: "Dinheiro de brincadeira, sem valor: o saldo e os pagamentos do leilão",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Carteira" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#1d4ed8",
};

/**
 * CARTEIRA DA GINCANA — o celular do participante, sem login (migration 164).
 * O link pessoal é a chave: a página confere no banco e mostra só esta carteira.
 */
export default async function CarteiraPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const estado = await estadoDaCarteira(params.token);
  return <CarteiraClient token={params.token} inicial={estado} />;
}
