import type { Metadata, Viewport } from "next";
import { TelaoClient } from "@/components/gincana/telao-client";
import { BingoTelao } from "@/components/gincana/bingo-telao";
import { estadoDoBingo, estadoDoTelao, tipoDoTelao } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Telão da gincana",
  description: "O leilão ou o bingo da gincana no telão",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#172554",
};

/**
 * TELÃO DO LEILÃO — sem login, só mostra (migration 170). O link do leilão é a
 * chave: a página confere no banco e mostra só aquele leilão.
 */
export default async function TelaoPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  // o mesmo link serve ao bingo (migration 174)
  if ((await tipoDoTelao(params.token)) === "bingo") {
    return <BingoTelao token={params.token} inicial={await estadoDoBingo(params.token)} />;
  }
  const estado = await estadoDoTelao(params.token);
  return <TelaoClient token={params.token} inicial={estado} />;
}
