"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Camera, Check, Copy, Dices, Grid3x3, Loader2, Pencil, Plus, RotateCcw, Trash2, Trophy, Tv, Undo2 } from "lucide-react";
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
import { cartelaConcorre, cartelasPerto, letraDoBingo } from "@/lib/gincana";
import {
  apagarCartela,
  desfazerUltimaBola,
  salvarCartela,
  salvarComprador,
  mudarTotalDoBingo,
  recomecarBingo,
  sortearBola,
  type EstadoDaProva,
} from "@/app/(app)/gincana/actions";
import type { GincanaBingoCartela } from "@/lib/types";
import { lerCartelaPelaFoto } from "@/app/(app)/gincana/cartela-foto-actions";
import { comprimirImagem } from "@/lib/comprimir-imagem";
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
  const { prova, bolas, cartelas } = estado;
  const total = prova.bingo_total ?? 75;
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [mudarTotal, setMudarTotal] = useState(false);
  // a bola acabada de sortear aparece na hora, antes da próxima atualização
  const [recem, setRecem] = useState<number | null>(null);
  // a cartela aberta no cadastro: "nova" ou a que está sendo corrigida
  const [cartelaAberta, setCartelaAberta] = useState<GincanaBingoCartela | "nova" | null>(null);
  // a cartela que está recebendo o nome de quem comprou
  const [vendendo, setVendendo] = useState<GincanaBingoCartela | null>(null);
  const [ultimaSalva, setUltimaSalva] = useState<string | null>(null);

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
  const perto = useMemo(() => cartelasPerto(cartelas, saiu, 5), [cartelas, saiu]);
  // só concorre a cartela com o nome do comprador (migration 180)
  const concorrendo = cartelas.filter(cartelaConcorre).length;
  const compradorDe = new Map(cartelas.map((c) => [c.id, c.comprador]));
  const compradores = useMemo(
    () => Array.from(new Set(cartelas.map((c) => c.comprador?.trim() ?? "").filter(Boolean))).sort((a, b) => a.localeCompare(b, "pt-BR")),
    [cartelas]
  );

  // as cartelas apagando: somem da lista na hora, sem esperar o banco; cada uma
  // tem o seu pedido, então dá para apagar várias seguidas
  const [apagando, setApagando] = useState<Set<string>>(() => new Set());
  const [erroCartela, setErroCartela] = useState<string | null>(null);

  async function tirarCartela(c: GincanaBingoCartela) {
    if (!confirm(`Apagar a cartela ${c.identificacao}?`)) return;
    setErroCartela(null);
    setApagando((s) => new Set(s).add(c.id));
    let falha: string | null;
    try {
      falha = actionError(await apagarCartela(c.id));
    } catch {
      falha = "Sem conexão: a cartela não foi apagada. Tente de novo.";
    }
    await atualizar();
    if (falha) {
      setErroCartela(`Cartela ${c.identificacao}: ${falha}`);
      // não apagou: ela volta para a lista
      setApagando((s) => {
        const n = new Set(s);
        n.delete(c.id);
        return n;
      });
    }
    // apagou: fica escondida de vez (uma atualização atrasada não a traz de volta)
  }
  const cartelasNaLista = cartelas.filter((c) => !apagando.has(c.id));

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

      {/* As cartelas perto de ganhar: 5 bolas ou menos faltando */}
      {cartelas.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
          <h2 className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
            <Trophy className="h-5 w-5" /> Perto de ganhar
            <span className="ml-auto text-sm font-semibold tabular-nums">
              {perto.length} de {concorrendo} {concorrendo === 1 ? "cartela" : "cartelas"}
            </span>
          </h2>
          <p className="mt-1 text-sm text-amber-900/80 dark:text-amber-200/80">
            Cartelas com 5 bolas ou menos faltando para completar, das mais perto para as mais longe. Só
            concorre a cartela com o nome do comprador.
          </p>
          {perto.length === 0 ? (
            <p className="mt-3 text-sm font-semibold text-amber-900/70 dark:text-amber-200/70">{concorrendo === 0 ? "Nenhuma cartela tem comprador ainda." : "Nenhuma cartela a 5 bolas de ganhar ainda."}</p>
          ) : (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                {[0, 1, 2, 3, 4, 5].map((n) => {
                  const q = perto.filter((c) => c.faltam.length === n).length;
                  if (q === 0) return null;
                  return (
                    <span
                      key={n}
                      className={cn(
                        "rounded-full px-3 py-1 text-sm font-bold tabular-nums",
                        n === 0 ? "bg-emerald-600 text-white" : "bg-white text-amber-900 dark:bg-slate-900 dark:text-amber-200"
                      )}
                    >
                      {n === 0 ? "BINGO" : n === 1 ? "Falta 1" : `Faltam ${n}`}: {q}
                    </span>
                  );
                })}
              </div>
              <ul className="mt-3 space-y-2">
                {perto.map((c) => (
                  <li
                    key={c.id}
                    className={cn(
                      "flex items-center gap-3 rounded-xl px-3 py-2",
                      c.faltam.length === 0 ? "bg-emerald-600 text-white" : "bg-white dark:bg-slate-900"
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">
                        Cartela {c.identificacao} · {compradorDe.get(c.id)}
                      </span>
                      <span className={cn("block text-sm", c.faltam.length === 0 ? "text-white/90" : "text-slate-500 dark:text-slate-400")}>
                        {c.faltam.length === 0 ? "Completou! Confira a cartela." : `Faltam: ${c.faltam.join(", ")}`}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "flex h-10 min-w-10 flex-shrink-0 items-center justify-center rounded-full px-2 text-lg font-black tabular-nums",
                        c.faltam.length === 0 ? "bg-white text-emerald-700" : "bg-amber-400 text-amber-950"
                      )}
                    >
                      {c.faltam.length === 0 ? "✓" : c.faltam.length}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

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

      {/* O cadastro das cartelas */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
            <Grid3x3 className="h-5 w-5 text-emerald-600" /> Cartelas ({cartelasNaLista.length})
          </h2>
          <Button
            type="button"
            onClick={() => {
              setUltimaSalva(null);
              setCartelaAberta("nova");
            }}
            className="h-10 bg-emerald-600 hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" /> Cadastrar cartela
          </Button>
        </div>
        {cartelasNaLista.some((c) => !cartelaConcorre(c)) && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            {cartelasNaLista.filter((c) => !cartelaConcorre(c)).length} sem comprador: não concorrem. Toque em
            &quot;Colocar comprador&quot; na cartela vendida.
          </p>
        )}
        <AvisoDeErro erro={erroCartela} onFechar={() => setErroCartela(null)} />
        {cartelasNaLista.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            Cadastre as cartelas (o número, quem comprou e os números de cada uma) para ver quem está perto de ganhar.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
            {[...cartelasNaLista]
              .sort((a, b) => a.identificacao.localeCompare(b.identificacao, "pt-BR", { numeric: true }))
              .map((c) => {
                const faltam = c.numeros.filter((n) => !saiu.has(n)).length;
                return (
                  <li key={c.id} className="flex items-center gap-2 px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">Cartela {c.identificacao}</span>
                      <span className="block text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                        {c.numeros.length} números
                        {cartelaConcorre(c) && <> · {faltam === 0 ? "completou" : `faltam ${faltam}`}</>}
                      </span>
                      {cartelaConcorre(c) ? (
                        <span className="block truncate text-sm font-semibold text-emerald-700 dark:text-emerald-400">{c.comprador}</span>
                      ) : (
                        <span className="block text-sm font-semibold text-amber-700 dark:text-amber-400">Não concorre</span>
                      )}
                    </span>
                    {!cartelaConcorre(c) && (
                      <Button type="button" variant="outline" onClick={() => setVendendo(c)} className="h-10 flex-shrink-0 px-3">
                        Colocar comprador
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setUltimaSalva(null);
                        setCartelaAberta(c);
                      }}
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      aria-label={`Corrigir a cartela ${c.identificacao}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void tirarCartela(c)}
                      className="rounded-lg p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                      aria-label={`Apagar a cartela ${c.identificacao}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
          </ul>
        )}
      </section>

      <CartelaDialog
        aberto={cartelaAberta !== null}
        provaId={prova.id}
        total={total}
        cartela={cartelaAberta === "nova" ? null : cartelaAberta}
        ultimaSalva={ultimaSalva}
        compradores={compradores}
        onClose={() => setCartelaAberta(null)}
        onSalvou={async (identificacao, eraNova) => {
          await atualizar();
          setCartelaAberta(null);
          if (eraNova) {
            // a próxima cartela já abre em seguida
            setUltimaSalva(identificacao);
            setTimeout(() => setCartelaAberta("nova"), 60);
          }
        }}
      />

      <CompradorDialog
        cartela={vendendo}
        compradores={compradores}
        onClose={() => setVendendo(null)}
        onSalvou={async () => {
          await atualizar();
          setVendendo(null);
        }}
      />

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

// ─────────────────────────────────────────────────────────────────────────────
// QUEM COMPROU (migration 180): uma pergunta só, o OK já salva
// ─────────────────────────────────────────────────────────────────────────────

function CompradorDialog({
  cartela,
  compradores,
  onClose,
  onSalvou,
}: {
  cartela: GincanaBingoCartela | null;
  compradores: string[];
  onClose: () => void;
  onSalvou: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [nome, setNome] = useState("");
  const id = cartela?.id;

  useEffect(() => {
    setNome("");
    setErro(null);
  }, [id]);

  function salvar() {
    if (!id || isPending) return;
    if (!nome.trim()) {
      setErro("Escreva o nome de quem comprou.");
      return;
    }
    setErro(null);
    startTransition(async () => {
      try {
        const falha = actionError(await salvarComprador(id, nome));
        if (falha) setErro(falha);
        else await onSalvou();
      } catch {
        setErro("Sem conexão: o nome não foi salvo. Tente de novo.");
      }
    });
  }

  return (
    <Dialog open={cartela !== null} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="dark:text-slate-100">Cartela {cartela?.identificacao}</DialogTitle>
        </DialogHeader>
        <PerguntaDoPasso
          passo={{
            campo: "comprador",
            secao: "Comprador",
            pergunta: "Quem comprou a cartela?",
            tipo: "texto",
            maiusculo: true,
            obrigatorio: true,
            placeholder: "ex: MARIA",
            sugestoes: compradores,
          }}
          idx={0}
          total={1}
          valor={nome}
          onMudar={(v) => setNome(v.toLocaleUpperCase("pt-BR"))}
          onAvancar={salvar}
          onVoltar={onClose}
          onRevisao={salvar}
          daRevisao
          extra={isPending ? <p className="text-sm text-slate-500 dark:text-slate-400">Salvando...</p> : undefined}
        />
        <AvisoDeErro erro={erro} />
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CADASTRO DE UMA CARTELA (migration 175): o número ou nome e os números dela
// ─────────────────────────────────────────────────────────────────────────────

type CampoCartela = "identificacao" | "comprador" | "numeros";

/** "3,17,25" ⇄ [3, 17, 25] */
function lerNumeros(v: string): number[] {
  return v
    .split(",")
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
}

/** Os números da cartela: toca para marcar ou desmarcar, como na própria cartela. */
function MarcarNumeros({
  valor,
  mudar,
  total,
}: {
  valor: string;
  mudar: (v: string) => void;
  total: number;
}) {
  const marcados = new Set(lerNumeros(valor));
  function alternar(n: number) {
    const novo = new Set(marcados);
    if (novo.has(n)) novo.delete(n);
    else novo.add(n);
    mudar([...novo].sort((a, b) => a - b).join(","));
  }
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
        {marcados.size} {marcados.size === 1 ? "número marcado" : "números marcados"}
        {marcados.size > 0 && (
          <button type="button" onClick={() => mudar("")} className="ml-3 text-red-600 underline-offset-2 hover:underline dark:text-red-400">
            Limpar
          </button>
        )}
      </p>
      <div className="grid grid-cols-8 gap-1 sm:grid-cols-10">
        {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => alternar(n)}
            className={cn(
              "flex h-10 items-center justify-center rounded-lg text-sm font-bold tabular-nums active:scale-95",
              marcados.has(n)
                ? "bg-emerald-600 text-white"
                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            )}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

function CartelaDialog({
  aberto,
  provaId,
  total,
  cartela,
  ultimaSalva,
  compradores,
  onClose,
  onSalvou,
}: {
  aberto: boolean;
  provaId: string;
  total: number;
  /** A cartela a corrigir; null é cartela nova. */
  cartela: GincanaBingoCartela | null;
  /** A cartela que acabou de ser salva, para o aviso no começo da próxima. */
  ultimaSalva: string | null;
  /** Quem já comprou outra cartela, para escolher com um toque. */
  compradores: string[];
  onClose: () => void;
  onSalvou: (identificacao: string, eraNova: boolean) => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<CampoCartela, string>>({ identificacao: "", comprador: "", numeros: "" });
  // a cartela pela foto: a IA lê os números e a tela mostra para conferir
  const campoFoto = useRef<HTMLInputElement>(null);
  const [lendo, setLendo] = useState(false);
  const [fotoUrl, setFotoUrl] = useState<string | null>(null);
  const [lida, setLida] = useState<{ quantos: number; duvidas: number[]; descartados: number[] } | null>(null);

  useEffect(() => {
    if (!aberto) return;
    setFotoUrl(null);
    setLida(null);
    setLendo(false);
    setDados(
      cartela
        ? {
            identificacao: cartela.identificacao,
            comprador: cartela.comprador ?? "",
            numeros: [...cartela.numeros].sort((a, b) => a - b).join(","),
          }
        : { identificacao: "", comprador: "", numeros: "" }
    );
    setErro(null);
    // abrir o diálogo é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const passosDef = useMemo<PassoDef<CampoCartela>[]>(
    () => [
      {
        campo: "identificacao",
        secao: "Cartela",
        pergunta: "Número da cartela",
        tipo: "texto",
        maiusculo: true,
        obrigatorio: true,
        placeholder: "ex: 12",
        dica: "O que está escrito na cartela. O nome de quem comprou vem na próxima pergunta.",
      },
      {
        campo: "comprador",
        secao: "Cartela",
        pergunta: "Quem comprou a cartela?",
        tipo: "texto",
        maiusculo: true,
        placeholder: "ex: MARIA",
        dica: "Sem o nome do comprador a cartela não concorre. Se ainda não vendeu, deixe em branco.",
        sugestoes: compradores,
      },
      {
        campo: "numeros",
        secao: "Cartela",
        pergunta: "Toque nos números da cartela",
        tipo: "especial",
        obrigatorio: true,
        especial: (valor, mudar) => <MarcarNumeros valor={valor} mudar={mudar} total={total} />,
        mostrar: (v) => {
          const ns = lerNumeros(v);
          return ns.length === 0 ? "" : `${ns.length} números: ${ns.join(", ")}`;
        },
      },
    ],
    [total, compradores]
  );
  const fluxo = usePassoAPasso(passosDef, dados, aberto, cartela !== null);
  const { passo, passos, idx } = fluxo;

  async function onFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const original = e.target.files?.[0];
    // permite tirar outra foto logo em seguida (mesmo arquivo não dispara change)
    e.target.value = "";
    if (!original) return;
    setErro(null);
    setLida(null);
    setLendo(true);
    try {
      const foto = await comprimirImagem(original);
      setFotoUrl(URL.createObjectURL(foto));
      const fd = new FormData();
      fd.append("prova_id", provaId);
      fd.append("foto", foto);
      const r = await lerCartelaPelaFoto(fd);
      if ("error" in r) setErro(r.error);
      else if ("recusada" in r) setErro(r.recusada);
      else {
        const c = r.cartela;
        setDados((d) => ({
          ...d,
          identificacao: d.identificacao.trim() || c.identificacao,
          numeros: c.numeros.join(","),
        }));
        setLida({ quantos: c.numeros.length, duvidas: c.duvidas, descartados: c.descartados });
        // falta só quem comprou; depois, conferir o que foi lido
        if (dados.comprador.trim()) fluxo.irParaRevisao();
        else fluxo.editar("comprador");
      }
    } catch {
      setErro("Não deu para enviar a foto — confira a internet e tente de novo");
    } finally {
      setLendo(false);
    }
  }

  // a cartela de 75 tem 24 números: avisa quando a leitura não bate
  const esperado = total === 75 ? 24 : null;
  const avisoLeitura = lida && (
    <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
      <p className="font-semibold">
        Li {lida.quantos} {lida.quantos === 1 ? "número" : "números"} na foto
        {esperado && lida.quantos !== esperado ? ` — a cartela comum tem ${esperado}` : ""}. Confira com a cartela na mão
        antes de salvar; toque nos números para corrigir.
      </p>
      {lida.duvidas.length > 0 && <p>Difíceis de ler, confira: {lida.duvidas.join(", ")}.</p>}
      {lida.descartados.length > 0 && <p>Deixei de fora (não existem neste bingo): {lida.descartados.join(", ")}.</p>}
    </div>
  );

  const botaoFoto = (
    <div className="space-y-2">
      <input ref={campoFoto} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFoto} />
      <Button
        type="button"
        onClick={() => campoFoto.current?.click()}
        disabled={lendo}
        className="h-12 w-full bg-blue-700 text-base hover:bg-blue-800"
      >
        {lendo ? (
          <>
            <Loader2 className="h-5 w-5 animate-spin" /> Lendo os números...
          </>
        ) : (
          <>
            <Camera className="h-5 w-5" /> {fotoUrl ? "Tirar outra foto" : "Tirar foto da cartela"}
          </>
        )}
      </Button>
      {!fotoUrl && !lendo && (
        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          Uma cartela por foto, de perto e com luz. O sistema lê os números e você confere antes de salvar.
        </p>
      )}
    </div>
  );

  function salvar() {
    setErro(null);
    const identificacao = dados.identificacao.trim();
    startTransition(async () => {
      const falha = actionError(
        await salvarCartela({ provaId, id: cartela?.id, identificacao, comprador: dados.comprador, numeros: lerNumeros(dados.numeros) })
      );
      if (falha) {
        setErro(falha);
        return;
      }
      await onSalvou(identificacao.toLocaleUpperCase("pt-BR"), cartela === null);
    });
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400">
              <Grid3x3 className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Conferir a cartela" : cartela ? "Corrigir a cartela" : "Cartela nova"}
          </DialogTitle>
        </DialogHeader>
        {ultimaSalva && !cartela && idx === 0 && !fluxo.naRevisao && (
          <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Check className="h-4 w-4 flex-shrink-0" /> Cartela {ultimaSalva} salva. Agora a próxima — ou feche para parar.
          </p>
        )}
        {passo && idx === 0 && botaoFoto}
        {passo && erro && <AvisoDeErro erro={erro} />}
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) =>
              setDados((d) => ({ ...d, [passo.campo]: passo.campo !== "numeros" ? v.toLocaleUpperCase("pt-BR") : v }))
            }
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
          />
        ) : (
          <div className="space-y-4">
            {fotoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={fotoUrl} alt="Foto da cartela" className="max-h-56 w-full rounded-lg object-contain bg-slate-100 dark:bg-slate-800" />
            )}
            {avisoLeitura}
            {!dados.comprador.trim() && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                Sem o nome do comprador esta cartela não concorre.
              </p>
            )}
            <RevisaoDosPassos passos={passos} dados={dados} onEditar={fluxo.editar} avisoEmBranco="Toque para corrigir." />
            <AvisoDeErro erro={erro} />
            {!cartela && botaoFoto}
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
                disabled={isPending || !dados.identificacao.trim() || lerNumeros(dados.numeros).length === 0}
                className={cn(FOOTER_SUBMIT, "h-11 bg-emerald-600 hover:bg-emerald-700 sm:h-10")}
              >
                {isPending ? "Salvando..." : "Salvar cartela"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
