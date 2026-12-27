"use client";

import { useState, useTransition } from "react";
import { Flag, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { actionError } from "@/lib/action-result";
import { desfazerChamada, marcarChamada, type EstadoDaProva } from "@/app/(app)/gincana/actions";
import { AvisoDeErro, formatarPontos } from "./compartilhado";

/**
 * A PROVA DE PRESENÇA (migration 182): a cada chamada, um toque na equipe que
 * se reuniu no local dá 1 ponto, que já entra no placar da gincana.
 */
export function ChamadasDaProva({ estado, atualizar }: { estado: EstadoDaProva; atualizar: () => Promise<void> }) {
  const { prova, participantes, pontos, chamadas } = estado;
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function fazer(acao: () => Promise<unknown>, feito: string) {
    setErro(null);
    setAviso(null);
    startTransition(async () => {
      try {
        const falha = actionError(await acao());
        if (falha) setErro(falha);
        else setAviso(feito);
      } catch {
        setErro("Sem internet agora. Confira a lista antes de marcar de novo.");
      }
      await atualizar();
    });
  }

  const nomeDe = (id: string) => participantes.find((p) => p.id === id)?.nome ?? "Equipe";

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <Flag className="h-5 w-5 text-blue-600" /> Quem se reuniu no local?
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Chamou as equipes? Toque na que chegou e se reuniu: ela ganha 1 ponto, que já vai para o placar.
        </p>
      </div>
      {participantes.length === 0 ? (
        <p className="text-sm text-amber-700 dark:text-amber-400">Cadastre as equipes na tela da Gincana.</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-3">
          {participantes.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={isPending}
              onClick={() => fazer(() => marcarChamada(prova.id, p.id), `${p.nome} ganhou 1 ponto.`)}
              className="flex min-h-[72px] items-center justify-between gap-3 rounded-xl bg-blue-700 px-4 py-3 text-left text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <span className="min-w-0">
                <span className="block truncate text-lg font-bold">{p.nome}</span>
                <span className="block text-sm tabular-nums text-blue-100">
                  {formatarPontos(Number(pontos.find((x) => x.participante_id === p.id)?.pontos ?? 0))} pts
                </span>
              </span>
              <span className="flex-shrink-0 text-2xl font-extrabold">+1</span>
            </button>
          ))}
        </div>
      )}
      <p role="status" className="min-h-[1.25rem] text-sm font-semibold text-emerald-700 dark:text-emerald-400">
        {isPending ? "Marcando..." : aviso}
      </p>
      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />
      {chamadas.length > 0 && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
          {chamadas.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 truncate text-slate-800 dark:text-slate-100">
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {new Date(c.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                </span>{" "}
                <b>{nomeDe(c.equipe_id)}</b> +1
              </span>
              <Button
                variant="outline"
                className="h-10 flex-shrink-0"
                disabled={isPending}
                aria-label={`Desfazer o ponto de ${nomeDe(c.equipe_id)}`}
                onClick={() => fazer(() => desfazerChamada(c.id), `Ponto de ${nomeDe(c.equipe_id)} desfeito.`)}
              >
                <Undo2 className="h-4 w-4" /> Desfazer
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
