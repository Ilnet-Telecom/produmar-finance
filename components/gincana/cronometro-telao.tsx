"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { actionError } from "@/lib/action-result";
import { ehProvaDePresenca } from "@/lib/gincana";
import { desfazerChamada, estadoDaProva, marcarChamada, salvarPontos, type EstadoDaProva } from "@/app/(app)/gincana/actions";
import { formatarPontos } from "./compartilhado";

// ─────────────────────────────────────────────────────────────────────────────
// O CRONÔMETRO NO TELÃO
// ─────────────────────────────────────────────────────────────────────────────
// "Iniciar" conta 1 minuto. Quando acaba, aparecem as equipes: um toque na que
// ganhou soma os pontos nesta prova, e portanto no placar da gincana. "Próxima
// rodada" volta para 1 minuto. Na prova de presença o ponto é sempre 1 e fica
// na lista de chamadas.
// ─────────────────────────────────────────────────────────────────────────────

const DURACAO_MS = 60_000;
const VALORES = [1, 2, 3];
const BOTAO = "rounded-2xl px-8 py-4 text-2xl font-bold disabled:opacity-40";
const CLARO = `${BOTAO} bg-white text-blue-950`;
const ESCURO = `${BOTAO} bg-blue-800 text-white`;

export function CronometroTelao({ inicial }: { inicial: EstadoDaProva }) {
  const provaId = inicial.prova.id;
  const presenca = ehProvaDePresenca(inicial.prova);
  const [estado, setEstado] = useState(inicial);
  const [resta, setResta] = useState(DURACAO_MS);
  // a hora em que o tempo acaba; nulo = parado. Conta pelo relógio, não pelos tiques
  const [fimEm, setFimEm] = useState<number | null>(null);
  const [vale, setVale] = useState(presenca ? 1 : 3);
  const [ultima, setUltima] = useState<{ equipeId: string; nome: string; valor: number } | null>(null);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const ultimoBipe = useRef(0);

  const correndo = fimEm !== null;
  const acabou = !correndo && resta <= 0;
  const seg = Math.ceil(resta / 1000);

  function bipe(hz: number, dura: number) {
    try {
      const c = audio.current;
      if (!c) return;
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.value = hz;
      g.gain.value = 0.25;
      o.connect(g).connect(c.destination);
      o.start();
      o.stop(c.currentTime + dura);
    } catch {
      /* sem som */
    }
  }

  useEffect(() => {
    if (fimEm === null) return;
    const tique = () => {
      const falta = Math.max(0, fimEm - Date.now());
      setResta(falta);
      const s = Math.ceil(falta / 1000);
      if (falta === 0) {
        setFimEm(null);
        bipe(440, 1.5);
      } else if (s <= 5 && s !== ultimoBipe.current) {
        ultimoBipe.current = s;
        bipe(880, 0.15);
      }
    };
    tique();
    const id = setInterval(tique, 100);
    return () => clearInterval(id);
  }, [fimEm]);

  function iniciarOuPausar() {
    if (correndo) {
      setResta(Math.max(1, (fimEm ?? 0) - Date.now()));
      setFimEm(null);
      return;
    }
    // o navegador só libera o som depois de um toque
    if (!audio.current) {
      try {
        audio.current = new AudioContext();
      } catch {
        /* sem som */
      }
    }
    if (resta === DURACAO_MS) bipe(660, 0.4);
    setFimEm(Date.now() + resta);
  }

  function zerar() {
    setFimEm(null);
    setResta(DURACAO_MS);
    ultimoBipe.current = 0;
    setUltima(null);
    setErro(null);
  }

  function terminar() {
    setFimEm(null);
    setResta(0);
    bipe(440, 1.5);
  }

  /** Soma (ou tira) em cima do total que está no banco agora. */
  async function somar(equipeId: string, valor: number) {
    const agora = await estadoDaProva(provaId);
    if ("error" in agora) return agora.error;
    if (presenca) {
      if (valor > 0) return actionError(await marcarChamada(provaId, equipeId));
      const c = agora.chamadas.find((x) => x.equipe_id === equipeId);
      return c ? actionError(await desfazerChamada(c.id)) : null;
    }
    const tem = Number(agora.pontos.find((x) => x.participante_id === equipeId)?.pontos ?? 0);
    return actionError(await salvarPontos({ provaId, pontos: { [equipeId]: Math.max(0, tem + valor) } }));
  }

  async function pontuar(equipeId: string, nome: string, valor: number) {
    if (gravando) return;
    setGravando(true);
    setErro(null);
    try {
      const falha = await somar(equipeId, valor);
      if (falha) setErro(falha);
      else setUltima(valor > 0 ? { equipeId, nome, valor } : null);
      const novo = await estadoDaProva(provaId);
      if (!("error" in novo)) setEstado(novo);
    } catch {
      setErro("Sem internet agora. Confira os pontos antes de tocar de novo.");
    }
    setGravando(false);
  }

  const { participantes, pontos } = estado;

  return (
    <main className="min-h-[100dvh] bg-blue-950 text-white">
      <div className="mx-auto flex min-h-[100dvh] max-w-[1600px] flex-col gap-4 px-6 py-6 lg:px-12">
        <h1 className="text-center text-3xl font-extrabold lg:text-5xl">{estado.prova.nome}</h1>

        {!acabou ? (
          <>
            <div className="flex flex-1 items-center justify-center">
              <p
                role="timer"
                className={cn(
                  "text-[min(34vw,52vh)] font-extrabold leading-none tabular-nums",
                  seg <= 10 ? "text-yellow-300" : "text-white"
                )}
              >
                {Math.floor(seg / 60)}:{String(seg % 60).padStart(2, "0")}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" className={CLARO} onClick={iniciarOuPausar}>
                {correndo ? "Pausar" : resta < DURACAO_MS ? "Continuar" : "Iniciar"}
              </button>
              {resta < DURACAO_MS && (
                <>
                  <button type="button" className={ESCURO} onClick={terminar}>
                    Terminar agora
                  </button>
                  <button type="button" className={ESCURO} onClick={zerar}>
                    Voltar para 1 minuto
                  </button>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="text-center">
              <p className="text-6xl font-extrabold text-yellow-300 lg:text-7xl">Tempo!</p>
              <p className="mt-2 text-3xl font-bold">Quem ganhou?</p>
            </div>
            {!presenca && (
              <div className="flex items-center justify-center gap-3 text-xl font-semibold">
                Vale
                {VALORES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={vale === v}
                    onClick={() => setVale(v)}
                    className={cn("h-12 rounded-xl px-4 text-lg font-bold", vale === v ? "bg-yellow-300 text-blue-950" : "bg-blue-800 text-white")}
                  >
                    {v} {v === 1 ? "ponto" : "pontos"}
                  </button>
                ))}
              </div>
            )}
            <div className="grid flex-1 gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
              {participantes.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={gravando}
                  onClick={() => pontuar(p.id, p.nome, vale)}
                  className={cn(
                    "flex min-h-[150px] flex-col items-center justify-center gap-2 rounded-3xl px-4 py-5 disabled:opacity-70",
                    ultima?.equipeId === p.id ? "bg-yellow-300 text-blue-950" : "bg-blue-700 text-white hover:bg-blue-600"
                  )}
                >
                  <span className="max-w-full break-words text-4xl font-extrabold lg:text-5xl">{p.nome}</span>
                  <span className="text-2xl font-semibold tabular-nums">
                    {formatarPontos(Number(pontos.find((x) => x.participante_id === p.id)?.pontos ?? 0))} pts nesta prova
                  </span>
                </button>
              ))}
            </div>
            {participantes.length === 0 && <p className="text-center text-2xl">Cadastre as equipes na tela da Gincana.</p>}
            <p role="status" className="min-h-[2rem] text-center text-2xl font-bold text-yellow-200">
              {gravando ? "Gravando..." : ultima ? `${ultima.nome} ganhou ${ultima.valor} ${ultima.valor === 1 ? "ponto" : "pontos"}!` : ""}
            </p>
            {erro && (
              <p role="alert" className="rounded-xl bg-red-100 px-4 py-3 text-center text-xl font-semibold text-red-800">
                {erro}
              </p>
            )}
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" className={CLARO} onClick={zerar} disabled={gravando}>
                Próxima rodada
              </button>
              {ultima && (
                <button
                  type="button"
                  className={ESCURO}
                  disabled={gravando}
                  onClick={() => pontuar(ultima.equipeId, ultima.nome, -ultima.valor)}
                >
                  Desfazer ponto
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
