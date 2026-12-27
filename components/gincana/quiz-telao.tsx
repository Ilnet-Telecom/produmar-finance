"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { actionError } from "@/lib/action-result";
import {
  LETRAS,
  PERGUNTAS_DO_QUIZ,
  PONTOS_POR_ACERTO,
  SEGUNDOS_POR_PERGUNTA,
  pontosNoQuiz,
  type RespostasDoQuiz,
} from "@/lib/quiz-ilnet";
import { estadoDaGincana, salvarPontos } from "@/app/(app)/gincana/actions";

// ─────────────────────────────────────────────────────────────────────────────
// O QUIZ NO TELÃO
// ─────────────────────────────────────────────────────────────────────────────
// Embaixo, cada equipe tem as letras A a D: o apresentador aperta a que ela
// respondeu. "Mostrar resposta" dá 3 pontos a quem acertou e grava o total da
// equipe nesta prova — por isso já entra no placar da gincana. O andamento fica
// guardado no navegador: fechar sem querer não perde o quiz.
// ─────────────────────────────────────────────────────────────────────────────

type Tela = "inicio" | "pergunta" | "placar";

interface Andamento {
  atual: number;
  respostas: RespostasDoQuiz;
  reveladas: number[];
}

const VAZIO: Andamento = { atual: 0, respostas: {}, reveladas: [] };
const TOTAL = PERGUNTAS_DO_QUIZ.length;
const BOTAO = "rounded-xl px-5 py-3 text-lg font-bold disabled:opacity-40";
const CLARO = `${BOTAO} bg-white text-blue-950`;
const ESCURO = `${BOTAO} bg-blue-800 text-white`;

export function QuizTelao({
  provaId,
  gincanaId,
  equipes,
  pontosDaGincana,
}: {
  provaId: string;
  gincanaId: string;
  equipes: { id: string; nome: string }[];
  pontosDaGincana: { prova_id: string; participante_id: string; pontos: number }[];
}) {
  const chave = `quiz-${provaId}`;
  const [a, setA] = useState<Andamento>(VAZIO);
  const [tela, setTela] = useState<Tela>("inicio");
  const [geral, setGeral] = useState(pontosDaGincana);
  const [seg, setSeg] = useState(SEGUNDOS_POR_PERGUNTA);
  const [correndo, setCorrendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const fila = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(chave) ?? "null") as Andamento | null;
      if (v && PERGUNTAS_DO_QUIZ[v.atual] && v.respostas && Array.isArray(v.reveladas)) setA(v);
    } catch {
      /* sem nada guardado */
    }
  }, [chave]);

  const p = PERGUNTAS_DO_QUIZ[a.atual];
  const revelada = a.reveladas.includes(a.atual);
  const daVez = a.respostas[a.atual] ?? {};
  const proximaEquipe = revelada ? undefined : equipes.find((e) => daVez[e.id] === undefined);
  const comecou = a.reveladas.length > 0 || Object.keys(a.respostas).length > 0;

  /** Um salvamento por vez, na ordem: o último total é o que fica. */
  const gravar = useCallback(
    (n: Andamento) => {
      const pontos = Object.fromEntries(equipes.map((e) => [e.id, pontosNoQuiz(e.id, n.respostas, n.reveladas)]));
      fila.current = fila.current.then(async () => {
        try {
          const falha = actionError(await salvarPontos({ provaId, pontos }));
          setErro(falha && `Os pontos não foram para o placar da gincana (${falha}).`);
        } catch {
          setErro("Sem internet: os pontos não foram para o placar da gincana.");
        }
      });
    },
    [equipes, provaId]
  );

  const mudar = useCallback(
    (n: Andamento) => {
      setA(n);
      try {
        localStorage.setItem(chave, JSON.stringify(n));
      } catch {
        /* navegador sem espaço: segue só na memória */
      }
    },
    [chave]
  );

  const responder = useCallback(
    (equipeId: string, letra: number) => {
      const minhas = { ...(a.respostas[a.atual] ?? {}) };
      if (minhas[equipeId] === letra) delete minhas[equipeId];
      else minhas[equipeId] = letra;
      const n = { ...a, respostas: { ...a.respostas, [a.atual]: minhas } };
      mudar(n);
      // corrigir depois de mostrar a resposta refaz os pontos
      if (a.reveladas.includes(a.atual)) gravar(n);
    },
    [a, mudar, gravar]
  );

  function mostrar() {
    if (revelada) return;
    setCorrendo(false);
    const n = { ...a, reveladas: [...a.reveladas, a.atual] };
    mudar(n);
    gravar(n);
  }

  function ir(i: number) {
    setCorrendo(false);
    setSeg(SEGUNDOS_POR_PERGUNTA);
    mudar({ ...a, atual: i });
    setTela("pergunta");
  }

  async function verPlacar() {
    setCorrendo(false);
    setTela("placar");
    try {
      await fila.current;
      const g = await estadoDaGincana(gincanaId);
      if (!("error" in g)) setGeral(g.pontos);
    } catch {
      /* fica com os últimos números */
    }
  }

  function doZero() {
    if (comecou && !confirm("Começar o quiz do zero? As respostas de agora se perdem e os pontos do quiz no placar voltam a zero.")) return;
    const tinha = a.reveladas.length > 0;
    mudar(VAZIO);
    if (tinha) gravar(VAZIO);
    setSeg(SEGUNDOS_POR_PERGUNTA);
    setTela("pergunta");
  }

  useEffect(() => {
    if (!correndo) return;
    const id = setInterval(() => setSeg((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [correndo]);

  useEffect(() => {
    if (!correndo || seg > 0) return;
    setCorrendo(false);
    try {
      const c = audio.current;
      if (!c) return;
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.value = 660;
      g.gain.value = 0.2;
      o.connect(g).connect(c.destination);
      o.start();
      o.stop(c.currentTime + 0.7);
    } catch {
      /* sem som */
    }
  }, [correndo, seg]);

  // no teclado, A a D vale para a equipe destacada
  useEffect(() => {
    if (tela !== "pergunta" || !proximaEquipe) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      const l = LETRAS.findIndex((x) => x === e.key.toUpperCase());
      if (l >= 0) responder(proximaEquipe.id, l);
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [tela, proximaEquipe, responder]);

  function tempo() {
    if (!audio.current) {
      try {
        audio.current = new AudioContext();
      } catch {
        /* sem som */
      }
    }
    if (seg === 0) setSeg(SEGUNDOS_POR_PERGUNTA);
    setCorrendo((c) => !c);
  }

  const aviso = erro && (
    <p role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-red-100 px-4 py-2 text-lg font-semibold text-red-800">
      {erro}
      <button type="button" className="underline" onClick={() => gravar(a)}>
        Tentar de novo
      </button>
    </p>
  );

  if (tela === "inicio") {
    return (
      <Fundo>
        <div className="flex flex-1 flex-col justify-center gap-6">
          <h1 className="text-6xl font-extrabold lg:text-8xl">Quiz ILNET</h1>
          <p className="max-w-3xl text-2xl text-blue-100">
            {TOTAL} perguntas sobre internet e sobre a nossa empresa. Cada acerto vale {PONTOS_POR_ACERTO} pontos no placar da gincana.
          </p>
          {equipes.length === 0 ? (
            <p className="text-2xl font-bold text-yellow-300">Cadastre as equipes na Gincana antes de começar.</p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {comecou && (
                <button type="button" className={CLARO} onClick={() => ir(a.atual)}>
                  Continuar na pergunta {a.atual + 1}
                </button>
              )}
              <button type="button" className={comecou ? ESCURO : CLARO} onClick={doZero}>
                {comecou ? "Começar do zero" : "Começar"}
              </button>
            </div>
          )}
        </div>
      </Fundo>
    );
  }

  if (tela === "placar") {
    const linhas = equipes
      .map((e) => {
        const quiz = pontosNoQuiz(e.id, a.respostas, a.reveladas);
        const outras = geral
          .filter((x) => x.participante_id === e.id && x.prova_id !== provaId)
          .reduce((s, x) => s + Number(x.pontos), 0);
        return { ...e, quiz, total: outras + quiz };
      })
      .sort((x, y) => y.quiz - x.quiz || y.total - x.total);
    const fim = a.reveladas.length === TOTAL;
    return (
      <Fundo>
        <div className="flex flex-1 flex-col justify-center gap-5">
          <h1 className="text-5xl font-extrabold lg:text-6xl">{fim ? "Resultado do quiz" : "Placar do quiz"}</h1>
          <table className="w-full border-separate border-spacing-y-3 text-left">
            <thead>
              <tr className="text-xl text-blue-200">
                <th className="px-6 font-semibold">Equipe</th>
                <th className="px-6 text-right font-semibold">Quiz</th>
                <th className="px-6 text-right font-semibold">Total da gincana</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => {
                const lider = l.quiz > 0 && l.quiz === linhas[0].quiz;
                return (
                  <tr key={l.id} className={lider ? "bg-yellow-300 text-blue-950" : "bg-blue-800"}>
                    <td className="rounded-l-2xl px-6 py-3 text-4xl font-bold">{l.nome}</td>
                    <td className="px-6 py-3 text-right text-6xl font-extrabold tabular-nums">{l.quiz}</td>
                    <td className="rounded-r-2xl px-6 py-3 text-right text-4xl font-bold tabular-nums">
                      {l.total.toLocaleString("pt-BR")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {aviso}
          <div className="flex flex-wrap gap-3">
            {!fim && revelada && a.atual < TOTAL - 1 && (
              <button type="button" className={CLARO} onClick={() => ir(a.atual + 1)}>
                Próxima pergunta
              </button>
            )}
            <button type="button" className={ESCURO} onClick={() => setTela("pergunta")}>
              Voltar à pergunta {a.atual + 1}
            </button>
          </div>
        </div>
      </Fundo>
    );
  }

  return (
    <Fundo>
      <div className="flex items-center justify-between gap-4 text-xl font-semibold text-blue-200">
        <span>
          Pergunta {a.atual + 1} de {TOTAL} · {p.tema}
        </span>
        <span role="timer" className={cn("text-5xl font-extrabold tabular-nums", seg <= 5 ? "text-yellow-300" : "text-white")}>
          {seg}
        </span>
      </div>

      <div className="flex flex-1 flex-col justify-center gap-4">
        <h1 className="text-balance text-3xl font-bold leading-tight lg:text-4xl xl:text-5xl">{p.pergunta}</h1>
        <ul className="grid gap-3 md:grid-cols-2">
          {p.opcoes.map((o, k) => (
            <li
              key={o}
              className={cn(
                "flex items-center gap-4 rounded-2xl px-5 py-3 text-xl font-semibold lg:text-2xl",
                !revelada ? "bg-blue-800" : k === p.certa ? "bg-green-700" : "bg-blue-800 opacity-40"
              )}
            >
              <b className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-white text-blue-950">{LETRAS[k]}</b>
              {o}
            </li>
          ))}
        </ul>
        <p aria-live="polite" className="min-h-[1.75rem] text-xl text-yellow-100">
          {revelada && `Resposta: ${LETRAS[p.certa]}. ${p.explicacao}`}
        </p>
        {aviso}
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))" }}>
        {equipes.map((e) => {
          const dela = daVez[e.id];
          const acertou = revelada && dela === p.certa;
          return (
            <section
              key={e.id}
              aria-label={e.nome}
              className={cn(
                "rounded-2xl border-4 px-4 py-2",
                acertou ? "border-green-400 bg-green-800" : proximaEquipe?.id === e.id ? "border-yellow-300 bg-blue-900" : "border-transparent bg-blue-900"
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-xl font-bold">{e.nome}</span>
                <span className="flex-shrink-0 text-2xl font-extrabold tabular-nums">
                  {acertou && <span className="mr-2 text-green-300">+{PONTOS_POR_ACERTO}</span>}
                  {pontosNoQuiz(e.id, a.respostas, a.reveladas)} pts
                </span>
              </div>
              <div className="mt-1 grid grid-cols-4 gap-2">
                {LETRAS.map((l, k) => (
                  <button
                    key={l}
                    type="button"
                    aria-label={`${e.nome} respondeu ${l}`}
                    aria-pressed={dela === k}
                    onClick={() => responder(e.id, k)}
                    className={cn("h-11 rounded-lg text-xl font-bold", dela === k ? "bg-yellow-300 text-blue-950" : "bg-blue-700 text-white")}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" className={CLARO} onClick={tempo} disabled={revelada}>
          {correndo ? "Pausar tempo" : seg > 0 && seg < SEGUNDOS_POR_PERGUNTA ? "Continuar tempo" : "Iniciar tempo"}
        </button>
        <button type="button" className={CLARO} onClick={mostrar} disabled={revelada}>
          Mostrar resposta
        </button>
        <button type="button" className={ESCURO} onClick={verPlacar}>
          Ver placar
        </button>
        <button type="button" className={ESCURO} disabled={a.atual === 0} onClick={() => ir(a.atual - 1)}>
          Voltar
        </button>
        <button type="button" className={ESCURO} onClick={() => (a.atual < TOTAL - 1 ? ir(a.atual + 1) : verPlacar())}>
          {a.atual < TOTAL - 1 ? "Próxima" : "Resultado final"}
        </button>
      </div>
    </Fundo>
  );
}

function Fundo({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-[100dvh] bg-blue-950 text-white">
      <div className="mx-auto flex min-h-[100dvh] max-w-[1600px] flex-col gap-3 px-6 py-4 lg:px-12">{children}</div>
    </main>
  );
}
