"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Printer } from "lucide-react";

/** O QR único do leilão: cabe numa folha A4 e também serve no telão. */
export function CartazDoLeilao({ token, leilao }: { token: string; leilao: string }) {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(`${window.location.origin}/carteira/leilao/${token}`, { margin: 2, width: 1000, errorCorrectionLevel: "M" })
      .then(setQr)
      .catch(() => setQr(null));
  }, [token]);

  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-white px-6 py-6 text-center text-slate-900 print:min-h-0 print:py-0">
      <h1 className="text-4xl font-bold">{leilao}</h1>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr && <img src={qr} alt="QR code para abrir a carteira do leilão" className="w-full max-w-[min(520px,60vh)] print:max-w-[520px]" />}
      <div className="max-w-2xl space-y-1">
        <p className="text-3xl font-bold">Aponte a câmera do celular</p>
        <p className="text-xl">Toque no seu nome e abra a sua carteira.</p>
      </div>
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
