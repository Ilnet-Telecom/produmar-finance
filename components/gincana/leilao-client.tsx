"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import {
  ArrowLeft,
  Check,
  Copy,
  Gavel,
  Hourglass,
  Loader2,
  Plus,
  QrCode,
  Share2,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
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
import { cn, formatBRL, parseMoney } from "@/lib/utils";
import {
  adicionarParticipante,
  apagarGincana,
  cancelarCobranca,
  cobrarItem,
  estadoDaGincana,
  receberNoCaixa,
  removerParticipante,
  type EstadoDaGincana,
} from "@/app/(app)/gincana/actions";
import type { GincanaCobranca, GincanaParticipante } from "@/lib/types";

// ─────────────────────────────────────────────────────────────────────────────
// O CAIXA DO LEILOEIRO (migration 164)
// ─────────────────────────────────────────────────────────────────────────────
// "Cobrar item" lança o arremate: o item, quem arrematou e o valor. A cobrança
// aparece no celular do participante, que paga pela carteira. Esta tela se
// atualiza sozinha a cada poucos segundos: o que foi pago sai de "Aguardando"
// e entra no caixa. Celular sem bateria? "Receber no caixa" dá a baixa daqui.
// ─────────────────────────────────────────────────────────────────────────────

const INTERVALO_MS = 3000;

function horaDe(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function linkDaCarteira(token: string): string {
  return `${window.location.origin}/carteira/${token}`;
}

export function LeilaoClient({ inicial }: { inicial: EstadoDaGincana }) {
  const router = useRouter();
  const [estado, setEstado] = useState<EstadoDaGincana>(inicial);
  const [semRede, setSemRede] = useState(false);
  const [cobrar, setCobrar] = useState<string | null>(null); // id do participante já escolhido, ou ""
  const [novoParticipante, setNovoParticipante] = useState(false);
  const [carteira, setCarteira] = useState<GincanaParticipante | null>(null);
  const [acao, setAcao] = useState<{ id: string; tipo: "receber" | "cancelar" } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const ocupado = useRef(false);
  const gincanaId = inicial.gincana.id;

  const atualizar = useCallback(async () => {
    if (ocupado.current) return;
    ocupado.current = true;
    try {
      const r = await estadoDaGincana(gincanaId);
      if (r && !("error" in r)) {
        setEstado(r);
        setSemRede(false);
      } else setSemRede(true);
    } catch {
      setSemRede(true);
    } finally {
      ocupado.current = false;
    }
  }, [gincanaId]);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") atualizar();
    }, INTERVALO_MS);
    const aoVoltar = () => document.visibilityState === "visible" && atualizar();
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [atualizar]);

  const { gincana, participantes, cobrancas } = estado;
  const nomeDe = useMemo(() => {
    const m = new Map(participantes.map((p) => [p.id, p.nome]));
    return (id: string) => m.get(id) ?? "—";
  }, [participantes]);

  const pendentes = cobrancas.filter((c) => c.situacao === "pendente");
  const pagas = cobrancas.filter((c) => c.situacao === "paga");
  const recebido = pagas.reduce((s, c) => s + Number(c.valor), 0);
  const aguardando = pendentes.reduce((s, c) => s + Number(c.valor), 0);
  const nasCarteiras = participantes.reduce((s, p) => s + Number(p.saldo), 0);

  /** O que cada um ainda pode gastar: o saldo menos o já cobrado e não pago. */
  const livreDe = useMemo(() => {
    const cobrado = new Map<string, number>();
    for (const c of pendentes)
      cobrado.set(c.participante_id, (cobrado.get(c.participante_id) ?? 0) + Number(c.valor));
    return (p: GincanaParticipante) => Math.round((Number(p.saldo) - (cobrado.get(p.id) ?? 0)) * 100) / 100;
  }, [pendentes]);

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

  function apagarTudo() {
    if (
      !confirm(
        `Apagar a gincana "${gincana.nome}" inteira? Somem os participantes, as carteiras e o caixa. Não tem volta.`
      )
    )
      return;
    startTransition(async () => {
      const falha = actionError(await apagarGincana(gincana.id));
      if (falha) {
        setErro(falha);
        return;
      }
      router.push("/gincana");
    });
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-10 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Link
            href="/gincana"
            className="mb-1 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700 dark:text-slate-400"
          >
            <ArrowLeft className="h-4 w-4" /> Gincanas
          </Link>
          <h1 className="truncate text-xl font-medium text-produmar-800 dark:text-slate-100">{gincana.nome}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {participantes.length} {participantes.length === 1 ? "participante" : "participantes"} ·{" "}
            {formatBRL(Number(gincana.valor_inicial))} cada
          </p>
        </div>
        <Button
          onClick={() => setCobrar("")}
          disabled={participantes.length === 0}
          className="h-12 bg-fuchsia-700 px-5 text-base hover:bg-fuchsia-800"
        >
          <Gavel className="h-5 w-5" /> Cobrar item arrematado
        </Button>
      </div>

      {semRede && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-400">
          Sem conexão agora — a tela pode estar desatualizada.
        </p>
      )}
      {erro && (
        <p className="flex items-start justify-between gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
          <span>{erro}</span>
          <button type="button" onClick={() => setErro(null)} aria-label="Fechar aviso">
            <X className="h-4 w-4" />
          </button>
        </p>
      )}

      {/* O caixa em números */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="col-span-2 rounded-2xl bg-fuchsia-700 p-4 text-white sm:col-span-1">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-fuchsia-100">
            <Wallet className="h-4 w-4" /> Caixa recebido
          </p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums">{formatBRL(recebido)}</p>
          <p className="text-sm text-fuchsia-100">
            {pagas.length} {pagas.length === 1 ? "item pago" : "itens pagos"}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/40 dark:bg-amber-950/30">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-400">
            <Hourglass className="h-4 w-4" /> Aguardando
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-900 dark:text-amber-200">
            {formatBRL(aguardando)}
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
            {formatBRL(nasCarteiras)}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">somando todo mundo</p>
        </div>
      </div>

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
                      {formatBRL(Number(c.valor))}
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
                        className={cn(
                          "h-11 flex-[2]",
                          acao.tipo === "cancelar" && "bg-red-600 hover:bg-red-700"
                        )}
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

      {/* Participantes e as carteiras */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-800 dark:text-slate-100">Participantes</h2>
          <Button variant="outline" className="h-10" onClick={() => setNovoParticipante(true)}>
            <UserPlus className="h-4 w-4" /> Incluir
          </Button>
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Toque no QR de cada um para ele abrir a carteira no celular (é só apontar a câmera).
        </p>
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
          {participantes.map((p) => {
            const livre = livreDe(p);
            return (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setCobrar(p.id)}
                  className="min-w-0 flex-1 text-left"
                  aria-label={`Cobrar item de ${p.nome}`}
                >
                  <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{p.nome}</span>
                  <span className="block text-sm tabular-nums text-slate-500 dark:text-slate-400">
                    Saldo {formatBRL(Number(p.saldo))}
                    {livre < Number(p.saldo) && <> · livre {formatBRL(livre)}</>}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setCarteira(p)}
                  className="flex h-11 flex-shrink-0 items-center gap-1.5 rounded-xl border border-fuchsia-200 px-3 text-sm font-semibold text-fuchsia-700 hover:bg-fuchsia-50 dark:border-fuchsia-900/50 dark:text-fuchsia-300 dark:hover:bg-fuchsia-950/30"
                >
                  <QrCode className="h-4 w-4" /> Carteira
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
                  + {formatBRL(Number(c.valor))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="pt-4">
        <button
          type="button"
          onClick={apagarTudo}
          disabled={isPending}
          className="inline-flex items-center gap-1.5 text-sm text-red-600 underline-offset-2 hover:underline dark:text-red-400"
        >
          <Trash2 className="h-4 w-4" /> Apagar esta gincana
        </button>
      </div>

      <CobrarDialog
        aberto={cobrar !== null}
        participanteInicial={cobrar ?? ""}
        gincanaId={gincana.id}
        participantes={participantes}
        livreDe={livreDe}
        onClose={() => setCobrar(null)}
        onFeito={atualizar}
      />
      <NovoParticipanteDialog
        aberto={novoParticipante}
        gincanaId={gincana.id}
        valor={Number(gincana.valor_inicial)}
        onClose={() => setNovoParticipante(false)}
        onFeito={atualizar}
      />
      <CarteiraDialog
        participante={carteira}
        temCobranca={!!carteira && cobrancas.some((c) => c.participante_id === carteira.id && c.situacao !== "cancelada")}
        onClose={() => setCarteira(null)}
        onFeito={atualizar}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// COBRAR ITEM — o item, quem arrematou e o valor, uma pergunta por vez
// ─────────────────────────────────────────────────────────────────────────────

type CampoCobrar = "participante" | "item" | "valor";
type DadosCobrar = Record<CampoCobrar, string>;

function CobrarDialog({
  aberto,
  participanteInicial,
  gincanaId,
  participantes,
  livreDe,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  participanteInicial: string;
  gincanaId: string;
  participantes: GincanaParticipante[];
  livreDe: (p: GincanaParticipante) => number;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<DadosCobrar>({ participante: "", item: "", valor: "" });
  const [comecouCom, setComecouCom] = useState("");

  useEffect(() => {
    if (!aberto) return;
    setDados({ participante: participanteInicial, item: "", valor: "" });
    setComecouCom(participanteInicial);
    setErro(null);
  }, [aberto, participanteInicial]);

  const escolhido = participantes.find((p) => p.id === dados.participante) ?? null;

  const passosDef = useMemo<PassoDef<CampoCobrar>[]>(
    () => [
      {
        campo: "item",
        secao: "Arremate",
        pergunta: "Qual item foi arrematado?",
        tipo: "texto",
        obrigatorio: true,
        placeholder: "ex: Lote 3 — cesta de chocolate",
      },
      {
        campo: "participante",
        secao: "Arremate",
        pergunta: "Quem arrematou?",
        tipo: "especial",
        obrigatorio: true,
        mostrar: (v) => participantes.find((p) => p.id === v)?.nome ?? "",
        especial: (valor, mudar, avancar) => (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {participantes.map((p) => {
              const livre = livreDe(p);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    mudar(p.id);
                    setTimeout(avancar, 120);
                  }}
                  className={cn(
                    "min-h-[52px] rounded-xl border px-3 py-2 text-left transition-colors",
                    valor === p.id
                      ? "border-fuchsia-600 bg-fuchsia-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  )}
                >
                  <span className="block truncate font-semibold">{p.nome}</span>
                  <span className={cn("block text-xs tabular-nums", valor === p.id ? "text-fuchsia-100" : "text-slate-500 dark:text-slate-400")}>
                    pode gastar {formatBRL(livre)}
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
        obrigatorio: true,
      },
    ],
    [participantes, livreDe]
  );

  // quem abriu tocando num participante já entra com ele escolhido
  const fluxo = usePassoAPasso(passosDef, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  const valor = parseMoney(dados.valor);
  const livre = escolhido ? livreDe(escolhido) : 0;
  const passou = !!escolhido && valor > livre;

  function salvar() {
    setErro(null);
    if (!dados.item.trim() || !escolhido || valor <= 0) {
      setErro("Preencha o item, quem arrematou e o valor.");
      return;
    }
    startTransition(async () => {
      const falha = actionError(
        await cobrarItem({ gincanaId, participanteId: escolhido.id, item: dados.item, valor })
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
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-900/30 dark:text-fuchsia-400">
              <Gavel className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Conferir a cobrança" : "Cobrar item arrematado"}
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
            extra={
              passo.campo === "valor" && escolhido ? (
                <p
                  className={cn(
                    "text-sm font-semibold",
                    passou ? "text-red-600 dark:text-red-400" : "text-slate-600 dark:text-slate-300"
                  )}
                >
                  {escolhido.nome} pode gastar até {formatBRL(livre)}
                  {passou && " — o lance passou do que ele tem"}
                </p>
              ) : passo.campo === "item" && comecouCom && escolhido ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">Arrematado por {escolhido.nome}</p>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos
              passos={passos}
              dados={dados}
              onEditar={fluxo.editar}
              avisoEmBranco="Toque em qualquer item para corrigir."
            />
            {passou && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                {escolhido?.nome} só pode gastar {formatBRL(livre)}.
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
                disabled={isPending || fluxo.faltando.length > 0 || passou}
                className={cn(FOOTER_SUBMIT, "h-11 bg-fuchsia-700 hover:bg-fuchsia-800 sm:h-10")}
              >
                {isPending ? "Cobrando..." : `Cobrar ${valor > 0 ? formatBRL(valor) : ""}`}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// INCLUIR PARTICIPANTE — só o nome; a carteira já nasce com o valor da gincana
// ─────────────────────────────────────────────────────────────────────────────

type CampoNovo = "nome";
const PASSOS_NOVO: PassoDef<CampoNovo>[] = [
  {
    campo: "nome",
    secao: "Participante",
    pergunta: "Nome do participante",
    tipo: "texto",
    obrigatorio: true,
    placeholder: "ex: Maria ou Equipe Azul",
  },
];

function NovoParticipanteDialog({
  aberto,
  gincanaId,
  valor,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  gincanaId: string;
  valor: number;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<CampoNovo, string>>({ nome: "" });

  useEffect(() => {
    if (!aberto) return;
    setDados({ nome: "" });
    setErro(null);
  }, [aberto]);

  const fluxo = usePassoAPasso(PASSOS_NOVO, dados, aberto, false);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await adicionarParticipante(gincanaId, dados.nome));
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
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-900/30 dark:text-fuchsia-400">
              <Plus className="h-4 w-4" />
            </span>
            Incluir participante
          </DialogTitle>
        </DialogHeader>
        {passo ? (
          <PerguntaDoPasso
            passo={passo}
            idx={idx}
            total={passos.length}
            valor={dados[passo.campo]}
            onMudar={(v) => setDados({ nome: v })}
            onAvancar={fluxo.avancar}
            onVoltar={fluxo.voltar}
            onRevisao={fluxo.irParaRevisao}
            daRevisao={fluxo.daRevisao}
            rodape={`A carteira começa com ${formatBRL(valor)}.`}
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos
              passos={passos}
              dados={dados}
              onEditar={fluxo.editar}
              avisoEmBranco="Toque para corrigir."
            />
            {erro && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                {erro}
              </p>
            )}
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
// A CARTEIRA DE UM PARTICIPANTE — o QR e o link para abrir no celular dele
// ─────────────────────────────────────────────────────────────────────────────

function CarteiraDialog({
  participante,
  temCobranca,
  onClose,
  onFeito,
}: {
  participante: GincanaParticipante | null;
  temCobranca: boolean;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const link = participante ? linkDaCarteira(participante.token) : "";

  useEffect(() => {
    setCopiado(false);
    setErro(null);
    setQr(null);
    if (!link) return;
    QRCode.toDataURL(link, { margin: 1, width: 560, errorCorrectionLevel: "M" })
      .then(setQr)
      .catch(() => setQr(null));
  }, [link]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
    } catch {
      setErro("Não deu para copiar. Segure o dedo no link para copiar.");
    }
  }

  async function compartilhar() {
    if (!participante) return;
    const texto = `${participante.nome}, esta é a sua carteira da gincana (dinheiro de brincadeira): ${link}`;
    try {
      if (navigator.share) await navigator.share({ title: "Carteira da gincana", text: texto });
      else window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank");
    } catch {
      /* fechou o compartilhar */
    }
  }

  function remover() {
    if (!participante) return;
    if (!confirm(`Tirar ${participante.nome} da gincana?`)) return;
    startTransition(async () => {
      const falha = actionError(await removerParticipante(participante.id));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  return (
    <Dialog open={!!participante} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="dark:text-slate-100">Carteira de {participante?.nome}</DialogTitle>
        </DialogHeader>
        {participante && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Peça para {participante.nome} apontar a câmera do celular para o QR. A carteira abre sem
              senha — quem tiver este link usa a carteira, então mande só para ele.
            </p>
            <div className="mx-auto aspect-square w-full max-w-[280px] rounded-2xl bg-white p-3">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt={`QR da carteira de ${participante.nome}`} className="h-full w-full" />
              ) : (
                <div className="flex h-full items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                </div>
              )}
            </div>
            <p className="text-center text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
              Saldo: {formatBRL(Number(participante.saldo))}
            </p>
            <p className="break-all rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {link}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" className="h-11 flex-1" onClick={copiar}>
                {copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copiado ? "Copiado" : "Copiar link"}
              </Button>
              <Button className="h-11 flex-1" onClick={compartilhar}>
                <Share2 className="h-4 w-4" /> Enviar
              </Button>
            </div>
            {erro && (
              <p className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
                {erro}
              </p>
            )}
            {!temCobranca && (
              <button
                type="button"
                onClick={remover}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 text-sm text-red-600 hover:underline dark:text-red-400"
              >
                <Trash2 className="h-4 w-4" /> Tirar da gincana
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
