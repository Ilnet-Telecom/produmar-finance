"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Check, ChevronRight, Medal, Plus, Trash2, Trophy, UserPlus } from "lucide-react";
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
import { cn, parseMoney } from "@/lib/utils";
import { formatIlnet } from "@/lib/gincana";
import {
  adicionarParticipante,
  apagarGincana,
  criarProva,
  estadoDaGincana,
  removerParticipante,
  type EstadoDaGincana,
} from "@/app/(app)/gincana/actions";
import type { GincanaParticipante, GincanaProvaTipo } from "@/lib/types";
import {
  AvisoDeErro,
  AvisoSemRede,
  TIPOS_DE_PROVA,
  formatarPontos,
  montarPlacar,
  useAtualizacao,
} from "./compartilhado";
import { BotaoVoltar } from "./botao-voltar";

// ─────────────────────────────────────────────────────────────────────────────
// A GINCANA (migration 165): o placar, as provas e os participantes
// ─────────────────────────────────────────────────────────────────────────────
// Cada prova abre a sua tela: a prova com pontos lança quanto cada um fez; o
// leilão abre o caixa do leiloeiro. O placar soma os pontos de todas as provas
// e se atualiza sozinho.
// ─────────────────────────────────────────────────────────────────────────────

const COR_DA_POSICAO: Record<number, string> = {
  1: "text-amber-500",
  2: "text-slate-400",
  3: "text-orange-700",
};

export function GincanaClient({ inicial }: { inicial: EstadoDaGincana }) {
  const gincanaId = inicial.gincana.id;
  const { estado, semRede, atualizar } = useAtualizacao(inicial, () => estadoDaGincana(gincanaId));
  const [novaProva, setNovaProva] = useState(false);
  const [novoParticipante, setNovoParticipante] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const { gincana, participantes, provas, pontos } = estado;
  const placar = useMemo(() => montarPlacar(participantes, pontos), [participantes, pontos]);
  const temPontos = pontos.some((p) => Number(p.pontos) !== 0);
  const provasComPontos = useMemo(() => {
    const s = new Set<string>();
    for (const p of pontos) if (Number(p.pontos) !== 0) s.add(p.prova_id);
    return s;
  }, [pontos]);

  function tirar(p: GincanaParticipante) {
    if (!confirm(`Tirar ${p.nome} da gincana?`)) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await removerParticipante(p.id));
      if (falha) setErro(falha);
      await atualizar();
    });
  }

  function recomecar() {
    if (
      !confirm(
        "Recomeçar a gincana do zero? Somem todas as provas, os participantes, os pontos e o caixa dos leilões. Não tem volta."
      )
    )
      return;
    startTransition(async () => {
      const falha = actionError(await apagarGincana(gincana.id));
      if (falha) {
        setErro(falha);
        return;
      }
      // navegação inteira: a tela abre a gincana nova, vazia
      window.location.assign("/gincana");
    });
  }

  const listaDeProvas = (
    <section className="space-y-2">
      <h2 className="font-semibold text-slate-800 dark:text-slate-100">Provas</h2>
      {provas.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center dark:border-slate-700 dark:bg-slate-900">
          <Trophy className="mx-auto h-9 w-9 text-blue-600" />
          <p className="mt-2 font-semibold text-slate-800 dark:text-slate-100">Nenhuma prova ainda</p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Cadastre as provas da gincana: provas com pontos e o leilão com dinheiro de brincadeira.
          </p>
          <Button onClick={() => setNovaProva(true)} className="mt-3 h-11">
            <Plus className="h-4 w-4" /> Nova prova
          </Button>
        </div>
      ) : (
        <ul className="space-y-2">
          {provas.map((p, i) => {
            const { rotulo, Icone } = TIPOS_DE_PROVA[p.tipo];
            const leilao = p.tipo === "leilao";
            const bingo = p.tipo === "bingo";
            return (
              <li key={p.id}>
                <Link
                  href={`/gincana/${gincana.id}/prova/${p.id}`}
                  className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/60"
                >
                  <span
                    className={cn(
                      "flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl",
                      leilao
                        ? "bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400"
                        : bingo
                        ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400"
                        : "bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400"
                    )}
                  >
                    <Icone className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">
                      {i + 1}. {p.nome}
                    </span>
                    <span className="block text-sm text-slate-500 dark:text-slate-400">
                      {rotulo}
                      {leilao && p.valor_inicial != null && <> · {formatIlnet(p.valor_inicial)} cada</>}
                      {bingo && p.bingo_total != null && <> · {p.bingo_total} números</>}
                      {provasComPontos.has(p.id) && <> · pontos lançados</>}
                    </span>
                  </span>
                  <ChevronRight className="h-5 w-5 flex-shrink-0 text-slate-400" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-10 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <BotaoVoltar para="/inicio" className="mb-2" />
          <h1 className="text-xl font-medium text-produmar-800 dark:text-slate-100">Gincana</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {provas.length} {provas.length === 1 ? "prova" : "provas"} · {participantes.length}{" "}
            {participantes.length === 1 ? "participante" : "participantes"}
          </p>
        </div>
        <Button onClick={() => setNovaProva(true)} className="h-12 bg-blue-700 px-5 text-base hover:bg-blue-800">
          <Plus className="h-5 w-5" /> Nova prova
        </Button>
      </div>

      <AvisoSemRede semRede={semRede} />
      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />

      {listaDeProvas}

      {/* O placar */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <Trophy className="h-5 w-5 text-amber-500" /> Placar
        </h2>
        {!temPontos ? (
          <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-4 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            Ninguém pontuou ainda. Abra uma prova e lance os pontos de cada participante.
          </p>
        ) : (
          <ol className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
            {placar.map((l) => (
              <li
                key={l.participante.id}
                className={cn("flex items-center gap-3 px-3 py-2.5", l.posicao === 1 && "bg-amber-50/60 dark:bg-amber-950/20")}
              >
                <span className="flex w-8 flex-shrink-0 items-center justify-center">
                  {l.posicao <= 3 ? (
                    <Medal className={cn("h-6 w-6", COR_DA_POSICAO[l.posicao])} aria-label={`${l.posicao}º lugar`} />
                  ) : (
                    <span className="text-sm font-semibold tabular-nums text-slate-500">{l.posicao}º</span>
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold text-slate-800 dark:text-slate-100">
                  {l.participante.nome}
                </span>
                <span className="flex-shrink-0 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                  {formatarPontos(l.total)} <span className="text-sm font-medium text-slate-500">pts</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Os participantes da gincana (o leilão tem os dele, cadastrados lá dentro) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">Participantes</h2>
          <Button variant="outline" className="h-10" onClick={() => setNovoParticipante(true)}>
            <UserPlus className="h-4 w-4" /> Incluir
          </Button>
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Quem disputa as provas com pontos. O leilão é uma brincadeira à parte: os participantes dele
          são cadastrados dentro do leilão.
        </p>
        {participantes.length === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-4 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            Nenhum participante ainda. Toque em “Incluir” para cadastrar cada pessoa ou equipe.
          </p>
        )}
        <ul className={cn("divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900", participantes.length === 0 && "hidden")}>
          {participantes.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate font-semibold text-slate-800 dark:text-slate-100">{p.nome}</span>
              <button
                type="button"
                onClick={() => tirar(p)}
                disabled={isPending}
                aria-label={`Tirar ${p.nome} da gincana`}
                className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <div className="pt-4">
        <button
          type="button"
          onClick={recomecar}
          disabled={isPending}
          className="inline-flex items-center gap-1.5 text-sm text-red-600 underline-offset-2 hover:underline dark:text-red-400"
        >
          <Trash2 className="h-4 w-4" /> Recomeçar a gincana do zero
        </button>
      </div>

      <NovaProvaDialog aberto={novaProva} gincanaId={gincana.id} onClose={() => setNovaProva(false)} />
      <NovoParticipanteDialog
        aberto={novoParticipante}
        gincanaId={gincana.id}
        onClose={() => setNovoParticipante(false)}
        onFeito={atualizar}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// NOVA PROVA — o nome, o tipo e, no leilão, quanto cada um recebe
// ─────────────────────────────────────────────────────────────────────────────

type CampoProva = "nome" | "tipo" | "valor" | "total";
type DadosProva = Record<CampoProva, string>;

const PASSOS_PROVA: PassoDef<CampoProva>[] = [
  {
    campo: "tipo",
    secao: "Prova",
    pergunta: "Que tipo de prova?",
    tipo: "opcoes",
    obrigatorio: true,
    opcoes: [
      { valor: "pontos", label: "Prova com pontos" },
      { valor: "leilao", label: "Leilão com dinheiro de brincadeira" },
      { valor: "bingo", label: "Bingo com sorteio no telão" },
    ],
    dica: "Na prova com pontos você lança quanto cada um fez. O leilão é uma brincadeira à parte: tem os participantes dele, cada um com uma carteira no celular.",
  },
  {
    campo: "nome",
    secao: "Prova",
    pergunta: "Nome da prova",
    tipo: "texto",
    maiusculo: true,
    obrigatorio: true,
    placeholder: "ex: Corrida do saco",
  },
  {
    campo: "valor",
    secao: "Leilão",
    pergunta: "Quanto cada participante recebe para o leilão?",
    tipo: "dinheiro",
    mostrar: (v) => `IL$ ${v}`,
    obrigatorio: true,
    quando: (d) => d.tipo === "leilao",
    dica: "Dinheiro de brincadeira, sem valor. Todo mundo começa com o mesmo saldo.",
  },
  {
    campo: "total",
    secao: "Bingo",
    pergunta: "Quantos números tem o bingo?",
    tipo: "texto",
    teclado: "numerico",
    obrigatorio: true,
    placeholder: "ex: 75",
    quando: (d) => d.tipo === "bingo",
    dica: "O sorteio vai de 1 até este número. O bingo comum tem 75 (B-I-N-G-O) ou 90.",
  },
];

const PROVA_VAZIA: DadosProva = { nome: "", tipo: "", valor: "2.617,00", total: "75" };

function NovaProvaDialog({
  aberto,
  gincanaId,
  onClose,
}: {
  aberto: boolean;
  gincanaId: string;
  onClose: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [indo, setIndo] = useState(false);
  const ocupado = isPending || indo;
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<DadosProva>(PROVA_VAZIA);

  useEffect(() => {
    if (!aberto) return;
    setDados(PROVA_VAZIA);
    setErro(null);
    setIndo(false);
  }, [aberto]);

  // o nome do leilão já vem sugerido
  function mudar(campo: CampoProva, v: string) {
    setDados((d) => {
      // o nome sai em CAIXA ALTA
      const novo = { ...d, [campo]: campo === "nome" ? v.toLocaleUpperCase("pt-BR") : v };
      if (campo === "tipo" && v === "leilao" && !d.nome.trim()) novo.nome = "LEILÃO";
      if (campo === "tipo" && v === "bingo" && !d.nome.trim()) novo.nome = "BINGO";
      if (campo === "total") novo.total = v.replace(/\D/g, "").slice(0, 3);
      return novo;
    });
  }

  const fluxo = usePassoAPasso(PASSOS_PROVA, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    const tipo = dados.tipo as GincanaProvaTipo;
    startTransition(async () => {
      const r = await criarProva({
        gincanaId,
        nome: dados.nome,
        tipo,
        valorInicial: tipo === "leilao" ? parseMoney(dados.valor) : undefined,
        bingoTotal: tipo === "bingo" ? Number(dados.total) : undefined,
      });
      const falha = actionError(r);
      if (falha || !("id" in r)) {
        setErro(falha ?? "Não foi possível criar a prova.");
        return;
      }
      // navegação inteira: no Next 14.2 o refresh pedido pela action desfazia o router.push
      setIndo(true);
      window.location.assign(`/gincana/${gincanaId}/prova/${r.id}`);
    });
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
              <Plus className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Revisar a prova" : "Nova prova"}
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) => mudar(passo.campo, v)}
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
              avisoEmBranco="Toque em qualquer item para corrigir."
            />
            <AvisoDeErro erro={erro} />
            <DialogFooter className={STICKY_FOOTER}>
              <Button
                type="button"
                variant="outline"
                onClick={fluxo.voltar}
                disabled={ocupado}
                className={cn(FOOTER_CANCEL, "h-11 sm:h-10")}
              >
                Voltar
              </Button>
              <Button
                type="button"
                onClick={salvar}
                disabled={ocupado || fluxo.faltando.length > 0}
                className={cn(FOOTER_SUBMIT, "h-11 sm:h-10")}
              >
                {ocupado ? "Criando..." : "Criar prova"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// INCLUIR PARTICIPANTE — só o nome. Com `provaId` é participante só daquele
// leilão (a carteira já começa cheia). Incluído um, já pede o próximo.
// ─────────────────────────────────────────────────────────────────────────────

type CampoNovo = "nome";
const PASSOS_NOVO: PassoDef<CampoNovo>[] = [
  {
    campo: "nome",
    secao: "Participante",
    pergunta: "Nome do participante",
    tipo: "texto",
    maiusculo: true,
    obrigatorio: true,
    placeholder: "ex: Maria ou Equipe Azul",
  },
];

export function NovoParticipanteDialog({
  aberto,
  gincanaId,
  provaId,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  gincanaId: string;
  /** O leilão: o participante é só dele. */
  provaId?: string;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<CampoNovo, string>>({ nome: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados({ nome: "" });
    setErro(null);
    setAviso(null);
  }, [aberto]);

  const fluxo = usePassoAPasso(PASSOS_NOVO, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await adicionarParticipante(gincanaId, dados.nome, provaId ?? null));
      if (falha) {
        setErro(falha);
        return;
      }
      await onFeito();
      // incluído: já fica pronto para o próximo
      setAviso(`${dados.nome.trim()} incluído. Inclua o próximo ou feche.`);
      setDados({ nome: "" });
      fluxo.irPara("nome");
    });
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
              <UserPlus className="h-4 w-4" />
            </span>
            {provaId ? "Incluir no leilão" : "Incluir participante"}
          </DialogTitle>
        </DialogHeader>
        {aviso && passo && (
          <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
            <Check className="mt-0.5 h-4 w-4 flex-shrink-0" /> {aviso}
          </p>
        )}
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) => setDados({ nome: v.toLocaleUpperCase("pt-BR") })}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
            rodape={provaId ? "A carteira dele já começa com o valor do leilão." : undefined}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos passos={passos} dados={dados} onEditar={fluxo.editar} avisoEmBranco="Toque para corrigir." />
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
                disabled={isPending || fluxo.faltando.length > 0}
                className={cn(FOOTER_SUBMIT, "h-11 sm:h-10")}
              >
                {isPending ? "Incluindo..." : "Incluir"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
