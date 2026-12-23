"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Gavel, Loader2, Trophy, Tv, Wallet, XCircle } from "lucide-react";
import { actionError } from "@/lib/action-result";
import { cn, formatBRLInput, parseMoney } from "@/lib/utils";
import { formatIlnet, numeroIlnet } from "@/lib/gincana";
import {
  estadoDaCarteira,
  ofertarLance,
  pagarCobranca,
  type CobrancaDaCarteira,
  type CreditoDaCarteira,
  type EstadoDaCarteira,
  type LeilaoAoVivo,
} from "@/app/carteira/[token]/actions";

// ─────────────────────────────────────────────────────────────────────────────
// A CARTEIRA NO CELULAR DO PARTICIPANTE (migrations 164 e 165)
// ─────────────────────────────────────────────────────────────────────────────
// O saldo grande no topo (um por leilão da gincana). Quando o leiloeiro lança um item arrematado, a
// cobrança aparece aqui sozinha (a tela se atualiza a cada poucos segundos) e
// o participante paga com dois toques: "Pagar" e "Confirmar".
// ─────────────────────────────────────────────────────────────────────────────

// a cada 2 segundos: no lance, quem foi coberto precisa ver logo
const INTERVALO_MS = 2000;

function horaDe(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

type Movimento =
  | { tipo: "credito"; quando: string; c: CreditoDaCarteira }
  | { tipo: "arremate"; quando: string; c: CobrancaDaCarteira };

export function CarteiraClient({
  token,
  inicial,
}: {
  token: string;
  inicial: EstadoDaCarteira | { error: string };
}) {
  const [estado, setEstado] = useState<EstadoDaCarteira | null>("error" in inicial ? null : inicial);
  const [erroLink, setErroLink] = useState<string | null>("error" in inicial ? inicial.error : null);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [pagando, setPagando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [semRede, setSemRede] = useState(false);
  const ocupado = useRef(false);
  const jaAbriu = useRef(estado !== null);
  const creditosVistos = useRef(new Set(("error" in inicial ? [] : inicial.creditos).map((c) => c.id)));

  const atualizar = useCallback(async () => {
    if (ocupado.current) return;
    ocupado.current = true;
    try {
      const r = await estadoDaCarteira(token);
      if (!r) {
        setSemRede(true);
      } else if ("error" in r) {
        if (!jaAbriu.current) setErroLink(r.error);
        else setSemRede(true);
      } else {
        // dinheiro novo que o leiloeiro colocou: avisa na hora
        const novos = r.creditos.filter((c) => !creditosVistos.current.has(c.id));
        if (jaAbriu.current && novos.length > 0) {
          const soma = novos.reduce((s, c) => s + c.valor, 0);
          const motivo = novos.length === 1 && novos[0].motivo ? ` (${novos[0].motivo})` : "";
          setAviso({ tipo: "ok", texto: `Entrou ${formatIlnet(soma)} na sua carteira${motivo}!` });
        }
        creditosVistos.current = new Set(r.creditos.map((c) => c.id));
        jaAbriu.current = true;
        setEstado(r);
        setErroLink(null);
        setSemRede(false);
      }
    } catch {
      setSemRede(true);
    } finally {
      ocupado.current = false;
    }
  }, [token]);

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

  // o recado de "pago" some sozinho
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), aviso.tipo === "ok" ? 6000 : 9000);
    return () => clearTimeout(t);
  }, [aviso]);

  async function pagar(id: string, valor: number, item: string) {
    setPagando(id);
    setAviso(null);
    try {
      const r = await pagarCobranca(token, id);
      const falha = actionError(r);
      if (falha) setAviso({ tipo: "erro", texto: falha });
      else setAviso({ tipo: "ok", texto: `Pago! Saiu ${formatIlnet(valor)} da sua carteira por ${item}.` });
    } catch {
      setAviso({ tipo: "erro", texto: "Sem internet agora. Tente pagar de novo." });
    }
    setConfirmando(null);
    setPagando(null);
    await atualizar();
  }

  if (!estado) {
    return (
      <main className="min-h-[100dvh] bg-blue-700 px-5 py-10 text-white">
        <div className="mx-auto max-w-md space-y-3 text-center">
          <Wallet className="mx-auto h-12 w-12 opacity-80" />
          <h1 className="text-2xl font-bold">Carteira do leilão</h1>
          <p className="text-base text-blue-50">{erroLink ?? "Carregando..."}</p>
        </div>
      </main>
    );
  }

  const pendentes = estado.cobrancas.filter((c) => c.situacao === "pendente");
  const historico = estado.cobrancas.filter((c) => c.situacao !== "pendente");
  // o dinheiro que entrou e os arremates, do mais novo para o mais antigo
  const movimentos: Movimento[] = [
    ...estado.creditos.map((c) => ({ tipo: "credito" as const, quando: c.created_at, c })),
    ...historico.map((c) => ({ tipo: "arremate" as const, quando: c.pago_em ?? c.created_at, c })),
  ].sort((a, b) => b.quando.localeCompare(a.quando));
  const leilaoDe = new Map(estado.leiloes.map((l) => [l.id, l]));
  const variosLeiloes = estado.leiloes.length > 1;
  const gastoNo = (provaId: string) =>
    estado.cobrancas
      .filter((c) => c.prova_id === provaId && c.situacao === "paga")
      .reduce((s, c) => s + c.valor, 0);

  return (
    <main className="min-h-[100dvh] bg-slate-50 pb-10 dark:bg-slate-950">
      {/* O saldo, grande, no topo */}
      <section
        className="bg-blue-700 px-5 pb-8 text-white"
        style={{ paddingTop: "max(20px, env(safe-area-inset-top))" }}
      >
        <div className="mx-auto max-w-md">
          <p className="text-sm font-semibold text-blue-100">{estado.gincana}</p>
          <h1 className="mt-1 text-2xl font-bold leading-tight">Olá, {estado.nome}</h1>
          {estado.leiloes.length === 0 ? (
            <div className="mt-6 rounded-3xl bg-white/10 p-5 ring-1 ring-white/20">
              <p className="flex items-center gap-2 text-sm font-semibold text-blue-100">
                <Wallet className="h-4 w-4" /> Sua carteira
              </p>
              <p className="mt-2 text-base font-semibold">
                O dinheiro de brincadeira aparece aqui quando o leilão começar.
              </p>
            </div>
          ) : (
            estado.leiloes.map((l) => {
              const gasto = gastoNo(l.id);
              return (
                <div key={l.id} className="mt-5 rounded-3xl bg-white/10 p-5 ring-1 ring-white/20">
                  <p className="flex items-center gap-2 text-sm font-semibold text-blue-100">
                    <Wallet className="h-4 w-4" /> {variosLeiloes ? `Saldo — ${l.nome}` : "Seu saldo"}
                  </p>
                  <p
                    className={cn(
                      "mt-1 font-extrabold leading-none tabular-nums tracking-tight",
                      variosLeiloes ? "text-[34px]" : "text-[44px]"
                    )}
                  >
                    <span className="mr-2 align-middle text-[0.45em] font-bold tracking-normal text-blue-200">IL$</span>
                    {numeroIlnet(l.saldo)}
                  </p>
                  <p className="mt-3 text-sm text-blue-100">
                    Começou com {formatIlnet(l.valorInicial)}
                    {l.adicionado > 0 && <> · ganhou {formatIlnet(l.adicionado)}</>}
                    {gasto > 0 && <> · já gastou {formatIlnet(gasto)}</>}
                  </p>
                  <p className="mt-1 text-xs font-bold text-blue-200">MOEDA ILNET · DE BRINCADEIRA, SEM VALOR</p>
                </div>
              );
            })
          )}
          {estado.pontos !== 0 && (
            <p className="mt-3 flex items-center gap-2 text-base font-semibold text-blue-50">
              <Trophy className="h-5 w-5" /> Seus pontos na gincana:{" "}
              <span className="tabular-nums">{estado.pontos.toLocaleString("pt-BR")}</span>
            </p>
          )}
          {semRede && (
            <p className="mt-3 rounded-xl bg-amber-400 px-3 py-2 text-sm font-semibold text-amber-950">
              Sem conexão agora — o saldo pode estar desatualizado.
            </p>
          )}
        </div>
      </section>

      <div className="mx-auto max-w-md space-y-4 px-5 pt-5">
        {aviso && (
          <p
            role="status"
            className={cn(
              "flex items-start gap-2 rounded-2xl px-4 py-3 text-base font-semibold",
              aviso.tipo === "ok"
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                : "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"
            )}
          >
            {aviso.tipo === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0" />
            ) : (
              <XCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
            )}
            {aviso.texto}
          </p>
        )}

        {/* O item no telão: o participante dá o lance daqui (migration 172) */}
        {estado.aoVivo ? (
          <LanceNoCelular
            key={estado.aoVivo.item.id}
            token={token}
            aoVivo={estado.aoVivo}
            onAviso={setAviso}
            onFeito={atualizar}
          />
        ) : (
          estado.leiloes.length > 0 && (
            <div className="rounded-3xl border-2 border-dashed border-blue-300 bg-white p-5 text-center dark:border-blue-900 dark:bg-slate-900">
              <Tv className="mx-auto h-8 w-8 text-blue-600 dark:text-blue-400" />
              <p className="mt-2 text-base font-semibold text-slate-800 dark:text-slate-100">Lances</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Quando o leiloeiro puser um item no telão, ele aparece aqui e você oferta o seu lance.
              </p>
            </div>
          )
        )}

        {/* O que falta pagar */}
        {pendentes.length > 0 ? (
          <div className="space-y-3">
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              {pendentes.length === 1 ? "Você arrematou — falta pagar" : "Você arrematou — faltam pagar"}
            </h2>
            {pendentes.map((c) => {
              const naConfirmacao = confirmando === c.id;
              const esteVai = pagando === c.id;
              const leilao = leilaoDe.get(c.prova_id);
              const saldoDoLeilao = leilao?.saldo ?? 0;
              const semSaldo = c.valor > saldoDoLeilao;
              return (
                <div
                  key={c.id}
                  className="rounded-3xl border-2 border-amber-400 bg-white p-5 shadow-sm dark:bg-slate-900"
                >
                  <p className="flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-400">
                    <Gavel className="h-4 w-4" /> {variosLeiloes && leilao ? leilao.nome : "Item arrematado"} ·{" "}
                    {horaDe(c.created_at)}
                  </p>
                  <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-50 break-words">{c.item}</p>
                  <p className="mt-1 text-3xl font-extrabold tabular-nums text-slate-900 dark:text-slate-50">
                    {formatIlnet(c.valor)}
                  </p>

                  {semSaldo ? (
                    <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-300">
                      Seu saldo não dá para pagar este item. Fale com o leiloeiro.
                    </p>
                  ) : naConfirmacao ? (
                    <div className="mt-4 space-y-2">
                      <p className="text-base text-slate-700 dark:text-slate-200">
                        Pagar {formatIlnet(c.valor)} ao caixa? Vai ficar{" "}
                        <b>{formatIlnet(saldoDoLeilao - c.valor)}</b> na carteira.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmando(null)}
                          disabled={esteVai}
                          className="h-14 flex-1 rounded-2xl border border-slate-300 text-base font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200"
                        >
                          Voltar
                        </button>
                        <button
                          type="button"
                          onClick={() => pagar(c.id, c.valor, c.item)}
                          disabled={esteVai}
                          className="flex h-14 flex-[2] items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white disabled:opacity-70"
                        >
                          {esteVai && <Loader2 className="h-5 w-5 animate-spin" />}
                          {esteVai ? "Pagando..." : "Confirmar"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmando(c.id)}
                      className="mt-4 h-14 w-full rounded-2xl bg-blue-700 text-lg font-bold text-white active:scale-[0.99]"
                    >
                      Pagar {formatIlnet(c.valor)}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-5 text-center dark:border-slate-700 dark:bg-slate-900">
            <Gavel className="mx-auto h-8 w-8 text-blue-600 dark:text-blue-400" />
            <p className="mt-2 text-base font-semibold text-slate-800 dark:text-slate-100">Nada para pagar agora</p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Quando você arrematar um item, a cobrança aparece aqui sozinha.
            </p>
          </div>
        )}

        {/* O que já passou: o dinheiro que entrou e os arremates */}
        {movimentos.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">Seus movimentos</h2>
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
              {movimentos.map((m) =>
                m.tipo === "credito" ? (
                  <li key={m.c.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">
                        {m.c.motivo ?? "Dinheiro adicionado"}
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        O leiloeiro colocou às {horaDe(m.c.created_at)}
                      </span>
                    </span>
                    <span className="flex-shrink-0 font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      + {formatIlnet(m.c.valor)}
                    </span>
                  </li>
                ) : (
                  <ArremateDoHistorico key={m.c.id} c={m.c} />
                )
              )}
            </ul>
          </div>
        )}

        <p className="pt-2 text-center text-xs text-slate-400 dark:text-slate-500">
          Dica: no iPhone, toque em Compartilhar → “Adicionar à Tela de Início” para abrir a carteira com um toque.
        </p>
      </div>
    </main>
  );
}

function ArremateDoHistorico({ c }: { c: CobrancaDaCarteira }) {
  return (
                <li className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block truncate font-semibold text-slate-800 dark:text-slate-100",
                        c.situacao === "cancelada" && "line-through opacity-60"
                      )}
                    >
                      {c.item}
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {c.situacao === "cancelada"
                        ? "Cancelado pelo leiloeiro"
                        : `Pago às ${horaDe(c.pago_em ?? c.created_at)}${c.pago_pelo === "caixa" ? " no caixa" : ""}`}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "flex-shrink-0 font-bold tabular-nums",
                      c.situacao === "cancelada"
                        ? "text-slate-400 line-through"
                        : "text-slate-900 dark:text-slate-50"
                    )}
                  >
                    − {formatIlnet(c.valor)}
                  </span>
                </li>
  );
}

/** O passo dos botões de lance rápido, pelo tamanho do lance. */
function passoDoLance(base: number): number {
  if (base < 100) return 5;
  if (base < 1000) return 10;
  if (base < 10000) return 50;
  return 100;
}

/**
 * O LANCE PELO CELULAR (migration 172): o item que está no telão, o maior
 * lance e quem deu. O participante escolhe um valor (botões rápidos ou
 * digitando) e confirma; o lance vai na hora para o telão. Quando alguém cobre
 * o lance dele, aparece o aviso.
 */
function LanceNoCelular({
  token,
  aoVivo,
  onAviso,
  onFeito,
}: {
  token: string;
  aoVivo: LeilaoAoVivo;
  onAviso: (a: { tipo: "ok" | "erro"; texto: string }) => void;
  onFeito: () => Promise<void>;
}) {
  const { item, maior, arremate, livre } = aoVivo;
  const [campo, setCampo] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const eraMeu = useRef(maior?.meu ?? false);

  // alguém cobriu o lance dele: avisa
  useEffect(() => {
    if (eraMeu.current && maior && !maior.meu) {
      onAviso({ tipo: "erro", texto: `${maior.nome} cobriu seu lance: ${formatIlnet(maior.valor)}.` });
    }
    eraMeu.current = maior?.meu ?? false;
    // o maior lance que muda é o gatilho
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maior?.valor, maior?.meu]);

  const minimo = maior ? maior.valor : item.lance_inicial;
  const passo = passoDoLance(minimo);
  const opcoes = maior
    ? [minimo + passo, minimo + 2 * passo, minimo + 5 * passo]
    : [Math.max(item.lance_inicial, passo), item.lance_inicial + passo, item.lance_inicial + 5 * passo].filter(
        (v, i, a) => v > 0 && a.indexOf(v) === i
      );
  const valor = parseMoney(campo);
  const baixo = valor > 0 && (maior ? valor <= maior.valor : valor < item.lance_inicial);
  const passou = valor > livre;

  async function enviar() {
    setEnviando(true);
    try {
      const falha = actionError(await ofertarLance(token, item.id, valor));
      if (falha) onAviso({ tipo: "erro", texto: falha });
      else {
        eraMeu.current = true;
        onAviso({ tipo: "ok", texto: `Lance de ${formatIlnet(valor)} dado! Ele já está no telão.` });
        setCampo("");
      }
    } catch {
      onAviso({ tipo: "erro", texto: "Sem internet agora. Tente o lance de novo." });
    }
    setConfirmando(false);
    setEnviando(false);
    await onFeito();
  }

  return (
    <div className="rounded-3xl border-2 border-blue-500 bg-white p-5 shadow-sm dark:bg-slate-900">
      <p className="flex items-center gap-2 text-sm font-bold text-blue-700 dark:text-blue-300">
        <Tv className="h-4 w-4" /> NO TELÃO AGORA
      </p>
      <p className="mt-1 break-words text-xl font-bold text-slate-900 dark:text-slate-50">{item.nome}</p>

      {arremate ? (
        <p
          className={cn(
            "mt-3 rounded-xl px-3 py-2 text-base font-semibold",
            arremate.meu
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
              : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
          )}
        >
          {arremate.meu
            ? arremate.pago
              ? `Você arrematou por ${formatIlnet(arremate.valor)} e já pagou.`
              : `Você arrematou por ${formatIlnet(arremate.valor)}! Pague logo abaixo.`
            : `Arrematado por ${arremate.nome} — ${formatIlnet(arremate.valor)}.`}
        </p>
      ) : (
        <>
          {maior ? (
            <div
              className={cn(
                "mt-3 rounded-xl px-3 py-2",
                maior.meu ? "bg-emerald-50 dark:bg-emerald-950/50" : "bg-slate-100 dark:bg-slate-800"
              )}
            >
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                {maior.meu ? "Você está ganhando!" : `Maior lance — ${maior.nome}`}
              </p>
              <p
                className={cn(
                  "text-3xl font-extrabold tabular-nums",
                  maior.meu ? "text-emerald-700 dark:text-emerald-400" : "text-slate-900 dark:text-slate-50"
                )}
              >
                {formatIlnet(maior.valor)}
              </p>
            </div>
          ) : (
            <p className="mt-3 text-base text-slate-600 dark:text-slate-300">
              Ninguém deu lance ainda. Lance inicial: <b className="tabular-nums">{formatIlnet(item.lance_inicial)}</b>
            </p>
          )}

          {maior?.meu ? (
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
              Se alguém cobrir, você fica sabendo aqui e pode dar outro lance.
            </p>
          ) : livre < (maior ? maior.valor + 0.01 : item.lance_inicial) ? (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              Sua carteira ({formatIlnet(livre)}) não alcança o próximo lance.
            </p>
          ) : confirmando ? (
            <div className="mt-4 space-y-2">
              <p className="text-base text-slate-700 dark:text-slate-200">
                Ofertar <b className="tabular-nums">{formatIlnet(valor)}</b> por {item.nome}?
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmando(false)}
                  disabled={enviando}
                  className="h-14 flex-1 rounded-2xl border border-slate-300 text-base font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200"
                >
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={enviar}
                  disabled={enviando}
                  className="flex h-14 flex-[2] items-center justify-center gap-2 rounded-2xl bg-blue-700 text-lg font-bold text-white disabled:opacity-70"
                >
                  {enviando && <Loader2 className="h-5 w-5 animate-spin" />}
                  {enviando ? "Enviando..." : "Confirmar lance"}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {opcoes.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setCampo(formatBRLInput(v));
                      setConfirmando(true);
                    }}
                    disabled={v > livre}
                    className="h-14 rounded-2xl border-2 border-blue-200 bg-blue-50 text-base font-bold tabular-nums text-blue-800 active:scale-[0.98] disabled:opacity-40 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200"
                  >
                    {formatIlnet(v)}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500">
                    IL$
                  </span>
                  <input
                    inputMode="decimal"
                    value={campo}
                    onChange={(e) => setCampo(formatBRLInput(e.target.value))}
                    placeholder="outro valor"
                    className="h-14 w-full rounded-2xl border border-slate-300 bg-white pl-11 pr-3 text-lg font-semibold tabular-nums text-slate-900 outline-none focus:border-blue-500 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-50"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmando(true)}
                  disabled={valor <= 0 || baixo || passou}
                  className="h-14 rounded-2xl bg-blue-700 px-5 text-lg font-bold text-white disabled:opacity-40"
                >
                  Ofertar
                </button>
              </div>
              {(baixo || passou) && (
                <p className="text-sm font-semibold text-red-600 dark:text-red-400">
                  {baixo
                    ? maior
                      ? `O lance tem de passar de ${formatIlnet(maior.valor)}.`
                      : `O lance inicial é ${formatIlnet(item.lance_inicial)}.`
                    : `Sua carteira só tem ${formatIlnet(livre)} para gastar.`}
                </p>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400">Você pode gastar até {formatIlnet(livre)}.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
