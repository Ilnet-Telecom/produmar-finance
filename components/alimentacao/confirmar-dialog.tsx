"use client";

import { useEffect, useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { longDay } from "@/components/diaristas/diarista-shared";

interface Props {
  open: boolean;
  onClose: () => void;
  /** O dia da tela, AAAA-MM-DD. */
  dia: string;
  /** Quantos comeram no dia — o total de quentinhas. */
  total: number;
  /** Tocou em WhatsApp: o relatório do dia foi mandado. */
  onEnviado?: () => void;
}

/** "*Quentinhas — Segunda-feira, 30 de novembro de 2026*\nTotal: *10 quentinhas*" */
function mensagem(dia: string, total: number): string {
  const ano = dia.slice(0, 4);
  return [
    `*Quentinhas — ${longDay(dia)} de ${ano}*`,
    `Total: *${total} ${total === 1 ? "quentinha" : "quentinhas"}*`,
  ].join("\n");
}

/**
 * Depois de marcar quem comeu: confirma o dia e monta o recado com o total de
 * quentinhas, pronto para mandar no WhatsApp. O texto pode ser mexido antes
 * de mandar. Nada é gravado aqui — as marcações já foram para o banco a cada
 * toque.
 */
export function ConfirmarQuentinhasDialog({ open, onClose, dia, total, onEnviado }: Props) {
  const [texto, setTexto] = useState("");
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTexto(mensagem(dia, total));
    setCopiado(false);
  }, [open, dia, total]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
    } catch {
      // sem permissão de copiar: o texto continua na caixa para copiar na mão
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="dark:text-slate-100 pr-6">Confirmar as quentinhas</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-xl bg-orange-50 dark:bg-orange-950/30 px-3 py-3 text-center">
            <p className="text-4xl font-semibold tabular-nums text-orange-600 dark:text-orange-400">
              {total}
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {total === 1 ? "quentinha" : "quentinhas"} · {longDay(dia)}
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="msg_quentinhas" className="text-sm font-medium text-slate-700 dark:text-slate-200">
              Mensagem
            </label>
            <textarea
              id="msg_quentinhas"
              value={texto}
              onChange={(e) => {
                setTexto(e.target.value);
                setCopiado(false);
              }}
              rows={4}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={copiar}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
            >
              {copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copiado ? "Copiado" : "Copiar"}
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(texto)}`}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                onEnviado?.();
                setTimeout(onClose, 300);
              }}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <MessageCircle className="h-4 w-4" />
              WhatsApp
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
