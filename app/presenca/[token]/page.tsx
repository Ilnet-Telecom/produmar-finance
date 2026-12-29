import type { Metadata, Viewport } from "next";
import { PresencaClient } from "@/components/gincana/presenca-client";
import { estadoDaPresenca } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Registrar chegada",
  description: "Presença na prova da gincana",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#1d4ed8" };

/** O QR da prova abre aqui, no celular do membro, sem login (migration 179). */
export default async function PresencaPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  return <PresencaClient token={params.token} inicial={await estadoDaPresenca(params.token)} />;
}
