"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, Copy, Dices, Loader2, Pencil, RotateCcw, Tv, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  PerguntaDoPasso,
  RevisaoDosPassos,
  usePassoAPasso,
  type PassoDef,
} from "@/components/ui/passo-a-passo";
import { FOOTER_CANCEL, FOOTER_SUBMIT, STICKY_FOOTER } from "@/components/alugueis/alugueis-shared";
import { actionError } from "@/lib/action-result";
import { cn } from "@/lib/utils";
import { letraDoBingo } from "@/lib/gincana";
import {
  desfazerUltimaBola,
  mudarTotalDoBingo,
  recomecarBingo,
  sortearBola,
  type EstadoDaProva,
} from "@/app/(app)/gincana/actions";
import { AvisoDeErro } from "./compartilhado";

// ─────────────────────────────────────────────────────────────────────────────
// O BINGO — a tela de quem sorteia (migration 174)
// ─────────────────────────────────────────────────────────────────────────────
// Um botão grande: "Sortear a primeira bola" e, depois, "Sortear a próxima
// bola". A bola sorteada aparece grande aqui e no telão (com som); as que já
// saíram ficam na ordem de chamada e marcadas no quadro de 1 até o total, para
// conferir a cartela de quem gritar BINGO.
// ─────────────────────────────────────────────────────────────────────────────

export function BingoSorteio({
  estado,
  atualizar,
}: {
  estado: EstadoDaProva;
  atualizar: () => Promise<void>;
}) {
  const { prova, bolas } = estado;
  const total = prova.bingo_total ?? 75;
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [mudarTotal, setMudarTotal] = useState(false);
  // a bola acabada de sortear aparece na hora, antes da próxima atualização
  const [recem, setRecem] = useState<number | null>(null);

  const ordem = useMemo(() => [...bolas].sort((a, b) => a.ordem - b.ordem), [bolas]);
  const saiu = useMemo(() => new Set(ordem.map((b) => b.numero)), [ordem]);
  const ultima = ordem.length > 0 ? ordem[ordem.length - 1].numero : null;
  const daVez = recem != null && !saiu.has(recem) ? recem : ultima;
  const acabou = ordem.length >= total;
  const linkDoTelao = prova.telao_token ? `/telao/${prova.telao_token}` : null;

  useEffect(() => {
    if (recem != null && saiu.has(recem)) setRecem(null);
  }, [recem, saiu]);

  function sortear() {
    setErro(null);
    startTransition(async () => {
      const r = await sortearBola(prova.id);
      if ("error" in r) {
        setErro(r.error);
        return;
      }
      setRecem(r.numero);
      await atualizar();
    });
  }

  function desfazer() {
    if (ultima == null) return;
    if (!confirm(`Tirar a bola ${ultima}? Ela volta para o globo e some do telão.`)) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await desfazerUltimaBola(prova.id));
      if (falha) setErro(falha);
      setRecem(null);
      await atualizar();
    });
  }

  function recomecar() {
    if (!confirm("Recomeçar o bingo? Todas as bolas voltam para o globo e o telão fica zerado.")) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await recomecarBingo(prova.id));
      if (falha) setErro(falha);
      setRecem(null);
      await atualizar();
    });
  }

  async function copiarLink() {
    if (!linkDoTelao) return;
    try {
      await navigator.clipboard.writeText(window.location.origin + linkDoTelao);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setErro(`Não deu para copiar. O link é: ${window.location.origin}${linkDoTelao}`);
    }
  }

  const letra = daVez != null ? letraDoBingo(daVez, total) : null;

  return (
    <div className="space-y-5">
      {/* O telão */}
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20">
        <h2 className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
          <Tv className="h-5 w-5" /> Telão
        </h2>
        <p className="mt-1 text-sm text-emerald-900/80 dark:text-emerald-200/80">
          Abra o telão no computador ligado ao projetor ou à TV e toque em &quot;Ligar o som&quot;. Cada bola sorteada aqui
          aparece lá grande, com um alerta sonoro.
        </p>
        {linkDoTelao && (
          <div className="mt-3 flex gap-2">
            <Button variant="outline" className="h-10 bg-white dark:bg-slate-900" onClick={() => window.open(linkDoTelao, "_blank")}>
              <Tv className="h-4 w-4" /> Abrir telão
            </Button>
            <Button variant="outline" className="h-10 bg-white dark:bg-slate-900" onClick={copiarLink}>
              {copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copiado ? "Copiado!" : "Copiar link"}
            </Button>
          </div>
        )}
      </section>

      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />

      {/* A bola da vez e o botão de sortear */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 text-center dark:border-slate-700 dark:bg-slate-900">
        <p className="text-sm font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
          {ordem.length} de {total} bolas sorteadas
          <button
            type="button"
            onClick={() => setMudarTotal(true)}
            className="ml-2 inline-flex items-center gap-1 text-blue-700 underline-offset-2 hover:underline dark:text-blue-400"
          >
            <Pencil className="h-3.5 w-3.5" /> Mudar
          </button>
        </p>

        {daVez != null ? (
          <div className="mt-4 flex flex-col items-center">
            <p className="text-xs font-bold tracking-[0.25em] text-emerald-700 dark:text-emerald-400">
              {ordem.length <= 1 && recem == null ? "PRIMEIRA BOLA" : "BOLA DA VEZ"}
            </p>
            <div
              key={daVez}
              className="mt-2 flex h-40 w-40 flex-col items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-xl ring-8 ring-emerald-100 dark:ring-emerald-900/40"
            >
              {letra && <span className="text-2xl font-black leading-none">{letra}</span>}
              <span className="text-7xl font-black tabular-nums leading-none">{daVez}</span>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-center text-slate-500 dark:text-slate-400">
            <Dices className="h-14 w-14 text-emerald-600" />
            <p className="mt-2 font-semibold">Nenhuma bola sorteada ainda.</p>
          </div>
        )}

        <Button
          type="button"
          onClick={sortear}
          disabled={isPending || acabou}
          className="mt-5 h-16 w-full rounded-2xl bg-emerald-600 text-xl font-bold text-white hover:bg-emerald-700"
        >
          {isPending ? (
            <>
              <Loader2 className="h-6 w-6 animate-spin" /> Sorteando...
            </>
          ) : acabou ? (
            "Todas as bolas já saíram"
          ) : (
            <>
              <Dices className="h-6 w-6" /> {ordem.length === 0 ? "Sortear a primeira bola" : "Sortear a próxima bola"}
            </>
          )}
        </Button>

        {ordem.length > 0 && (
          <div className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2">
            <button
              type="button"
              onClick={desfazer}
              disabled={isPending}
              className="inline-flex items-center gap-1.5 text-sm text-slate-600 underline-offset-2 hover:underline dark:text-slate-300"
            >
              <Undo2 className="h-4 w-4" /> Desfazer a última bola
            </button>
            <button
              type="button"
              onClick={recomecar}
              disabled={isPending}
              className="inline-flex items-center gap-1.5 text-sm text-red-600 underline-offset-2 hover:underline dark:text-red-400"
            >
              <RotateCcw className="h-4 w-4" /> Recomeçar o bingo
            </button>
          </div>
        )}
      </section>

      {/* As bolas na ordem de chamada */}
      {ordem.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">Bolas na ordem em que saíram</h2>
          <ol className="flex flex-wrap gap-2">
            {ordem.map((b, i) => {
              const ultimaDaLista = i === ordem.length - 1;
              return (
                <li
                  key={b.id}
                  className={cn(
                    "flex h-11 min-w-11 items-center justify-center rounded-full px-2 text-base font-bold tabular-nums",
                    ultimaDaLista
                      ? "bg-emerald-600 text-white"
                      : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                  )}
                  title={`${b.ordem}ª bola`}
                >
                  {letraDoBingo(b.numero, total)}
                  {b.numero}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* O quadro para conferir a cartela */}
      <section className="space-y-2">
        <h2 className="font-semibold text-slate-800 dark:text-slate-100">Quadro para conferir a cartela</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1.5">
          {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
            <span
              key={n}
              className={cn(
                "flex h-10 items-center justify-center rounded-lg text-sm font-bold tabular-nums",
                saiu.has(n)
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500"
              )}
            >
              {n}
            </span>
          ))}
        </div>
      </section>

      <TotalDialog
        aberto={mudarTotal}
        provaId={prova.id}
        atual={total}
        maiorSorteada={ordem.reduce((m, b) => Math.max(m, b.numero), 0)}
        onClose={() => setMudarTotal(false)}
        onFeito={atualizar}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MUDAR QUANTOS NÚMEROS O BINGO TEM
// ─────────────────────────────────────────────────────────────────────────────

type CampoTotal = "total";

function TotalDialog({
  aberto,
  provaId,
  atual,
  maiorSorteada,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  provaId: string;
  atual: number;
  /** A maior bola que já saiu: o total não pode ficar abaixo dela. */
  maiorSorteada: number;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<CampoTotal, string>>({ total: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados({ total: String(atual) });
    setErro(null);
    // abrir o diálogo é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const passosDef = useMemo<PassoDef<CampoTotal>[]>(
    () => [
      {
        campo: "total",
        secao: "Bingo",
        pergunta: "Quantos números tem o bingo?",
        tipo: "texto",
        teclado: "numerico",
        obrigatorio: true,
        placeholder: "ex: 75",
      },
    ],
    []
  );
  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;
  const n = Number(dados.total);
  const invalido = !Number.isFinite(n) || n < 2 || n > 999;
  const abaixo = n < maiorSorteada;

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await mudarTotalDoBingo(provaId, n));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  const aviso = (
    <p className={cn("text-sm font-semibold", abaixo ? "text-red-600 dark:text-red-400" : "text-slate-500 dark:text-slate-400")}>
      Hoje: {atual} números (de 1 a {atual}).
      {maiorSorteada > 0 && <> Não pode ficar abaixo de {maiorSorteada}: essa bola já saiu.</>}
    </p>
  );

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400">
              <Dices className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Conferir" : "Números do bingo"}
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) => setDados({ total: v.replace(/\D/g, "").slice(0, 3) })}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
            extra={aviso}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos passos={passos} dados={dados} onEditar={fluxo.editar} avisoEmBranco="Toque para corrigir." />
            {(invalido || abaixo) && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                {invalido ? "O bingo tem de ter de 2 a 999 números." : `Não pode ficar abaixo de ${maiorSorteada}.`}
              </p>
            )}
            <AvisoDeErro erro={erro} />
            <DialogFooter className={STICKY_FOOTER}>
              <Button
                type="button"
                variant="outline"
                onClick={fluxo.voltar}
                disabled={isPending}
                className={cn(FOOTER_CANCEL, "h-11 sm:h-10")}
              >
                Voltar
              </Button>
              <Button
                type="button"
                onClick={salvar}
                disabled={isPending || invalido || abaixo || n === atual}
                className={cn(FOOTER_SUBMIT, "h-11 bg-emerald-600 hover:bg-emerald-700 sm:h-10")}
              >
                {isPending ? "Salvando..." : "Salvar"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
