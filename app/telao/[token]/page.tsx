import type { Metadata, Viewport } from "next";
import { TelaoClient } from "@/components/gincana/telao-client";
import { estadoDoTelao } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Telão do leilão",
  description: "O leilão no telão: o item, os lances, o arremate e o pagamento",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#172554",
};

/**
 * TELÃO DO LEILÃO — sem login, só mostra (migration 170). O link do leilão é a
 * chave: a página confere no banco e mostra só aquele leilão.
 */
export default async function TelaoPage({ params }: { params: { token: string } }) {
  const estado = await estadoDoTelao(params.token);
  return <TelaoClient token={params.token} inicial={estado} />;
}
