"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, Coins, Copy, Gavel, Hourglass, Loader2, Package, Pencil, Plus, QrCode, Smartphone, Trash2, Tv, UserPlus, Users, Wallet, X } from "lucide-react";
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
  adicionarDinheiro,
  apagarItem,
  cancelarCobranca,
  cobrarItem,
  darLance,
  desfazerDinheiro,
  desfazerLance,
  levarAoTelao,
  mudarLancePeloCelular,
  mudarValorInicial,
  receberNoCaixa,
  salvarItem,
  type EstadoDaProva,
} from "@/app/(app)/gincana/actions";
import type { GincanaCobranca, GincanaCredito, GincanaItem, GincanaLance, GincanaParticipante } from "@/lib/types";
import { AvisoDeErro, CarteiraDialog } from "./compartilhado";
import { NovoParticipanteDialog } from "./gincana-client";

// ─────────────────────────────────────────────────────────────────────────────
// O CAIXA DO LEILOEIRO — a prova de leilão da gincana (migrations 164 e 165)
// ─────────────────────────────────────────────────────────────────────────────
// "Cobrar item" lança o arremate: o item, quem arrematou e o valor. A cobrança
// aparece no celular do participante, que paga pela carteira. A tela se
// atualiza sozinha a cada poucos segundos: o que foi pago sai de "Aguardando"
// e entra no caixa. Celular sem bateria? "Receber no caixa" dá a baixa daqui.
//
// O saldo de cada um é deste leilão: o valor inicial menos o que já pagou.
// ─────────────────────────────────────────────────────────────────────────────

function horaDe(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function centavos(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 2617 → "2.617,00", o jeito que o campo de dinheiro escreve. */
function paraCampo(n: number): string {
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Quem abriu a cobrança já escolheu o participante (tocou no nome) ou o item (tocou em "Arrematar"). */
type AberturaDaCobranca = { participante: string; item: GincanaItem | null; /** Veio do maior lance: já sabe o valor. */ valor?: number };

export function LeilaoCaixa({
  estado,
  atualizar,
}: {
  estado: EstadoDaProva;
  atualizar: () => Promise<void>;
}) {
  const [cobrar, setCobrar] = useState<AberturaDaCobranca | null>(null);
  const [itemAberto, setItemAberto] = useState<GincanaItem | "novo" | null>(null);
  const [carteira, setCarteira] = useState<GincanaParticipante | null>(null);
  const [incluir, setIncluir] = useState(false);
  const [acao, setAcao] = useState<{ id: string; tipo: "receber" | "cancelar" } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const { prova, participantes, cobrancas, itens, creditos, lances } = estado;
  const [lanceAberto, setLanceAberto] = useState(false);
  const [mudarInicial, setMudarInicial] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [dinheiro, setDinheiro] = useState<string | null>(null); // participante já escolhido, ou ""

  /** A cobrança que vale (pendente ou paga) de cada item cadastrado. */
  const arremateDe = useMemo(() => {
    const m = new Map<string, GincanaCobranca>();
    for (const c of cobrancas) if (c.item_id && c.situacao !== "cancelada") m.set(c.item_id, c);
    return m;
  }, [cobrancas]);
  const disponiveis = itens.filter((i) => !arremateDe.has(i.id));
  const valorInicial = Number(prova.valor_inicial ?? 0);
  const nomeDe = useMemo(() => {
    const m = new Map(participantes.map((p) => [p.id, p.nome]));
    return (id: string) => m.get(id) ?? "—";
  }, [participantes]);

  const pendentes = cobrancas.filter((c) => c.situacao === "pendente");
  const pagas = cobrancas.filter((c) => c.situacao === "paga");
  const recebido = pagas.reduce((s, c) => s + Number(c.valor), 0);
  const aguardando = pendentes.reduce((s, c) => s + Number(c.valor), 0);

  /**
   * O saldo (inicial + dinheiro adicionado − pago) e o livre (saldo − cobrado
   * e não pago) de cada um.
   */
  const carteiraDe = useMemo(() => {
    const pago = new Map<string, number>();
    const cobrado = new Map<string, number>();
    const ganho = new Map<string, number>();
    for (const c of cobrancas) {
      if (c.situacao === "paga") pago.set(c.participante_id, (pago.get(c.participante_id) ?? 0) + Number(c.valor));
      if (c.situacao === "pendente")
        cobrado.set(c.participante_id, (cobrado.get(c.participante_id) ?? 0) + Number(c.valor));
    }
    for (const c of creditos) ganho.set(c.participante_id, (ganho.get(c.participante_id) ?? 0) + Number(c.valor));
    return (p: GincanaParticipante) => {
      const adicionado = ganho.get(p.id) ?? 0;
      const saldo = centavos(valorInicial + adicionado - (pago.get(p.id) ?? 0));
      return { saldo, livre: centavos(saldo - (cobrado.get(p.id) ?? 0)), adicionado };
    };
  }, [cobrancas, creditos, valorInicial]);
  const livreDe = (p: GincanaParticipante) => carteiraDe(p).livre;
  const nasCarteiras = participantes.reduce((s, p) => s + carteiraDe(p).saldo, 0);
  const totalAdicionado = creditos.reduce((s, c) => s + Number(c.valor), 0);

  // O TELÃO (migration 170): o item que está lá, os lances dele e o arremate
  const maiorDe = useMemo(() => {
    const m = new Map<string, GincanaLance>();
    for (const l of lances) {
      const atual = m.get(l.item_id);
      if (!atual || l.valor > atual.valor) m.set(l.item_id, l);
    }
    return (itemId: string) => m.get(itemId) ?? null;
  }, [lances]);
  const itemNoTelao = itens.find((i) => i.id === prova.item_no_telao) ?? null;
  const lancesDoTelao = itemNoTelao
    ? lances.filter((l) => l.item_id === itemNoTelao.id).sort((a, b) => b.valor - a.valor)
    : [];
  const maiorLance = itemNoTelao ? maiorDe(itemNoTelao.id) : null;
  const arremateDoTelao = itemNoTelao ? arremateDe.get(itemNoTelao.id) ?? null : null;
  const proximo = disponiveis.find((i) => i.id !== itemNoTelao?.id) ?? null;
  const linkDoTelao = prova.telao_token ? `/telao/${prova.telao_token}` : null;

  function telao(itemId: string | null) {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await levarAoTelao(prova.id, itemId));
      if (falha) setErro(falha);
      await atualizar();
    });
  }

  // liga/desliga o lance pelo celular (migration 177): o botão muda na hora
  const [celularLigado, setCelularLigado] = useState<boolean | null>(null);
  const lanceNoCelular = celularLigado ?? prova.lance_pelo_celular !== false;
  useEffect(() => {
    setCelularLigado(null);
  }, [prova.lance_pelo_celular]);

  function trocarLanceNoCelular() {
    const ligar = !lanceNoCelular;
    setErro(null);
    setCelularLigado(ligar);
    startTransition(async () => {
      const falha = actionError(await mudarLancePeloCelular(prova.id, ligar));
      if (falha) {
        setErro(falha);
        setCelularLigado(null);
      }
      await atualizar();
    });
  }

  function apagarLance(l: GincanaLance) {
    if (!confirm(`Apagar o lance de ${formatIlnet(l.valor)} de ${nomeDe(l.participante_id)}?`)) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await desfazerLance(l.id));
      if (falha) setErro(falha);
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

  function desfazer(c: GincanaCredito) {
    if (!confirm(`Desfazer os ${formatIlnet(c.valor)} adicionados para ${nomeDe(c.participante_id)}?`)) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await desfazerDinheiro(c.id));
      if (falha) setErro(falha);
      await atualizar();
    });
  }

  function executar(c: GincanaCobranca, tipo: "receber" | "cancelar") {
    setErro(null);
    startTransition(async () => {
      const r = tipo === "receber" ? await receberNoCaixa(c.id) : await cancelarCobranca(c.id);
      const falha = actionError(r);
      if (falha) setErro(falha);
      setAcao(null);
      await atualizar();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          onClick={() => setCobrar({ participante: "", item: null })}
          disabled={participantes.length === 0}
          className="h-12 w-full bg-blue-700 px-5 text-base hover:bg-blue-800 sm:w-auto"
        >
          <Gavel className="h-5 w-5" /> Cobrar item arrematado
        </Button>
        <Button variant="outline" onClick={() => setItemAberto("novo")} className="h-12 w-full px-5 text-base sm:w-auto">
          <Plus className="h-5 w-5" /> Cadastrar item
        </Button>
        <Button
          variant="outline"
          onClick={() => setDinheiro("")}
          disabled={participantes.length === 0}
          className="h-12 w-full border-emerald-300 px-5 text-base text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/50 dark:text-emerald-400 sm:w-auto"
        >
          <Coins className="h-5 w-5" /> Lançar saldo avulso
        </Button>
      </div>
      {participantes.length === 0 && (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          Para cobrar, inclua antes os participantes do leilão (mais embaixo, em “Participantes do leilão”).
        </p>
      )}

      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />

      {/* O caixa em números */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="col-span-2 rounded-2xl bg-blue-700 p-4 text-white sm:col-span-1">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-blue-100">
            <Wallet className="h-4 w-4" /> Caixa recebido
          </p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums">{formatIlnet(recebido)}</p>
          <p className="text-sm text-blue-100">
            {pagas.length} {pagas.length === 1 ? "item pago" : "itens pagos"}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/40 dark:bg-amber-950/30">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-400">
            <Hourglass className="h-4 w-4" /> Aguardando
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-900 dark:text-amber-200">
            {formatIlnet(aguardando)}
          </p>
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {pendentes.length} {pendentes.length === 1 ? "cobrança" : "cobranças"}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-500 dark:text-slate-400">
            <Users className="h-4 w-4" /> Nas carteiras
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-slate-800 dark:text-slate-100">
            {formatIlnet(nasCarteiras)}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {totalAdicionado > 0 ? <>com {formatIlnet(totalAdicionado)} adicionados</> : "somando todo mundo"}
          </p>
        </div>
      </div>

      {/* O telão: o item que está sendo leiloado, os lances e o arremate */}
      <section className="space-y-3 rounded-2xl border-2 border-blue-200 bg-blue-50/70 p-3 dark:border-blue-900/50 dark:bg-blue-950/20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold text-blue-900 dark:text-blue-100">
            <Tv className="h-5 w-5" /> Telão
          </h2>
          {linkDoTelao && (
            <div className="flex gap-2">
              <Button variant="outline" className="h-10 bg-white dark:bg-slate-900" onClick={() => window.open(linkDoTelao, "_blank")}>
                <Tv className="h-4 w-4" /> Abrir telão
              </Button>
              <Button variant="outline" className="h-10 bg-white dark:bg-slate-900" onClick={copiarLink}>
                {copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copiado ? "Copiado!" : "Copiar link"}
              </Button>
            </div>
          )}
        </div>
        {/* lance pelo celular: o leiloeiro liga e desliga (migration 177) */}
        <div
          className={cn(
            "flex items-center gap-3 rounded-xl border p-3",
            lanceNoCelular
              ? "border-emerald-200 bg-white dark:border-emerald-900/50 dark:bg-slate-900"
              : "border-slate-300 bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
          )}
        >
          <Smartphone className={cn("h-6 w-6 flex-shrink-0", lanceNoCelular ? "text-emerald-600" : "text-slate-400")} />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-slate-800 dark:text-slate-100">
              Lance pelo celular: {lanceNoCelular ? "ligado" : "desligado"}
            </span>
            <span className="block text-sm text-slate-500 dark:text-slate-400">
              {lanceNoCelular
                ? "Os participantes dão lance pela carteira, no celular."
                : "O celular só mostra o item e o maior lance. Você registra os lances aqui."}
            </span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={lanceNoCelular}
            aria-label={lanceNoCelular ? "Desligar o lance pelo celular" : "Ligar o lance pelo celular"}
            onClick={trocarLanceNoCelular}
            disabled={isPending}
            className={cn(
              "relative h-9 w-16 flex-shrink-0 rounded-full transition-colors disabled:opacity-60",
              lanceNoCelular ? "bg-emerald-600" : "bg-slate-400 dark:bg-slate-600"
            )}
          >
            <span
              className={cn(
                "absolute top-1 h-7 w-7 rounded-full bg-white shadow transition-all",
                lanceNoCelular ? "left-8" : "left-1"
              )}
            />
          </button>
        </div>

        {!itemNoTelao ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Abra o telão no computador ligado ao projetor ou à TV. Depois toque no botão{" "}
            <Tv className="inline h-4 w-4" /> de um item da lista: ele aparece no telão, com os lances, quem arrematou e a
            confirmação do pagamento.
          </p>
        ) : (
          <div className="rounded-xl bg-white p-3 dark:bg-slate-900">
            <p className="text-xs font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">No telão agora</p>
            <p className="break-words text-lg font-bold text-slate-900 dark:text-slate-50">{itemNoTelao.nome}</p>
            <p className="text-sm tabular-nums text-slate-500 dark:text-slate-400">
              Lance inicial {formatIlnet(itemNoTelao.lance_inicial)}
            </p>

            {arremateDoTelao ? (
              <p
                className={cn(
                  "mt-2 rounded-lg px-3 py-2 text-sm font-semibold",
                  arremateDoTelao.situacao === "paga"
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                )}
              >
                {arremateDoTelao.situacao === "paga" ? "Pago — " : "Arrematado, aguardando o pagamento — "}
                {nomeDe(arremateDoTelao.participante_id)} · {formatIlnet(Number(arremateDoTelao.valor))}
              </p>
            ) : maiorLance ? (
              <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-2xl font-extrabold tabular-nums text-blue-800 dark:text-blue-300">
                {formatIlnet(maiorLance.valor)}
                <span className="text-base font-semibold text-slate-700 dark:text-slate-200">
                  {nomeDe(maiorLance.participante_id)}
                </span>
              </p>
            ) : (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Nenhum lance ainda.</p>
            )}

            {!arremateDoTelao && lancesDoTelao.length > 1 && (
              <ul className="mt-2 divide-y divide-slate-100 text-sm dark:divide-slate-800">
                {lancesDoTelao.slice(1).map((l) => (
                  <li key={l.id} className="flex items-center gap-2 py-1">
                    <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-300">{nomeDe(l.participante_id)}</span>
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">{formatIlnet(l.valor)}</span>
                    <button
                      type="button"
                      onClick={() => apagarLance(l)}
                      disabled={isPending}
                      aria-label={`Apagar o lance de ${nomeDe(l.participante_id)}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              {!arremateDoTelao ? (
                <>
                  <Button
                    className="h-12 flex-1 bg-blue-700 text-base hover:bg-blue-800"
                    onClick={() => setLanceAberto(true)}
                    disabled={participantes.length === 0}
                  >
                    <Plus className="h-5 w-5" /> Lance
                  </Button>
                  <Button
                    className="h-12 flex-1 bg-emerald-600 text-base hover:bg-emerald-700"
                    onClick={() =>
                      setCobrar({
                        participante: maiorLance?.participante_id ?? "",
                        item: itemNoTelao,
                        valor: maiorLance?.valor,
                      })
                    }
                    disabled={participantes.length === 0}
                  >
                    <Gavel className="h-5 w-5" /> Arrematar
                  </Button>
                  {maiorLance && (
                    <Button
                      variant="outline"
                      className="h-12 px-3"
                      onClick={() => apagarLance(maiorLance)}
                      disabled={isPending}
                      aria-label="Apagar o último lance"
                    >
                      <X className="h-4 w-4" /> Lance
                    </Button>
                  )}
                </>
              ) : (
                proximo && (
                  <Button className="h-12 min-w-0 flex-1 bg-blue-700 text-base hover:bg-blue-800" onClick={() => telao(proximo.id)} disabled={isPending}>
                    <Tv className="h-5 w-5 flex-shrink-0" /> <span className="truncate">Próximo: {proximo.nome}</span>
                  </Button>
                )
              )}
              <Button variant="outline" className="h-12" onClick={() => telao(null)} disabled={isPending}>
                Tirar do telão
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* Esperando o participante pagar */}
      {pendentes.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">Aguardando pagamento no celular</h2>
          <ul className="space-y-2">
            {pendentes.map((c) => {
              const aberta = acao?.id === c.id;
              return (
                <li
                  key={c.id}
                  className="rounded-2xl border-2 border-amber-300 bg-white p-3 dark:border-amber-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 dark:text-slate-100">{nomeDe(c.participante_id)}</p>
                      <p className="break-words text-sm text-slate-600 dark:text-slate-300">
                        {c.item} · {horaDe(c.created_at)}
                      </p>
                    </div>
                    <p className="flex-shrink-0 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                      {formatIlnet(Number(c.valor))}
                    </p>
                  </div>
                  {aberta ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className="w-full text-sm text-slate-600 dark:text-slate-300">
                        {acao.tipo === "receber"
                          ? "Dar baixa aqui no caixa? O valor sai da carteira do participante."
                          : "Cancelar esta cobrança? Nada sai da carteira."}
                      </span>
                      <Button variant="outline" className="h-11 flex-1" onClick={() => setAcao(null)} disabled={isPending}>
                        Voltar
                      </Button>
                      <Button
                        className={cn("h-11 flex-[2]", acao.tipo === "cancelar" && "bg-red-600 hover:bg-red-700")}
                        onClick={() => executar(c, acao.tipo)}
                        disabled={isPending}
                      >
                        {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                        {acao.tipo === "receber" ? "Receber no caixa" : "Cancelar cobrança"}
                      </Button>
                    </div>
                  ) : (
                    <div className="mt-3 flex gap-2">
                      <Button
                        variant="outline"
                        className="h-10 flex-1"
                        onClick={() => setAcao({ id: c.id, tipo: "receber" })}
                      >
                        <Check className="h-4 w-4" /> Receber no caixa
                      </Button>
                      <Button
                        variant="outline"
                        className="h-10 border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                        onClick={() => setAcao({ id: c.id, tipo: "cancelar" })}
                      >
                        <X className="h-4 w-4" /> Cancelar
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Os itens do leilão, com o lance inicial */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">
            Itens do leilão
            {itens.length > 0 && (
              <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">
                {disponiveis.length} de {itens.length} {disponiveis.length === 1 ? "disponível" : "disponíveis"}
              </span>
            )}
          </h2>
          <Button variant="outline" className="h-10" onClick={() => setItemAberto("novo")}>
            <Plus className="h-4 w-4" /> Item
          </Button>
        </div>
        {itens.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center dark:border-slate-700 dark:bg-slate-900">
            <Package className="mx-auto h-8 w-8 text-blue-600" />
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Cadastre o que vai ser arrematado, cada item com o lance inicial. Na hora do leilão é só
              tocar em “Arrematar”.
            </p>
            <Button onClick={() => setItemAberto("novo")} className="mt-3 h-11">
              <Plus className="h-4 w-4" /> Cadastrar item
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
            {itens.map((it, i) => {
              const c = arremateDe.get(it.id);
              return (
                <li
                  key={it.id}
                  className={cn("flex items-center gap-3 px-3 py-2.5", it.id === prova.item_no_telao && "bg-blue-50 dark:bg-blue-950/30")}
                >
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-sm font-bold tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => setItemAberto(it)}
                    className="min-w-0 flex-1 text-left"
                    aria-label={`Corrigir ${it.nome}`}
                  >
                    <span className="block break-words font-semibold text-slate-800 dark:text-slate-100">
                      {it.nome}
                      {it.id === prova.item_no_telao && (
                        <span className="ml-2 rounded bg-blue-700 px-1.5 py-0.5 align-middle text-[10px] font-bold text-white">NO TELÃO</span>
                      )}
                    </span>
                    {!c ? (
                      <span className="block text-sm tabular-nums text-slate-500 dark:text-slate-400">
                        Lance inicial {formatIlnet(it.lance_inicial)}
                        {maiorDe(it.id) && <> · maior lance {formatIlnet(maiorDe(it.id)!.valor)}</>}
                      </span>
                    ) : c.situacao === "paga" ? (
                      <span className="block text-sm font-medium text-emerald-700 dark:text-emerald-400">
                        Vendido para {nomeDe(c.participante_id)} · {formatIlnet(Number(c.valor))}
                      </span>
                    ) : (
                      <span className="block text-sm font-medium text-amber-700 dark:text-amber-400">
                        {nomeDe(c.participante_id)} arrematou · {formatIlnet(Number(c.valor))} · aguardando
                      </span>
                    )}
                  </button>
                  {!c && it.id !== prova.item_no_telao && (
                    <Button
                      variant="outline"
                      onClick={() => telao(it.id)}
                      disabled={isPending}
                      aria-label={`Mostrar ${it.nome} no telão`}
                      className="h-11 flex-shrink-0 px-3"
                    >
                      <Tv className="h-4 w-4" />
                    </Button>
                  )}
                  {!c && (
                    <Button
                      onClick={() => {
                        const m = maiorDe(it.id);
                        setCobrar({ participante: m?.participante_id ?? "", item: it, valor: m?.valor });
                      }}
                      disabled={participantes.length === 0}
                      className="h-11 flex-shrink-0 bg-blue-700 px-3 hover:bg-blue-800"
                    >
                      <Gavel className="h-4 w-4" /> Arrematar
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Os participantes do leilão — cadastrados aqui, à parte da gincana */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">
            Participantes do leilão
            {participantes.length > 0 && (
              <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">{participantes.length}</span>
            )}
          </h2>
          <div className="flex flex-shrink-0 gap-2">
            {prova.telao_token && participantes.length > 0 && (
              <Button className="h-10" onClick={() => window.open(`/carteira/leilao/${prova.telao_token}/cartaz`, "_blank")}>
                <QrCode className="h-4 w-4" /> QR para todos
              </Button>
            )}
            <Button variant="outline" className="h-10" onClick={() => setIncluir(true)}>
              <UserPlus className="h-4 w-4" /> Incluir
            </Button>
          </div>
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          O leilão é uma brincadeira à parte da gincana: quem participa é cadastrado aqui. Toque no nome
          para cobrar um item dele. “QR para todos” serve para o telão: cada um escolhe o próprio nome, que
          fica preso ao celular. “QR”, ao lado do nome, abre a carteira só daquela pessoa.
        </p>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Cada um começa com <b className="tabular-nums text-slate-900 dark:text-slate-50">{formatIlnet(valorInicial)}</b>
          </p>
          <Button variant="outline" className="h-10" onClick={() => setMudarInicial(true)}>
            <Pencil className="h-4 w-4" /> Mudar
          </Button>
        </div>
        {participantes.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center dark:border-slate-700 dark:bg-slate-900">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Ninguém no leilão ainda. Cada participante ganha {formatIlnet(valorInicial)} de brincadeira na
              carteira do celular.
            </p>
            <Button onClick={() => setIncluir(true)} className="mt-3 h-11">
              <UserPlus className="h-4 w-4" /> Incluir participante
            </Button>
          </div>
        )}
        <ul
          className={cn(
            "divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900",
            participantes.length === 0 && "hidden"
          )}
        >
          {participantes.map((p) => {
            const { saldo, livre } = carteiraDe(p);
            return (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setCobrar({ participante: p.id, item: null })}
                  className="min-w-0 flex-1 text-left"
                  aria-label={`Cobrar item de ${p.nome}`}
                >
                  <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{p.nome}</span>
                  <span className="block text-sm tabular-nums text-slate-500 dark:text-slate-400">
                    Saldo {formatIlnet(saldo)}
                    {livre < saldo && <> · livre {formatIlnet(livre)}</>}
                  </span>
                  {p.aparelho && (
                    <span className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400">
                      <Smartphone className="h-3.5 w-3.5" /> entrou pelo celular
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setDinheiro(p.id)}
                  aria-label={`Lançar saldo avulso para ${p.nome}`}
                  className="flex h-11 flex-shrink-0 items-center gap-1 rounded-xl border border-emerald-200 px-3 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/50 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
                >
                  <Plus className="h-4 w-4" /> IL$
                </button>
                <button
                  type="button"
                  onClick={() => setCarteira(p)}
                  className="flex h-11 flex-shrink-0 items-center gap-1.5 rounded-xl border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-900/50 dark:text-blue-300 dark:hover:bg-blue-950/30"
                >
                  <QrCode className="h-4 w-4" /> QR
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* O caixa: o que já foi pago */}
      <section className="space-y-2">
        <h2 className="font-semibold text-slate-800 dark:text-slate-100">Caixa — itens pagos</h2>
        {pagas.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-5 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            Nenhum item pago ainda. Toque em “Cobrar item arrematado” quando o primeiro lote for vendido.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
            {pagas.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{c.item}</span>
                  <span className="block text-sm text-slate-500 dark:text-slate-400">
                    {nomeDe(c.participante_id)} · {horaDe(c.pago_em ?? c.created_at)} ·{" "}
                    {c.pago_pelo === "caixa" ? "recebido no caixa" : "pago pelo celular"}
                  </span>
                </span>
                <span className="flex-shrink-0 font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  + {formatIlnet(Number(c.valor))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* O dinheiro que o leiloeiro colocou nas carteiras */}
      {creditos.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">
            Dinheiro adicionado
            <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">{formatIlnet(totalAdicionado)}</span>
          </h2>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
            {creditos.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">
                    {nomeDe(c.participante_id)}
                  </span>
                  <span className="block text-sm text-slate-500 dark:text-slate-400">
                    {c.motivo ? <>{c.motivo} · </> : null}
                    {horaDe(c.created_at)}
                  </span>
                </span>
                <span className="flex-shrink-0 font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  + {formatIlnet(Number(c.valor))}
                </span>
                <button
                  type="button"
                  onClick={() => desfazer(c)}
                  disabled={isPending}
                  aria-label={`Desfazer ${formatIlnet(Number(c.valor))} de ${nomeDe(c.participante_id)}`}
                  className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ValorInicialDialog
        aberto={mudarInicial}
        provaId={prova.id}
        atual={valorInicial}
        participantes={participantes.length}
        minimo={Math.max(0, ...participantes.map((p) => centavos(valorInicial - carteiraDe(p).livre)))}
        onClose={() => setMudarInicial(false)}
        onFeito={atualizar}
      />
      <LanceDialog
        aberto={lanceAberto && !!itemNoTelao}
        item={itemNoTelao}
        maior={maiorLance}
        provaId={prova.id}
        participantes={participantes}
        livreDe={livreDe}
        nomeDe={nomeDe}
        onClose={() => setLanceAberto(false)}
        onFeito={atualizar}
      />
      <DinheiroDialog
        aberto={dinheiro !== null}
        participanteInicial={dinheiro ?? ""}
        provaId={prova.id}
        participantes={participantes}
        saldoDe={(p) => carteiraDe(p).saldo}
        onClose={() => setDinheiro(null)}
        onFeito={atualizar}
      />
      <CobrarDialog
        aberto={cobrar !== null}
        participanteInicial={cobrar?.participante ?? ""}
        itemFixo={cobrar?.item ?? null}
        valorSugerido={cobrar?.valor ?? null}
        disponiveis={disponiveis}
        provaId={prova.id}
        participantes={participantes}
        livreDe={livreDe}
        onClose={() => setCobrar(null)}
        onFeito={atualizar}
      />
      <ItemDialog
        aberto={itemAberto !== null}
        item={itemAberto === "novo" ? null : itemAberto}
        arrematado={itemAberto !== null && itemAberto !== "novo" && arremateDe.has(itemAberto.id)}
        provaId={prova.id}
        proximoNumero={itens.length + 1}
        onClose={() => setItemAberto(null)}
        onFeito={atualizar}
      />
      <NovoParticipanteDialog
        aberto={incluir}
        gincanaId={prova.gincana_id}
        provaId={prova.id}
        onClose={() => setIncluir(false)}
        onFeito={atualizar}
      />
      <CarteiraDialog
        participante={carteira}
        podeTirar={!!carteira && !cobrancas.some((c) => c.participante_id === carteira.id && c.situacao !== "cancelada")}
        rodape={carteira ? `Saldo neste leilão: ${formatIlnet(carteiraDe(carteira).saldo)}` : undefined}
        onClose={() => setCarteira(null)}
        onFeito={atualizar}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// COBRAR ITEM — o item, quem arrematou e o valor, uma pergunta por vez
// ─────────────────────────────────────────────────────────────────────────────
// O item sai da lista do leilão (com o lance inicial já no valor) ou, se não
// estava cadastrado, é escrito na hora ("Outro item").

const OUTRO = "outro";

type CampoCobrar = "itemId" | "item" | "participante" | "valor";
type DadosCobrar = Record<CampoCobrar, string>;

function CobrarDialog({
  aberto,
  participanteInicial,
  itemFixo,
  valorSugerido,
  disponiveis,
  provaId,
  participantes,
  livreDe,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  participanteInicial: string;
  /** Abriu tocando em "Arrematar" num item: ele já vem escolhido. */
  itemFixo: GincanaItem | null;
  /** O maior lance do item, quando o arremate sai do telão. */
  valorSugerido: number | null;
  disponiveis: GincanaItem[];
  provaId: string;
  participantes: GincanaParticipante[];
  livreDe: (p: GincanaParticipante) => number;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<DadosCobrar>({ itemId: "", item: "", participante: "", valor: "" });
  const [comecouCom, setComecouCom] = useState("");
  // a lista do momento em que abriu: o item escolhido não some se outro celular atualizar
  const [lista, setLista] = useState<GincanaItem[]>([]);

  useEffect(() => {
    if (!aberto) return;
    const temLista = !itemFixo && disponiveis.length > 0;
    setLista(itemFixo ? [itemFixo] : disponiveis);
    setDados({
      itemId: itemFixo ? itemFixo.id : temLista ? "" : OUTRO,
      item: "",
      participante: participanteInicial,
      valor: valorSugerido
        ? paraCampo(valorSugerido)
        : itemFixo && itemFixo.lance_inicial > 0
          ? paraCampo(itemFixo.lance_inicial)
          : "",
    });
    setComecouCom(participanteInicial);
    setErro(null);
    // abrir o diálogo é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const escolhido = participantes.find((p) => p.id === dados.participante) ?? null;
  const itemEscolhido = dados.itemId && dados.itemId !== OUTRO ? lista.find((i) => i.id === dados.itemId) ?? null : null;
  const travado = !!itemFixo;

  function mudar(campo: CampoCobrar, v: string) {
    setDados((d) => {
      // o item digitado sai em CAIXA ALTA
      const novo = { ...d, [campo]: campo === "item" ? v.toLocaleUpperCase("pt-BR") : v };
      // trocou o item: o valor começa no lance inicial dele
      if (campo === "itemId" && v !== d.itemId) {
        const it = lista.find((i) => i.id === v);
        novo.valor = it && it.lance_inicial > 0 ? paraCampo(it.lance_inicial) : "";
      }
      return novo;
    });
  }

  const passosDef = useMemo<PassoDef<CampoCobrar>[]>(
    () => [
      {
        campo: "itemId",
        secao: "Arremate",
        pergunta: "Qual item foi arrematado?",
        tipo: "especial",
        obrigatorio: true,
        quando: () => !travado && lista.length > 0,
        mostrar: (v) => (v === OUTRO ? "Outro item (fora da lista)" : lista.find((i) => i.id === v)?.nome ?? ""),
        especial: (valor, mudarV, avancar) => (
          <div className="space-y-2">
            {lista.map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => {
                  mudarV(it.id);
                  setTimeout(avancar, 120);
                }}
                className={cn(
                  "flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors",
                  valor === it.id
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                )}
              >
                <span className="min-w-0 break-words font-semibold">{it.nome}</span>
                <span
                  className={cn(
                    "flex-shrink-0 text-xs tabular-nums",
                    valor === it.id ? "text-blue-100" : "text-slate-500 dark:text-slate-400"
                  )}
                >
                  lance inicial {formatIlnet(it.lance_inicial)}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                mudarV(OUTRO);
                setTimeout(avancar, 120);
              }}
              className={cn(
                "min-h-[48px] w-full rounded-xl border border-dashed px-3 py-2 text-left text-sm font-semibold transition-colors",
                valor === OUTRO
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300"
              )}
            >
              Outro item (fora da lista)
            </button>
          </div>
        ),
      },
      {
        campo: "item",
        secao: "Arremate",
        pergunta: "Qual foi o item?",
        tipo: "texto",
        maiusculo: true,
        obrigatorio: true,
        placeholder: "ex: Cesta de chocolate",
        quando: (d) => d.itemId === OUTRO,
      },
      {
        campo: "participante",
        secao: "Arremate",
        pergunta: "Quem arrematou?",
        tipo: "especial",
        obrigatorio: true,
        mostrar: (v) => participantes.find((p) => p.id === v)?.nome ?? "",
        especial: (valor, mudarV, avancar) => (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {participantes.map((p) => {
              const livre = livreDe(p);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    mudarV(p.id);
                    setTimeout(avancar, 120);
                  }}
                  className={cn(
                    "min-h-[52px] rounded-xl border px-3 py-2 text-left transition-colors",
                    valor === p.id
                      ? "border-blue-600 bg-blue-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  )}
                >
                  <span className="block truncate font-semibold">{p.nome}</span>
                  <span className={cn("block text-xs tabular-nums", valor === p.id ? "text-blue-100" : "text-slate-500 dark:text-slate-400")}>
                    pode gastar {formatIlnet(livre)}
                  </span>
                </button>
              );
            })}
          </div>
        ),
      },
      {
        campo: "valor",
        secao: "Arremate",
        pergunta: "Por quanto arrematou?",
        tipo: "dinheiro",
    mostrar: (v) => `IL$ ${v}`,
        obrigatorio: true,
      },
    ],
    [participantes, livreDe, lista, travado]
  );

  // veio do maior lance (item, quem e quanto): abre direto na conferência
  const fluxo = usePassoAPasso(passosDef, dados, aberto, !!itemFixo && !!participanteInicial && !!valorSugerido);
  const { passo, passos, idx } = fluxo;

  const valor = parseMoney(dados.valor);
  const livre = escolhido ? livreDe(escolhido) : 0;
  const passou = !!escolhido && valor > livre;
  const minimo = itemEscolhido?.lance_inicial ?? 0;
  const abaixo = !!itemEscolhido && valor > 0 && valor < minimo;
  const nomeDoItem = itemEscolhido ? itemEscolhido.nome : dados.item.trim();

  function salvar() {
    setErro(null);
    if (!nomeDoItem || !escolhido || valor <= 0) {
      setErro("Preencha o item, quem arrematou e o valor.");
      return;
    }
    startTransition(async () => {
      const falha = actionError(
        await cobrarItem({
          provaId,
          participanteId: escolhido.id,
          itemId: itemEscolhido?.id ?? null,
          item: nomeDoItem,
          valor,
        })
      );
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  const avisoDoValor = (
    <div className="space-y-1">
      {itemEscolhido && (
        <p className={cn("text-sm font-semibold", abaixo ? "text-red-600 dark:text-red-400" : "text-slate-600 dark:text-slate-300")}>
          Lance inicial {formatIlnet(minimo)}
          {abaixo && " — o lance não pode ficar abaixo dele"}
        </p>
      )}
      {escolhido && (
        <p className={cn("text-sm font-semibold", passou ? "text-red-600 dark:text-red-400" : "text-slate-600 dark:text-slate-300")}>
          {escolhido.nome} pode gastar até {formatIlnet(livre)}
          {passou && " — o lance passou do que ele tem"}
        </p>
      )}
    </div>
  );

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
              <Gavel className="h-4 w-4" />
            </span>
            <span className="min-w-0 truncate">
              {fluxo.naRevisao ? "Conferir a cobrança" : travado ? `Arrematar: ${itemFixo?.nome}` : "Cobrar item arrematado"}
            </span>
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
            extra={
              passo.campo === "valor" ? (
                avisoDoValor
              ) : passo.campo === "participante" && travado && itemFixo ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {itemFixo.nome} · lance inicial {formatIlnet(itemFixo.lance_inicial)}
                </p>
              ) : (passo.campo === "itemId" || passo.campo === "item") && comecouCom && escolhido ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">Arrematado por {escolhido.nome}</p>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            {travado && itemFixo && (
              <p className="rounded-xl bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800 dark:bg-blue-950/30 dark:text-blue-200">
                Item: {itemFixo.nome}
              </p>
            )}
            <RevisaoDosPassos
              passos={passos}
              dados={dados}
              onEditar={fluxo.editar}
              avisoEmBranco="Toque em qualquer item para corrigir."
            />
            {(passou || abaixo) && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                {abaixo
                  ? `O lance não pode ficar abaixo do lance inicial de ${formatIlnet(minimo)}.`
                  : `${escolhido?.nome} só pode gastar ${formatIlnet(livre)}.`}
              </p>
            )}
            {erro && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                {erro}
              </p>
            )}
            <p className="text-sm text-slate-500 dark:text-slate-400">
              A cobrança aparece no celular de quem arrematou, para ele pagar.
            </p>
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
                disabled={isPending || fluxo.faltando.length > 0 || passou || abaixo}
                className={cn(FOOTER_SUBMIT, "h-11 bg-blue-700 hover:bg-blue-800 sm:h-10")}
              >
                {isPending ? "Cobrando..." : `Cobrar ${valor > 0 ? formatIlnet(valor) : ""}`}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ITEM DO LEILÃO — o nome e o lance inicial. Cadastrado um, já pede o próximo.
// ─────────────────────────────────────────────────────────────────────────────

type CampoItem = "nome" | "lance";
type DadosItem = Record<CampoItem, string>;

const PASSOS_ITEM: PassoDef<CampoItem>[] = [
  {
    campo: "nome",
    secao: "Item do leilão",
    pergunta: "O que vai ser arrematado?",
    tipo: "texto",
    maiusculo: true,
    obrigatorio: true,
    placeholder: "ex: Cesta de chocolate",
  },
  {
    campo: "lance",
    secao: "Item do leilão",
    pergunta: "Qual o lance inicial?",
    tipo: "dinheiro",
    mostrar: (v) => `IL$ ${v}`,
    obrigatorio: true,
    dica: "O arremate não pode sair por menos do que isso. Sem lance mínimo? Deixe 0,00.",
  },
];

function ItemDialog({
  aberto,
  item,
  arrematado,
  provaId,
  proximoNumero,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  /** null = item novo */
  item: GincanaItem | null;
  arrematado: boolean;
  provaId: string;
  proximoNumero: number;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [dados, setDados] = useState<DadosItem>({ nome: "", lance: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados(item ? { nome: item.nome, lance: paraCampo(item.lance_inicial) } : { nome: "", lance: "" });
    setErro(null);
    setAviso(null);
    // abrir o diálogo é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const fluxo = usePassoAPasso(PASSOS_ITEM, dados, aberto, !!item);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    const lance = dados.lance.trim() ? parseMoney(dados.lance) : 0;
    startTransition(async () => {
      const falha = actionError(
        await salvarItem({ id: item?.id, provaId, nome: dados.nome, lanceInicial: lance })
      );
      if (falha) {
        setErro(falha);
        return;
      }
      await onFeito();
      if (item) {
        onClose();
        return;
      }
      // cadastrado: já fica pronto para o próximo
      setAviso(`Item ${proximoNumero} cadastrado: ${dados.nome.trim()}. Cadastre o próximo ou feche.`);
      setDados({ nome: "", lance: "" });
      fluxo.irPara("nome");
    });
  }

  function tirar() {
    if (!item) return;
    if (!confirm(`Tirar "${item.nome}" do leilão?`)) return;
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await apagarItem(item.id));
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
              {item ? <Pencil className="h-4 w-4" /> : <Package className="h-4 w-4" />}
            </span>
            {item ? "Corrigir item" : `Cadastrar item ${proximoNumero}`}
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
            onMudar={(v) => setDados((d) => ({ ...d, [passo.campo]: passo.campo === "nome" ? v.toLocaleUpperCase("pt-BR") : v }))}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos passos={passos} dados={dados} onEditar={fluxo.editar} avisoEmBranco="Toque para corrigir." />
            {arrematado && (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                Este item já foi arrematado: mudar o lance inicial não muda a cobrança.
              </p>
            )}
            <AvisoDeErro erro={erro} />
            <DialogFooter className={STICKY_FOOTER}>
              <Button
                type="button"
                variant="outline"
                onClick={item ? onClose : fluxo.voltar}
                disabled={isPending}
                className={cn(FOOTER_CANCEL, "h-11 sm:h-10")}
              >
                {item ? "Fechar" : "Voltar"}
              </Button>
              <Button
                type="button"
                onClick={salvar}
                disabled={isPending || fluxo.faltando.length > 0}
                className={cn(FOOTER_SUBMIT, "h-11 sm:h-10")}
              >
                {isPending ? "Salvando..." : item ? "Salvar" : "Cadastrar"}
              </Button>
            </DialogFooter>
            {item && !arrematado && (
              <button
                type="button"
                onClick={tirar}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 text-sm text-red-600 underline-offset-2 hover:underline dark:text-red-400"
              >
                <Trash2 className="h-4 w-4" /> Tirar este item do leilão
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ADICIONAR DINHEIRO — o leiloeiro coloca mais dinheiro de brincadeira na
// carteira de um participante. Entra na hora no celular dele.
// ─────────────────────────────────────────────────────────────────────────────

/** O prêmio de quem se destaca numa prova; dá para trocar na hora. */
const SALDO_AVULSO_PADRAO = 50;

/** "participante" guarda os ids dos escolhidos, separados por vírgula. */
type CampoDinheiro = "participante" | "valor" | "motivo";
type DadosDinheiro = Record<CampoDinheiro, string>;

function DinheiroDialog({
  aberto,
  participanteInicial,
  provaId,
  participantes,
  saldoDe,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  participanteInicial: string;
  provaId: string;
  participantes: GincanaParticipante[];
  saldoDe: (p: GincanaParticipante) => number;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<DadosDinheiro>({ participante: "", valor: "", motivo: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados({ participante: participanteInicial, valor: paraCampo(SALDO_AVULSO_PADRAO), motivo: "" });
    setErro(null);
    // abrir o diálogo é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const escolhidos = participantes.filter((p) => dados.participante.split(",").includes(p.id));
  const travado = !!participanteInicial;

  const passosDef = useMemo<PassoDef<CampoDinheiro>[]>(
    () => [
      {
        campo: "participante",
        secao: "Dinheiro",
        pergunta: "Quem ganhou? Pode marcar mais de um.",
        tipo: "especial",
        obrigatorio: true,
        quando: () => !travado,
        mostrar: (v) => {
          const ids = v.split(",");
          return participantes.filter((p) => ids.includes(p.id)).map((p) => p.nome).join(", ");
        },
        especial: (valor, mudarV) => {
          const ids = valor ? valor.split(",") : [];
          const emOrdem = [...participantes].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
          return (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {emOrdem.map((p) => {
                const marcado = ids.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={marcado}
                    onClick={() => mudarV((marcado ? ids.filter((i) => i !== p.id) : [...ids, p.id]).join(","))}
                    className={cn(
                      "flex min-h-[52px] items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors",
                      marcado
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{p.nome}</span>
                      <span className={cn("block text-xs tabular-nums", marcado ? "text-emerald-100" : "text-slate-500 dark:text-slate-400")}>
                        saldo {formatIlnet(saldoDe(p))}
                      </span>
                    </span>
                    {marcado && <Check className="h-5 w-5 flex-shrink-0" />}
                  </button>
                );
              })}
            </div>
          );
        },
      },
      {
        campo: "valor",
        secao: "Dinheiro",
        pergunta: "Quanto cada um ganha?",
        tipo: "dinheiro",
    mostrar: (v) => `IL$ ${v}`,
        obrigatorio: true,
      },
      {
        campo: "motivo",
        secao: "Dinheiro",
        pergunta: "Em qual prova se destacou? (opcional)",
        tipo: "texto",
        maiusculo: true,
        placeholder: "ex: Corrida do bambolê",
        dica: "Aparece na carteira do participante. Pode deixar em branco.",
      },
    ],
    [participantes, saldoDe, travado]
  );

  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;
  const valor = parseMoney(dados.valor);

  function salvar() {
    setErro(null);
    if (escolhidos.length === 0 || valor <= 0) {
      setErro("Escolha quem ganhou e o valor.");
      return;
    }
    startTransition(async () => {
      const falha = actionError(
        await adicionarDinheiro({ provaId, participanteIds: escolhidos.map((p) => p.id), valor, motivo: dados.motivo })
      );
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
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400">
              <Coins className="h-4 w-4" />
            </span>
            <span className="min-w-0 truncate">
              {fluxo.naRevisao
                ? "Conferir"
                : travado && escolhidos[0]
                  ? `Saldo avulso: ${escolhidos[0].nome}`
                  : "Lançar saldo avulso"}
            </span>
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) =>
              setDados((d) => ({ ...d, [passo.campo]: passo.campo === "motivo" ? v.toLocaleUpperCase("pt-BR") : v }))
            }
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
            extra={
              passo.campo === "participante" ? (
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  {escolhidos.length === 0
                    ? "Ninguém marcado ainda."
                    : `${escolhidos.length} ${escolhidos.length === 1 ? "marcado" : "marcados"}`}
                </p>
              ) : passo.campo === "valor" && escolhidos.length === 1 ? (
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  {escolhidos[0].nome} tem {formatIlnet(saldoDe(escolhidos[0]))}
                  {valor > 0 && <> — vai ficar com {formatIlnet(saldoDe(escolhidos[0]) + valor)}</>}
                </p>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            {travado && escolhidos[0] && (
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
                Para: {escolhidos[0].nome}
              </p>
            )}
            <RevisaoDosPassos
              passos={passos}
              dados={dados}
              onEditar={fluxo.editar}
              avisoEmBranco="Toque em qualquer item para corrigir."
            />
            {escolhidos.length === 1 && valor > 0 && (
              <p className="text-sm text-slate-600 dark:text-slate-300">
                A carteira de {escolhidos[0].nome} vai de {formatIlnet(saldoDe(escolhidos[0]))} para{" "}
                <b>{formatIlnet(saldoDe(escolhidos[0]) + valor)}</b>. Aparece na hora no celular.
              </p>
            )}
            {escolhidos.length > 1 && valor > 0 && (
              <p className="text-sm text-slate-600 dark:text-slate-300">
                <b>{formatIlnet(valor)}</b> para cada um dos {escolhidos.length} participantes. Aparece na hora no celular deles.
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
                disabled={isPending || fluxo.faltando.length > 0}
                className={cn(FOOTER_SUBMIT, "h-11 bg-emerald-600 hover:bg-emerald-700 sm:h-10")}
              >
                {isPending
                  ? "Lançando..."
                  : `Lançar ${valor > 0 ? formatIlnet(valor) : ""}${escolhidos.length > 1 ? " para cada" : ""}`}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LANCE — quem deu e quanto, no item que está no telão (migration 170)
// ─────────────────────────────────────────────────────────────────────────────

type CampoLance = "participante" | "valor";
type DadosLance = Record<CampoLance, string>;

function LanceDialog({
  aberto,
  item,
  maior,
  provaId,
  participantes,
  livreDe,
  nomeDe,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  item: GincanaItem | null;
  maior: GincanaLance | null;
  provaId: string;
  participantes: GincanaParticipante[];
  livreDe: (p: GincanaParticipante) => number;
  nomeDe: (id: string) => string;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<DadosLance>({ participante: "", valor: "" });

  useEffect(() => {
    if (!aberto) return;
    // sem lance ainda, o valor já começa no lance inicial
    setDados({ participante: "", valor: !maior && item && item.lance_inicial > 0 ? paraCampo(item.lance_inicial) : "" });
    setErro(null);
    // abrir o diálogo é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const escolhido = participantes.find((p) => p.id === dados.participante) ?? null;

  const passosDef = useMemo<PassoDef<CampoLance>[]>(
    () => [
      {
        campo: "participante",
        secao: "Lance",
        pergunta: "Quem deu o lance?",
        tipo: "especial",
        obrigatorio: true,
        mostrar: (v) => participantes.find((p) => p.id === v)?.nome ?? "",
        especial: (valor, mudarV, avancar) => (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {participantes.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  mudarV(p.id);
                  setTimeout(avancar, 120);
                }}
                className={cn(
                  "min-h-[52px] rounded-xl border px-3 py-2 text-left transition-colors",
                  valor === p.id
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                )}
              >
                <span className="block truncate font-semibold">{p.nome}</span>
                <span className={cn("block text-xs tabular-nums", valor === p.id ? "text-blue-100" : "text-slate-500 dark:text-slate-400")}>
                  pode gastar {formatIlnet(livreDe(p))}
                </span>
              </button>
            ))}
          </div>
        ),
      },
      {
        campo: "valor",
        secao: "Lance",
        pergunta: "Qual foi o lance?",
        tipo: "dinheiro",
        mostrar: (v) => `IL$ ${v}`,
        obrigatorio: true,
      },
    ],
    [participantes, livreDe]
  );

  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  const valor = parseMoney(dados.valor);
  const minimo = item?.lance_inicial ?? 0;
  const baixo = valor > 0 && (maior ? valor <= maior.valor : valor < minimo);
  const livre = escolhido ? livreDe(escolhido) : 0;
  const passou = !!escolhido && valor > livre;

  function salvar() {
    setErro(null);
    if (!item || !escolhido || valor <= 0) {
      setErro("Escolha quem deu o lance e o valor.");
      return;
    }
    startTransition(async () => {
      const falha = actionError(await darLance({ provaId, itemId: item.id, participanteId: escolhido.id, valor }));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  const avisoDoValor = (
    <div className="space-y-1">
      <p className={cn("text-sm font-semibold", baixo ? "text-red-600 dark:text-red-400" : "text-slate-600 dark:text-slate-300")}>
        {maior
          ? `Maior lance: ${formatIlnet(maior.valor)} (${nomeDe(maior.participante_id)}) — o novo tem de passar dele`
          : `Lance inicial: ${formatIlnet(minimo)}`}
      </p>
      {escolhido && (
        <p className={cn("text-sm font-semibold", passou ? "text-red-600 dark:text-red-400" : "text-slate-600 dark:text-slate-300")}>
          {escolhido.nome} pode gastar até {formatIlnet(livre)}
          {passou && " — o lance passou do que ele tem"}
        </p>
      )}
    </div>
  );

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
              <Gavel className="h-4 w-4" />
            </span>
            <span className="min-w-0 truncate">{fluxo.naRevisao ? "Conferir o lance" : `Lance: ${item?.nome ?? ""}`}</span>
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) => setDados((d) => ({ ...d, [passo.campo]: v }))}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
            extra={passo.campo === "valor" ? avisoDoValor : undefined}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos
              passos={passos}
              dados={dados}
              onEditar={fluxo.editar}
              avisoEmBranco="Toque em qualquer item para corrigir."
            />
            {(baixo || passou) && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                {baixo
                  ? maior
                    ? `O lance tem de passar de ${formatIlnet(maior.valor)}.`
                    : `O lance não pode ficar abaixo do lance inicial de ${formatIlnet(minimo)}.`
                  : `${escolhido?.nome} só pode gastar ${formatIlnet(livre)}.`}
              </p>
            )}
            <AvisoDeErro erro={erro} />
            <p className="text-sm text-slate-500 dark:text-slate-400">O lance aparece na hora no telão.</p>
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
                disabled={isPending || fluxo.faltando.length > 0 || baixo || passou}
                className={cn(FOOTER_SUBMIT, "h-11 bg-blue-700 hover:bg-blue-800 sm:h-10")}
              >
                {isPending ? "Anotando..." : `Anotar lance ${valor > 0 ? formatIlnet(valor) : ""}`}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// VALOR INICIAL — com quanto cada participante começa; vale para todos
// ─────────────────────────────────────────────────────────────────────────────

type CampoInicial = "valor";

function ValorInicialDialog({
  aberto,
  provaId,
  atual,
  participantes,
  minimo,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  provaId: string;
  atual: number;
  participantes: number;
  /** O menor valor possível: ninguém pode ficar com a carteira negativa. */
  minimo: number;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<CampoInicial, string>>({ valor: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados({ valor: paraCampo(atual) });
    setErro(null);
    // abrir o diálogo é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const passosDef = useMemo<PassoDef<CampoInicial>[]>(
    () => [
      {
        campo: "valor",
        secao: "Leilão",
        pergunta: "Com quanto cada participante começa?",
        tipo: "dinheiro",
        mostrar: (v) => `IL$ ${v}`,
        obrigatorio: true,
      },
    ],
    []
  );
  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;
  const valor = parseMoney(dados.valor);
  const abaixo = valor < minimo;
  const diferenca = centavos(valor - atual);

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await mudarValorInicial(provaId, valor));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  const aviso = (
    <div className="space-y-1">
      <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
        Hoje: {formatIlnet(atual)}. Vale para a carteira de {participantes === 1 ? "1 participante" : `todos os ${participantes} participantes`}, na hora.
      </p>
      {minimo > 0 && (
        <p className={cn("text-sm font-semibold", abaixo ? "text-red-600 dark:text-red-400" : "text-slate-500 dark:text-slate-400")}>
          Não pode ficar abaixo de {formatIlnet(minimo)} — tem participante que já gastou isso.
        </p>
      )}
    </div>
  );

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
              <Wallet className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Conferir" : "Valor inicial do leilão"}
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) => setDados({ valor: v })}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
            extra={aviso}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos passos={passos} dados={dados} onEditar={fluxo.editar} avisoEmBranco="Toque para corrigir." />
            {abaixo ? (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                Não pode ficar abaixo de {formatIlnet(minimo)}.
              </p>
            ) : (
              diferenca !== 0 && (
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  A carteira de cada um {diferenca > 0 ? "ganha" : "perde"} <b>{formatIlnet(Math.abs(diferenca))}</b>. Aparece na
                  hora no celular deles.
                </p>
              )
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
                disabled={isPending || abaixo || diferenca === 0}
                className={cn(FOOTER_SUBMIT, "h-11 bg-blue-700 hover:bg-blue-800 sm:h-10")}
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
