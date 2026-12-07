"use client";

import { useEffect, useState, useTransition } from "react";
import { CalendarCheck } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { actionError } from "@/lib/action-result";
import { longDay } from "@/components/diaristas/diarista-shared";
import { confirmarDiaria } from "@/app/(app)/alimentacao/actions";

interface Props {
  open: boolean;
  onClose: () => void;
  /** A diária azul que veio da alimentação (157). */
  diaId: string | null;
  nome: string;
  /** AAAA-MM-DD */
  data: string;
  /** Deu certo: a tela pinta o dia na hora, antes de o servidor responder. */
  onConfirmado?: (meia: boolean) => void;
}

/**
 * Fim do expediente: a diária que entrou junto com a comida (azul) vira dia
 * todo (verde) ou meia diária (amarelo, vale metade). Dois botões do tamanho
 * do dedo, como no lançamento da diária.
 */
export function ConfirmarDiariaDialog({ open, onClose, diaId, nome, data, onConfirmado }: Props) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (open) setErro(null);
  }, [open]);

  function confirmar(meia: boolean) {
    if (!diaId) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await confirmarDiaria(diaId, meia));
      if (falha) {
        setErro(falha);
        return;
      }
      onConfirmado?.(meia);
      onClose();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100 pr-6">
            <span className="w-7 h-7 rounded-lg flex items-center justify-center bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300">
              <CalendarCheck className="w-4 h-4" />
            </span>
            {nome} trabalhou o dia todo?
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {data ? longDay(data) : ""} — a diária entrou pela alimentação e está esperando a
            confirmação.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => confirmar(false)}
              className="min-h-[56px] rounded-xl bg-emerald-500 text-sm font-semibold text-white active:scale-[0.97] transition disabled:opacity-50"
            >
              Dia todo
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => confirmar(true)}
              className="min-h-[56px] rounded-xl bg-amber-400 text-sm font-semibold text-amber-950 active:scale-[0.97] transition disabled:opacity-50"
            >
              Meia diária
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Dia todo fica verde na ficha; meia diária fica amarelo e vale metade.
          </p>
          {erro && (
            <p className="text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg border border-red-100 dark:bg-red-950/30 dark:border-red-900/40 dark:text-red-400">
              {erro}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
