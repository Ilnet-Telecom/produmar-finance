"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, ClipboardList, Pencil, RotateCcw, Trash2, Timer, Trophy, Tv } from "lucide-react";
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
import { ehProvaDePresenca, formatIlnet } from "@/lib/gincana";
import {
  apagarProva,
  mudarObservacao,
  zerarLeilao,
  estadoDaProva,
  salvarPontos,
  type EstadoDaProva,
} from "@/app/(app)/gincana/actions";
import type { GincanaParticipante, GincanaPonto } from "@/lib/types";
import { AvisoDeErro, AvisoSemRede, TIPOS_DE_PROVA, formatarPontos, useAtualizacao } from "./compartilhado";
import { LeilaoCaixa } from "./leilao-client";
import { BingoSorteio } from "./bingo-client";
import { BotaoVoltar } from "./botao-voltar";
import { PremiosDaProva } from "./equipes-client";
import { PresencaDaProva } from "./presenca-prova";
import { ChamadasDaProva } from "./chamadas-prova";

// ─────────────────────────────────────────────────────────────────────────────
// UMA PROVA DA GINCANA (migration 165)
// ─────────────────────────────────────────────────────────────────────────────
// Prova com pontos: "Lançar pontos" pergunta, um por vez, quanto cada
// participante fez. Leilão: o caixa do leiloeiro em cima e, se o leilão também
// der pontos, os pontos embaixo. Os pontos entram no placar da gincana.
// ─────────────────────────────────────────────────────────────────────────────

export function ProvaClient({ inicial }: { inicial: EstadoDaProva }) {
  const provaId = inicial.prova.id;
  const { estado, semRede, atualizar } = useAtualizacao(inicial, () => estadoDaProva(provaId));
  const [lancar, setLancar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const { prova, participantes, pontos, membros, premios } = estado;
  const leilao = prova.tipo === "leilao";
  const bingo = prova.tipo === "bingo";
  const quiz = prova.tipo === "pontos" && /\bquiz\b/i.test(prova.nome);
  const chamada = ehProvaDePresenca(prova);
  const { rotulo, Icone } = TIPOS_DE_PROVA[prova.tipo];

  const [zerado, setZerado] = useState<string | null>(null);

  /** O leilão de novo do zero: some quem participou e o que foi leiloado. */
  function zerar() {
    const nItens = estado.itens.length;
    const nPart = participantes.length;
    if (
      !confirm(
        `Zerar o leilão "${prova.nome}" e começar do zero?\n\nSomem os ${nItens} ${nItens === 1 ? "item" : "itens"} e os ${nPart} ${nPart === 1 ? "participante" : "participantes"}, com os lances, o caixa e o dinheiro adicionado. Os links das carteiras deixam de valer.\n\nFica o leilão, com o valor de cada carteira e o link do telão. Não tem volta.`
      )
    )
      return;
    setErro(null);
    setZerado(null);
    startTransition(async () => {
      const falha = actionError(await zerarLeilao(prova.id));
      if (falha) {
        setErro(falha);
        return;
      }
      await atualizar();
      setZerado("Leilão zerado. Cadastre os itens e os participantes de verdade.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  function apagar() {
    const oQueSome = leilao
      ? "os participantes, os itens e o caixa deste leilão"
      : bingo
      ? "as bolas sorteadas e os pontos dela"
      : "os pontos dela";
    if (!confirm(`Apagar a prova "${prova.nome}"? Somem ${oQueSome}. Não tem volta.`)) return;
    startTransition(async () => {
      const falha = actionError(await apagarProva(prova.id));
      if (falha) {
        setErro(falha);
        return;
      }
      // navegação inteira: no Next 14.2 o refresh pedido pela action desfazia o router.push
      window.location.assign("/gincana");
    });
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-10 animate-fade-in">
      <div className="min-w-0">
        <BotaoVoltar para="/gincana" rotulo="Voltar para a Gincana" className="mb-2" />
        <h1 className="flex items-center gap-2 text-xl font-medium text-produmar-800 dark:text-slate-100">
          <Icone className={cn("h-5 w-5 flex-shrink-0", leilao ? "text-blue-600" : bingo ? "text-emerald-600" : "text-amber-500")} />
          <span className="truncate">{prova.nome}</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {rotulo}
          {leilao && prova.valor_inicial != null && <> · {formatIlnet(prova.valor_inicial)} para cada participante</>}
          {bingo && prova.bingo_total != null && <> · números de 1 a {prova.bingo_total}</>}
        </p>
      </div>

      <AvisoSemRede semRede={semRede} />
      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />
      {zerado && (
        <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
          <Check className="mt-0.5 h-4 w-4 flex-shrink-0" /> {zerado}
        </p>
      )}

      {/* as instruções da prova (migration 178) */}
      <ObservacaoDaProva provaId={prova.id} observacao={prova.observacao ?? null} atualizar={atualizar} />

      {leilao && <LeilaoCaixa estado={estado} atualizar={atualizar} />}
      {bingo && <BingoSorteio estado={estado} atualizar={atualizar} />}

      {/* a prova chamada "quiz" abre as perguntas no telão, que já grava os pontos */}
      {quiz && (
        <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
            <Tv className="h-5 w-5 text-blue-600" /> Quiz no telão
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Aperte a letra que cada equipe respondeu. Cada acerto vale 3 pontos e vai sozinho para o placar da gincana.
          </p>
          <Button className="h-11" onClick={() => window.open(`/gincana-quiz/${prova.id}`, "_blank")}>
            <Tv className="h-4 w-4" /> Abrir o quiz
          </Button>
        </section>
      )}

      {/* 1 minuto no telão; no fim, um toque na equipe que ganhou */}
      {prova.tipo === "pontos" && !quiz && (
        <Button className="h-12 w-full text-base" onClick={() => window.open(`/gincana-cronometro/${prova.id}`, "_blank")}>
          <Timer className="h-5 w-5" /> Cronômetro de 1 minuto no telão
        </Button>
      )}

      {chamada && <ChamadasDaProva estado={estado} atualizar={atualizar} />}

      {/* a chegada dos membros pelo QR code (migration 179) */}
      {prova.tipo === "pontos" && !quiz && !chamada && <PresencaDaProva estado={estado} atualizar={atualizar} />}

      {/* o leilão é à parte da gincana: não entra no placar */}
      {!leilao && (
        <PontosDaProva
          participantes={participantes}
          pontos={pontos}
          leilao={leilao}
          onLancar={() => setLancar(true)}
        />
      )}

      {/* o prêmio em IL$ da prova: dividido entre os membros da equipe (migration 176) */}
      {!leilao && (
        <PremiosDaProva
          provaId={prova.id}
          equipes={participantes}
          membros={membros}
          premios={premios}
          atualizar={atualizar}
        />
      )}

      <div className="space-y-3 pt-4">
        {leilao && (
          <button
            type="button"
            onClick={zerar}
            disabled={isPending}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-red-200 bg-white text-base font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400"
          >
            <RotateCcw className="h-5 w-5" /> {isPending ? "Zerando..." : "Zerar o leilão (apagar itens e participantes)"}
          </button>
        )}
        <button
          type="button"
          onClick={apagar}
          disabled={isPending}
          className="inline-flex items-center gap-1.5 text-sm text-red-600 underline-offset-2 hover:underline dark:text-red-400"
        >
          <Trash2 className="h-4 w-4" /> Apagar esta prova
        </button>
      </div>

      <PontosDialog
        aberto={lancar}
        provaId={prova.id}
        participantes={participantes}
        pontos={pontos}
        onClose={() => setLancar(false)}
        onFeito={atualizar}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// A OBSERVAÇÃO DA PROVA — as instruções: como se joga, as regras, o material
// ─────────────────────────────────────────────────────────────────────────────

function ObservacaoDaProva({
  provaId,
  observacao,
  atualizar,
}: {
  provaId: string;
  observacao: string | null;
  atualizar: () => Promise<void>;
}) {
  const [aberto, setAberto] = useState(false);
  const tem = !!observacao?.trim();
  return (
    <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <ClipboardList className="h-5 w-5 text-blue-600" /> Instruções da prova
        </h2>
        <Button variant="outline" className="h-10" onClick={() => setAberto(true)}>
          <Pencil className="h-4 w-4" /> {tem ? "Corrigir" : "Escrever"}
        </Button>
      </div>
      {tem ? (
        <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-slate-700 dark:text-slate-200">{observacao}</p>
      ) : (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Sem observação. Toque em “Escrever” para pôr as instruções: como se joga, as regras, o material, quem ganha.
        </p>
      )}
      <ObservacaoDialog
        aberto={aberto}
        provaId={provaId}
        observacao={observacao ?? ""}
        onClose={() => setAberto(false)}
        onFeito={atualizar}
      />
    </section>
  );
}

type CampoObs = "obs";
const PASSOS_OBS: PassoDef<CampoObs>[] = [
  {
    campo: "obs",
    secao: "Observação",
    pergunta: "Observação: as instruções da prova",
    tipo: "longo",
    placeholder: "ex: Cada equipe manda 2 pessoas. Ganha quem chegar primeiro. Material: sacos de ráfia.",
    dica: "Em branco: a prova fica sem observação.",
  },
];

function ObservacaoDialog({
  aberto,
  provaId,
  observacao,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  provaId: string;
  observacao: string;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<CampoObs, string>>({ obs: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados({ obs: observacao });
    setErro(null);
    // só ao abrir: a tela se atualizando por trás não pode apagar o que se digita
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const fluxo = usePassoAPasso(PASSOS_OBS, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await mudarObservacao(provaId, dados.obs));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
              <ClipboardList className="h-4 w-4" />
            </span>
            Instruções da prova
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados.obs}
            onMudar={(v) => setDados({ obs: v.slice(0, 4000) })}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos
              passos={passos}
              dados={dados}
              onEditar={fluxo.editar}
              avisoEmBranco="Em branco: a prova fica sem observação. Toque para escrever."
            />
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
                disabled={isPending}
                className={cn(FOOTER_SUBMIT, "h-11 sm:h-10")}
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
// OS PONTOS DA PROVA — a lista, do maior para o menor
// ─────────────────────────────────────────────────────────────────────────────

function PontosDaProva({
  participantes,
  pontos,
  leilao,
  onLancar,
}: {
  participantes: GincanaParticipante[];
  pontos: GincanaPonto[];
  leilao: boolean;
  onLancar: () => void;
}) {
  const deCada = useMemo(() => new Map(pontos.map((p) => [p.participante_id, Number(p.pontos)])), [pontos]);
  const lancados = pontos.length > 0;
  const linhas = useMemo(
    () =>
      [...participantes].sort(
        (a, b) => (deCada.get(b.id) ?? -Infinity) - (deCada.get(a.id) ?? -Infinity) || a.ordem - b.ordem
      ),
    [participantes, deCada]
  );

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <Trophy className="h-5 w-5 text-amber-500" /> Pontos {leilao ? "do leilão" : "da prova"}
        </h2>
        <Button
          variant={lancados || leilao ? "outline" : "default"}
          className={cn("h-11", !lancados && !leilao && "bg-amber-500 text-white hover:bg-amber-600")}
          onClick={onLancar}
          disabled={participantes.length === 0}
        >
          <Pencil className="h-4 w-4" /> {lancados ? "Corrigir pontos" : "Lançar pontos"}
        </Button>
      </div>
      {!lancados ? (
        <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-4 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          {leilao
            ? "Se o leilão também der pontos, lance aqui — eles entram no placar da gincana."
            : "Quando a prova acabar, toque em “Lançar pontos”: o sistema pergunta quanto cada equipe fez, uma por vez."}
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
          {linhas.map((p) => {
            const n = deCada.get(p.id);
            return (
              <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="min-w-0 truncate font-semibold text-slate-800 dark:text-slate-100">{p.nome}</span>
                <span
                  className={cn(
                    "flex-shrink-0 font-bold tabular-nums",
                    n == null ? "text-sm font-normal text-slate-400" : "text-slate-900 dark:text-slate-50"
                  )}
                >
                  {n == null ? "sem pontos" : `${formatarPontos(n)} pts`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LANÇAR PONTOS — uma pergunta por participante, depois a revisão
// ─────────────────────────────────────────────────────────────────────────────

function PontosDialog({
  aberto,
  provaId,
  participantes,
  pontos,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  provaId: string;
  participantes: GincanaParticipante[];
  pontos: GincanaPonto[];
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<string, string>>({});

  // abre com os pontos que já estavam lançados
  useEffect(() => {
    if (!aberto) return;
    const atuais = new Map(pontos.map((p) => [p.participante_id, Number(p.pontos)]));
    const d: Record<string, string> = {};
    for (const p of participantes) {
      const n = atuais.get(p.id);
      d[p.id] = n == null ? "" : String(n).replace(".", ",");
    }
    setDados(d);
    setErro(null);
    // só ao abrir: o placar se atualizando por trás não pode apagar o que se digita
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const passosDef = useMemo<PassoDef<string>[]>(
    () =>
      participantes.map((p) => ({
        campo: p.id,
        secao: "Pontos",
        pergunta: `Quantos pontos ${p.nome} fez?`,
        tipo: "texto" as const,
        teclado: "numerico" as const,
        placeholder: "ex: 10",
        dica: "Em branco: sem pontos nesta prova.",
        mostrar: (v: string) => (v.trim() ? `${v} pts` : ""),
      })),
    [participantes]
  );

  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  /** "10" · "7,5" · "-2" → número; em branco → null; texto que não é número → NaN */
  function lerPontos(v: string): number | null {
    const t = v.trim();
    if (!t) return null;
    return Number(t.replace(/\s/g, "").replace(",", "."));
  }
  const invalidos = participantes.filter((p) => {
    const n = lerPontos(dados[p.id] ?? "");
    return n !== null && !Number.isFinite(n);
  });

  function salvar() {
    setErro(null);
    if (invalidos.length > 0) {
      setErro(`Os pontos de ${invalidos.map((p) => p.nome).join(", ")} não são um número.`);
      return;
    }
    const enviar: Record<string, number | null> = {};
    for (const p of participantes) enviar[p.id] = lerPontos(dados[p.id] ?? "");
    startTransition(async () => {
      const falha = actionError(await salvarPontos({ provaId, pontos: enviar }));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400">
              <Trophy className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Conferir os pontos" : "Lançar pontos"}
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo] ?? ""}
            onMudar={(v) => setDados((d) => ({ ...d, [passo.campo]: v.replace(/[^\d,.\-]/g, "").slice(0, 10) }))}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos
              passos={passos}
              dados={dados}
              onEditar={fluxo.editar}
              avisoEmBranco="Quem ficou em branco fica sem pontos nesta prova. Toque para corrigir."
            />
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
                disabled={isPending}
                className={cn(FOOTER_SUBMIT, "h-11 sm:h-10")}
              >
                {isPending ? "Salvando..." : "Salvar pontos"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
