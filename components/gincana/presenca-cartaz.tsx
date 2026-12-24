"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Printer } from "lucide-react";
import { MINUTOS_ANTES, PONTOS_DA_PONTUALIDADE, diaDaPresenca, horaDaPresenca, limiteDaAntecedencia } from "@/lib/gincana";

/** O cartaz da presença: cabe numa folha A4 e também serve numa tela. */
export function CartazDaPresenca({ token, prova, inicio }: { token: string; prova: string; inicio: string }) {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(`${window.location.origin}/presenca/${token}`, { margin: 2, width: 1000, errorCorrectionLevel: "M" })
      .then(setQr)
      .catch(() => setQr(null));
  }, [token]);

  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 bg-white px-6 py-8 text-center text-slate-900 print:min-h-0 print:py-0">
      <div>
        <h1 className="text-4xl font-bold">{prova}</h1>
        <p className="mt-1 text-xl">
          {diaDaPresenca(inicio)} · início às {horaDaPresenca(inicio)}
        </p>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr && <img src={qr} alt="QR code para registrar a chegada" className="w-full max-w-[440px]" />}
      <div className="max-w-xl space-y-1">
        <p className="text-2xl font-bold">Chegou? Aponte a câmera do celular</p>
        <p className="text-lg">Toque na sua equipe, no seu nome e em “Registrar”.</p>
      </div>
      <ul className="max-w-xl space-y-1 text-left text-lg">
        <li><b>{PONTOS_DA_PONTUALIDADE} pontos</b> para a equipe do membro mais pontual</li>
        <li><b>{PONTOS_DA_PONTUALIDADE} pontos</b> para a equipe com mais membros às {horaDaPresenca(limiteDaAntecedencia(inicio))} ({MINUTOS_ANTES} minutos antes)</li>
        <li><b>{PONTOS_DA_PONTUALIDADE} pontos</b> para a equipe com mais membros às {horaDaPresenca(inicio)}</li>
      </ul>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex h-12 items-center gap-2 rounded-xl bg-blue-700 px-6 text-base font-semibold text-white print:hidden"
      >
        <Printer className="h-5 w-5" /> Imprimir
      </button>
    </main>
  );
}
