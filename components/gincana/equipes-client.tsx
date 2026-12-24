"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, Coins, Gift, Plus, Send, Trash2, UserPlus, Users, X } from "lucide-react";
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
  adicionarMembro,
  adicionarParticipante,
  lancarPremiosNoLeilao,
  removerMembro,
  removerParticipante,
  salvarPremios,
} from "@/app/(app)/gincana/actions";
import type { GincanaMembro, GincanaParticipante, GincanaPremio, GincanaProva } from "@/lib/types";
import { AvisoDeErro } from "./compartilhado";

// ─────────────────────────────────────────────────────────────────────────────
// EQUIPES, MEMBROS E O PRÊMIO EM IL$ DAS PROVAS (migration 176)
// ─────────────────────────────────────────────────────────────────────────────
// As equipes disputam as provas e somam pontos no placar. Cada prova pode dar
// um prêmio em IL$ à equipe; o prêmio é dividido igualmente entre os membros
// e, no botão "Lançar no caixa do leilão", vira dinheiro na carteira de cada
// membro no leilão.
// ─────────────────────────────────────────────────────────────────────────────

/** Quanto cada membro recebe: o prêmio dividido pelos membros (centavos certos). */
export function partePorMembro(valor: number, membros: number): number {
  if (membros <= 0) return 0;
  return Math.floor((Math.round(valor * 100) / membros)) / 100;
}

// ─────────────────────────────────────────────────────────────────────────────
// AS EQUIPES E OS MEMBROS — na tela da Gincana
// ─────────────────────────────────────────────────────────────────────────────

export function EquipesSecao({
  gincanaId,
  equipes,
  membros,
  atualizar,
}: {
  gincanaId: string;
  equipes: GincanaParticipante[];
  membros: GincanaMembro[];
  atualizar: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [novaEquipe, setNovaEquipe] = useState(false);
  const [membroDe, setMembroDe] = useState<GincanaParticipante | null>(null);

  const membrosDe = useMemo(() => {
    const m = new Map<string, GincanaMembro[]>();
    for (const x of membros) m.set(x.equipe_id, [...(m.get(x.equipe_id) ?? []), x]);
    return m;
  }, [membros]);

  function tirarEquipe(e: GincanaParticipante) {
    if (!confirm(`Tirar a equipe ${e.nome} da gincana? Somem os membros, os pontos e os prêmios dela.`)) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await removerParticipante(e.id));
      if (falha) setErro(falha);
      await atualizar();
    });
  }

  function tirarMembro(m: GincanaMembro) {
    if (!confirm(`Tirar ${m.nome} da equipe?`)) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await removerMembro(m.id));
      if (falha) setErro(falha);
      await atualizar();
    });
  }

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <Users className="h-5 w-5 text-blue-600" /> Equipes
        </h2>
        <Button variant="outline" className="h-10" onClick={() => setNovaEquipe(true)}>
          <Plus className="h-4 w-4" /> Nova equipe
        </Button>
      </div>
      <p className="text-sm text-slate-500 dark:text-slate-400">
        As equipes disputam as provas e somam pontos no placar. O prêmio em IL$ de cada prova é dividido entre os
        membros da equipe.
      </p>
      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />
      {equipes.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-4 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          Nenhuma equipe ainda. Toque em “Nova equipe” e depois inclua os membros de cada uma.
        </p>
      ) : (
        <ul className="space-y-2">
          {equipes.map((e) => {
            const ms = membrosDe.get(e.id) ?? [];
            return (
              <li key={e.id} className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{e.nome}</span>
                    <span className="block text-sm text-slate-500 dark:text-slate-400">
                      {ms.length === 0 ? "sem membros" : ms.length === 1 ? "1 membro" : `${ms.length} membros`}
                    </span>
                  </span>
                  <Button variant="outline" className="h-10" onClick={() => setMembroDe(e)}>
                    <UserPlus className="h-4 w-4" /> Membro
                  </Button>
                  <button
                    type="button"
                    onClick={() => tirarEquipe(e)}
                    disabled={isPending}
                    aria-label={`Tirar a equipe ${e.nome}`}
                    className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {ms.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {ms.map((m) => (
                      <li
                        key={m.id}
                        className="inline-flex items-center gap-1 rounded-full bg-blue-50 py-1 pl-3 pr-1 text-sm font-semibold text-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
                      >
                        {m.nome}
                        <button
                          type="button"
                          onClick={() => tirarMembro(m)}
                          disabled={isPending}
                          aria-label={`Tirar ${m.nome} da equipe`}
                          className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-blue-100 dark:hover:bg-blue-900"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <NomeDialog
        aberto={novaEquipe}
        titulo="Nova equipe"
        pergunta="Nome da equipe"
        placeholder="ex: EQUIPE AZUL"
        incluido={(n) => `Equipe ${n} incluída. Inclua a próxima ou feche.`}
        onSalvar={async (nome) => actionError(await adicionarParticipante(gincanaId, nome, null))}
        onClose={() => setNovaEquipe(false)}
        onFeito={atualizar}
      />
      <NomeDialog
        aberto={membroDe !== null}
        titulo={membroDe ? `Membro da ${membroDe.nome}` : "Membro"}
        pergunta="Nome do membro"
        placeholder="ex: MARIA"
        incluido={(n) => `${n} incluído. Inclua o próximo membro ou feche.`}
        onSalvar={async (nome) => (membroDe ? actionError(await adicionarMembro(membroDe.id, nome)) : "Escolha a equipe")}
        onClose={() => setMembroDe(null)}
        onFeito={atualizar}
      />
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// UM NOME DE CADA VEZ (equipe ou membro). Incluído um, já pede o próximo.
// ─────────────────────────────────────────────────────────────────────────────

function NomeDialog({
  aberto,
  titulo,
  pergunta,
  placeholder,
  incluido,
  onSalvar,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  titulo: string;
  pergunta: string;
  placeholder: string;
  incluido: (nome: string) => string;
  /** Devolve o erro, ou null quando deu certo. */
  onSalvar: (nome: string) => Promise<string | null>;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<"nome", string>>({ nome: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados({ nome: "" });
    setErro(null);
    setAviso(null);
  }, [aberto]);

  const passosDef = useMemo<PassoDef<"nome">[]>(
    () => [{ campo: "nome", secao: titulo, pergunta, tipo: "texto", maiusculo: true, obrigatorio: true, placeholder }],
    [titulo, pergunta, placeholder]
  );
  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    const nome = dados.nome.trim();
    startTransition(async () => {
      const falha = await onSalvar(nome);
      if (falha) {
        setErro(falha);
        return;
      }
      await onFeito();
      setAviso(incluido(nome));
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
            {titulo}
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
            valor={dados.nome}
            onMudar={(v) => setDados({ nome: v.toLocaleUpperCase("pt-BR") })}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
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

// ─────────────────────────────────────────────────────────────────────────────
// OS PRÊMIOS ESPERANDO — na tela da Gincana: o botão que lança no leilão
// ─────────────────────────────────────────────────────────────────────────────

export function PremiosSecao({
  equipes,
  membros,
  provas,
  premios,
  atualizar,
}: {
  equipes: GincanaParticipante[];
  membros: GincanaMembro[];
  provas: GincanaProva[];
  premios: GincanaPremio[];
  atualizar: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<string | null>(null);
  const [escolherLeilao, setEscolherLeilao] = useState(false);

  const nomeEquipe = useMemo(() => new Map(equipes.map((e) => [e.id, e.nome])), [equipes]);
  const nomeProva = useMemo(() => new Map(provas.map((p) => [p.id, p.nome])), [provas]);
  const qtdMembros = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of membros) m.set(x.equipe_id, (m.get(x.equipe_id) ?? 0) + 1);
    return m;
  }, [membros]);
  const leiloes = provas.filter((p) => p.tipo === "leilao");
  const esperando = premios.filter((p) => !p.lancado_em);
  const lancados = premios.filter((p) => p.lancado_em);
  const totalEsperando = esperando.reduce((s, p) => s + p.valor, 0);
  const totalLancado = lancados.reduce((s, p) => s + p.valor, 0);

  if (premios.length === 0) return null;

  function lancar(leilao: GincanaProva) {
    const semMembros = esperando.filter((p) => !qtdMembros.get(p.equipe_id)).map((p) => nomeEquipe.get(p.equipe_id));
    const aviso = semMembros.length > 0 ? `\n\nFicam esperando (equipe sem membros): ${Array.from(new Set(semMembros)).join(", ")}.` : "";
    if (!confirm(`Lançar ${formatIlnet(totalEsperando)} em prêmios no caixa do ${leilao.nome}? Cada membro recebe a parte dele na carteira.${aviso}`))
      return;
    setErro(null);
    setFeito(null);
    setEscolherLeilao(false);
    startTransition(async () => {
      const r = await lancarPremiosNoLeilao(leilao.id);
      if ("error" in r) {
        setErro(r.error);
        return;
      }
      const x = r.resultado;
      const partes = [
        x.lancados === 0
          ? "Nenhum prêmio lançado."
          : `${x.lancados === 1 ? "1 prêmio lançado" : `${x.lancados} prêmios lançados`}: ${formatIlnet(x.total)} em ${x.creditos} ${x.creditos === 1 ? "carteira" : "carteiras"} do ${leilao.nome}.`,
      ];
      if (x.novos.length > 0) partes.push(`Entraram no leilão agora: ${x.novos.join(", ")}.`);
      if (x.sem_membros.length > 0) partes.push(`Ficaram esperando (equipe sem membros): ${x.sem_membros.join(", ")}.`);
      setFeito(partes.join(" "));
      await atualizar();
    });
  }

  return (
    <section className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
      <h2 className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
        <Gift className="h-5 w-5" /> Prêmios em IL$
      </h2>
      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />
      {feito && (
        <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
          <Check className="mt-0.5 h-4 w-4 flex-shrink-0" /> {feito}
        </p>
      )}
      {esperando.length === 0 ? (
        <p className="text-sm text-amber-900/80 dark:text-amber-200/80">
          Todos os prêmios já foram lançados no caixa do leilão ({formatIlnet(totalLancado)}).
        </p>
      ) : (
        <>
          <p className="text-sm text-amber-900/80 dark:text-amber-200/80">
            Esperando para ir ao caixa do leilão: <b>{formatIlnet(totalEsperando)}</b>
            {lancados.length > 0 && <> · já lançados: {formatIlnet(totalLancado)}</>}
          </p>
          <ul className="divide-y divide-amber-100 overflow-hidden rounded-xl bg-white dark:divide-slate-800 dark:bg-slate-900">
            {esperando.map((p) => {
              const n = qtdMembros.get(p.equipe_id) ?? 0;
              return (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">
                      {nomeEquipe.get(p.equipe_id) ?? "—"} · {nomeProva.get(p.prova_id) ?? "—"}
                    </span>
                    <span className={cn("block text-sm", n === 0 ? "text-red-600 dark:text-red-400" : "text-slate-500 dark:text-slate-400")}>
                      {n === 0
                        ? "Equipe sem membros: inclua os membros para lançar."
                        : `÷ ${n} ${n === 1 ? "membro" : "membros"} = ${formatIlnet(partePorMembro(p.valor, n))} cada`}
                    </span>
                  </span>
                  <span className="flex-shrink-0 font-bold tabular-nums text-slate-900 dark:text-slate-50">{formatIlnet(p.valor)}</span>
                </li>
              );
            })}
          </ul>
          {leiloes.length === 0 ? (
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">Crie um leilão (Nova prova) para lançar os prêmios no caixa dele.</p>
          ) : (
            <Button
              type="button"
              onClick={() => (leiloes.length === 1 ? lancar(leiloes[0]) : setEscolherLeilao(true))}
              disabled={isPending}
              className="h-12 w-full bg-amber-500 text-base font-bold text-white hover:bg-amber-600"
            >
              <Send className="h-5 w-5" /> {isPending ? "Lançando..." : "Lançar no caixa do leilão"}
            </Button>
          )}
          {escolherLeilao && (
            <div className="space-y-2 rounded-xl bg-white p-3 dark:bg-slate-900">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Em qual leilão?</p>
              {leiloes.map((l) => (
                <Button key={l.id} variant="outline" className="h-11 w-full" onClick={() => lancar(l)} disabled={isPending}>
                  {l.nome}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// O PRÊMIO DA PROVA — na tela de cada prova: quanto cada equipe ganhou em IL$
// ─────────────────────────────────────────────────────────────────────────────

export function PremiosDaProva({
  provaId,
  equipes,
  membros,
  premios,
  atualizar,
}: {
  provaId: string;
  equipes: GincanaParticipante[];
  membros: GincanaMembro[];
  premios: GincanaPremio[];
  atualizar: () => Promise<void>;
}) {
  const [lancar, setLancar] = useState(false);
  const premioDe = useMemo(() => new Map(premios.map((p) => [p.equipe_id, p])), [premios]);
  const qtdMembros = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of membros) m.set(x.equipe_id, (m.get(x.equipe_id) ?? 0) + 1);
    return m;
  }, [membros]);
  const comPremio = equipes.filter((e) => premioDe.has(e.id));

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <Coins className="h-5 w-5 text-amber-500" /> Prêmio em IL$
        </h2>
        <Button
          type="button"
          onClick={() => setLancar(true)}
          disabled={equipes.length === 0}
          variant={comPremio.length > 0 ? "outline" : "default"}
          className={cn("h-11", comPremio.length === 0 && "bg-amber-500 text-white hover:bg-amber-600")}
        >
          <Gift className="h-4 w-4" /> {comPremio.length > 0 ? "Corrigir prêmio" : "Lançar prêmio"}
        </Button>
      </div>
      <p className="text-sm text-slate-500 dark:text-slate-400">
        Quanto cada equipe ganhou em IL$ nesta prova. O prêmio é dividido entre os membros e vai para o caixa do leilão
        pelo botão “Lançar no caixa do leilão”, na tela da Gincana.
      </p>
      {comPremio.length > 0 && (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
          {comPremio.map((e) => {
            const p = premioDe.get(e.id)!;
            const n = qtdMembros.get(e.id) ?? 0;
            return (
              <li key={e.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{e.nome}</span>
                  <span className="block text-sm text-slate-500 dark:text-slate-400">
                    {n === 0 ? "sem membros" : `${formatIlnet(partePorMembro(p.valor, n))} para cada um dos ${n}`}
                    {" · "}
                    {p.lancado_em ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">lançado no leilão</span>
                    ) : (
                      <span className="font-semibold text-amber-700 dark:text-amber-400">esperando</span>
                    )}
                  </span>
                </span>
                <span className="flex-shrink-0 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">{formatIlnet(p.valor)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <PremiosDialog
        aberto={lancar}
        provaId={provaId}
        equipes={equipes}
        premios={premios}
        onClose={() => setLancar(false)}
        onFeito={atualizar}
      />
    </section>
  );
}

/** "1.234,50" ⇄ 1234.5 */
function paraCampo(v: number): string {
  return v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function PremiosDialog({
  aberto,
  provaId,
  equipes,
  premios,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  provaId: string;
  equipes: GincanaParticipante[];
  premios: GincanaPremio[];
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<string, string>>({});

  // o prêmio já lançado no leilão não muda mais: fica fora das perguntas
  const lancados = useMemo(() => new Set(premios.filter((p) => p.lancado_em).map((p) => p.equipe_id)), [premios]);
  const abertas = useMemo(() => equipes.filter((e) => !lancados.has(e.id)), [equipes, lancados]);

  useEffect(() => {
    if (!aberto) return;
    const atuais = new Map(premios.map((p) => [p.equipe_id, p.valor]));
    const d: Record<string, string> = {};
    for (const e of equipes) {
      const v = atuais.get(e.id);
      d[e.id] = v == null ? "" : paraCampo(v);
    }
    setDados(d);
    setErro(null);
    // só ao abrir: a tela se atualizando por trás não pode apagar o que se digita
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const passosDef = useMemo<PassoDef<string>[]>(
    () =>
      abertas.map((e) => ({
        campo: e.id,
        secao: "Prêmio",
        pergunta: `Quanto a equipe ${e.nome} ganhou em IL$?`,
        tipo: "dinheiro" as const,
        mostrar: (v: string) => (v.trim() ? `IL$ ${v}` : ""),
        dica: "Em branco: sem prêmio nesta prova.",
      })),
    [abertas]
  );
  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    const enviar: Record<string, number | null> = {};
    for (const e of abertas) {
      const t = (dados[e.id] ?? "").trim();
      enviar[e.id] = t ? parseMoney(t) : null;
    }
    startTransition(async () => {
      const falha = actionError(await salvarPremios({ provaId, premios: enviar }));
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
              <Gift className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Conferir os prêmios" : "Prêmio em IL$"}
          </DialogTitle>
        </DialogHeader>
        {abertas.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            O prêmio de todas as equipes já foi lançado no caixa do leilão e não muda mais.
          </p>
        ) : passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo] ?? ""}
            onMudar={(v) => setDados((d) => ({ ...d, [passo.campo]: v }))}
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
              avisoEmBranco="Equipe em branco fica sem prêmio nesta prova. Toque para corrigir."
            />
            {lancados.size > 0 && (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                O prêmio já lançado no leilão não aparece aqui: ele não muda mais.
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
                disabled={isPending}
                className={cn(FOOTER_SUBMIT, "h-11 bg-amber-500 hover:bg-amber-600 sm:h-10")}
              >
                {isPending ? "Salvando..." : "Salvar prêmios"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
