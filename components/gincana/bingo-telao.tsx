"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Dices, Expand, Trophy, Volume2, VolumeX } from "lucide-react";
import { cn } from "@/lib/utils";
import { letraDoBingo } from "@/lib/gincana";
import { estadoDoBingo, type EstadoDoBingo } from "@/app/telao/[token]/actions";
import { tocarSom } from "./telao-client";
import { BotaoVoltar } from "./botao-voltar";

// ─────────────────────────────────────────────────────────────────────────────
// O TELÃO DO BINGO (migration 174)
// ─────────────────────────────────────────────────────────────────────────────
// Tela grande, para projetor ou TV: a bola da vez bem grande no meio, com um
// alerta sonoro a cada bola nova, e embaixo todas as que já saíram, na ordem
// em que foram chamadas. Atualiza sozinha a cada 2 segundos e não mexe em nada.
// ─────────────────────────────────────────────────────────────────────────────

const INTERVALO_MS = 2000;

export function BingoTelao({
  token,
  inicial,
}: {
  token: string;
  inicial: EstadoDoBingo | { error: string };
}) {
  const [estado, setEstado] = useState<EstadoDoBingo | null>("error" in inicial ? null : inicial);
  const [erroLink, setErroLink] = useState<string | null>("error" in inicial ? inicial.error : null);
  const [semRede, setSemRede] = useState(false);
  const [telaCheia, setTelaCheia] = useState(false);
  const ocupado = useRef(false);
  const jaAbriu = useRef(estado !== null);
  // o som: o navegador só deixa tocar depois de um toque na tela
  const audio = useRef<AudioContext | null>(null);
  const [somLigado, setSomLigado] = useState(false);
  const ultimaBola = useRef<string | null>(
    "error" in inicial ? null : inicial.bolas[inicial.bolas.length - 1]?.id ?? null
  );

  // as cartelas que já completaram: a fanfarra toca só quando aparece uma nova
  const jaGanharam = useRef(
    new Set(("error" in inicial ? [] : inicial.perto ?? []).filter((c) => c.faltam.length === 0).map((c) => c.id))
  );

  function ligarSom() {
    try {
      if (!audio.current) {
        const Ctx =
          window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audio.current = new Ctx();
      }
      audio.current.resume().catch(() => undefined);
      setSomLigado(true);
      tocarSom(audio.current, "bola");
    } catch {
      setSomLigado(false);
    }
  }

  const atualizar = useCallback(async () => {
    if (ocupado.current) return;
    ocupado.current = true;
    try {
      const r = await estadoDoBingo(token);
      if (!r) setSemRede(true);
      else if ("error" in r) {
        if (!jaAbriu.current) setErroLink(r.error);
        else setSemRede(true);
      } else {
        // bola nova: o alerta sonoro
        const nova = r.bolas[r.bolas.length - 1]?.id ?? null;
        const bolaNova = jaAbriu.current && nova && nova !== ultimaBola.current;
        if (bolaNova) tocarSom(audio.current, "bola");
        // cartela completou: a fanfarra, depois do som da bola
        const ganhou = (r.perto ?? []).filter((c) => c.faltam.length === 0);
        if (jaAbriu.current && ganhou.some((c) => !jaGanharam.current.has(c.id))) {
          setTimeout(() => tocarSom(audio.current, "arremate"), bolaNova ? 1900 : 0);
        }
        jaGanharam.current = new Set(ganhou.map((c) => c.id));
        ultimaBola.current = nova;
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
    const id = setInterval(atualizar, INTERVALO_MS);
    return () => clearInterval(id);
  }, [atualizar]);

  useEffect(() => {
    const mudou = () => setTelaCheia(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", mudou);
    return () => document.removeEventListener("fullscreenchange", mudou);
  }, []);

  if (!estado) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-blue-950 p-10 text-center text-white">
        <div>
          <Dices className="mx-auto h-16 w-16 text-blue-300" />
          <p className="mt-4 text-3xl font-bold">{erroLink ?? "Abrindo o telão..."}</p>
          {erroLink && <p className="mt-2 text-lg text-blue-200">Peça o link do telão a quem sorteia.</p>}
        </div>
      </main>
    );
  }

  const { bolas, total } = estado;
  const perto = estado.perto ?? [];
  const bingo = perto.filter((c) => c.faltam.length === 0);
  const daVez = bolas[bolas.length - 1] ?? null;
  const letra = daVez ? letraDoBingo(daVez.numero, total) : null;
  // muitas bolas embaixo: as bolinhas diminuem para caber
  const tamanhoBolinha = bolas.length > 60 ? "min(3.6vw,5.2vh)" : bolas.length > 30 ? "min(4.4vw,6.4vh)" : "min(5.5vw,8vh)";

  return (
    <main className="relative flex min-h-screen flex-col overflow-hidden bg-gradient-to-br from-blue-950 via-blue-900 to-blue-800 text-white">
      <style>{`
        @keyframes bingo-entra { 0% { opacity: 0; transform: scale(.3) rotate(-200deg) } 70% { transform: scale(1.08) rotate(8deg) } 100% { opacity: 1; transform: scale(1) rotate(0) } }
        @keyframes bingo-pisca { 0%, 100% { box-shadow: 0 0 0 0 rgba(250,204,21,.9) } 50% { box-shadow: 0 0 0 0.8vw rgba(250,204,21,0) } }
      `}</style>

      {/* Topo: o bingo, quantas bolas saíram, o som */}
      <header className="flex items-center justify-between gap-4 px-[3vw] pt-[2.5vh]">
        <div className="flex min-w-0 items-center gap-3">
          {!telaCheia && <BotaoVoltar para="/gincana" fecharAba escuro />}
          <span className="flex h-[5vh] w-[5vh] min-h-10 min-w-10 flex-shrink-0 items-center justify-center rounded-xl bg-white/15">
            <Dices className="h-[60%] w-[60%]" />
          </span>
          <p className="truncate text-[clamp(20px,2.4vw,48px)] font-extrabold tracking-wide">{estado.bingo}</p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-4">
          <p className="text-[clamp(14px,1.6vw,32px)] font-semibold text-blue-200 tabular-nums">
            {bolas.length} de {total} bolas
          </p>
          <button
            type="button"
            onClick={() => {
              if (somLigado) {
                audio.current?.suspend().catch(() => undefined);
                setSomLigado(false);
              } else ligarSom();
            }}
            className={cn(
              "flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold",
              somLigado ? "bg-white/15 hover:bg-white/25" : "animate-pulse bg-amber-400 text-amber-950 hover:bg-amber-300"
            )}
          >
            {somLigado ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            {somLigado ? "Som ligado" : "Ligar o som"}
          </button>
          {!telaCheia && (
            <button
              type="button"
              onClick={() => {
                if (!somLigado) ligarSom();
                document.documentElement.requestFullscreen?.().catch(() => undefined);
              }}
              className="flex items-center gap-2 rounded-xl bg-white/15 px-3 py-2 text-sm font-semibold hover:bg-white/25"
            >
              <Expand className="h-4 w-4" /> Tela cheia
            </button>
          )}
        </div>
      </header>

      {/* O meio: a bola da vez, bem grande */}
      <div className="flex flex-1 items-stretch gap-[2vw] px-[3vw] py-[2vh]">
      <section className="flex flex-1 flex-col items-center justify-center text-center">
        {daVez ? (
          <>
            <p className="text-[min(2.4vw,3.8vh)] font-black tracking-[0.3em] text-blue-200">
              {daVez.ordem === 1 ? "PRIMEIRA BOLA" : `${daVez.ordem}ª BOLA`}
            </p>
            <div
              key={daVez.id}
              style={{ animation: "bingo-entra .9s cubic-bezier(.2,.8,.3,1.1) both" }}
              className="mt-[2vh] flex aspect-square h-[min(56vh,40vw)] flex-col items-center justify-center rounded-full bg-[radial-gradient(circle_at_35%_30%,#ffffff_0%,#fef9c3_35%,#facc15_75%,#ca8a04_100%)] text-blue-950 shadow-[0_2vh_6vh_rgba(0,0,0,.45)] ring-[1vw] ring-white/30"
            >
              {letra && <span className="text-[min(7vw,10vh)] font-black leading-none">{letra}</span>}
              <span className="text-[min(20vw,30vh)] font-black tabular-nums leading-none tracking-tight">{daVez.numero}</span>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center">
            <Dices className="h-[18vh] w-[18vh] text-blue-300" />
            <p className="mt-[3vh] text-[min(5vw,8vh)] font-black">Vai começar o bingo!</p>
            <p className="mt-[1vh] text-[min(2.4vw,3.8vh)] text-blue-200">Prepare a sua cartela: números de 1 a {total}.</p>
          </div>
        )}
      </section>

      {/* Ao lado: as cartelas perto de ganhar (5 bolas ou menos faltando) */}
      {perto.length > 0 && (
        <aside className="flex w-[30vw] max-w-[560px] flex-shrink-0 flex-col justify-center">
          <div className="rounded-[2vw] bg-white/10 p-[1.6vw] ring-1 ring-white/15">
            <p className="flex items-center gap-[0.8vw] text-[min(2vw,3.2vh)] font-black tracking-[0.15em] text-amber-300">
              <Trophy className="h-[1.1em] w-[1.1em]" /> PERTO DE GANHAR
            </p>
            {bingo.length > 0 && (
              <p
                style={{ animation: "bingo-pisca 1.2s ease-out infinite" }}
                className="mt-[1.2vh] rounded-[1vw] bg-amber-400 px-[1vw] py-[1vh] text-center text-[min(3.6vw,5.5vh)] font-black text-blue-950"
              >
                BINGO! {bingo.map((c) => `CARTELA ${c.identificacao}`).join(" · ")}
              </p>
            )}
            <ul className="mt-[1.2vh] space-y-[0.8vh]">
              {perto
                .filter((c) => c.faltam.length > 0)
                .slice(0, 7)
                .map((c) => (
                  <li key={c.id} className="flex items-center gap-[1vw] rounded-[1vw] bg-white px-[1vw] py-[0.8vh] text-blue-950">
                    <span className="min-w-0 flex-1 truncate text-[min(2.2vw,3.6vh)] font-black">CARTELA {c.identificacao}</span>
                    <span className="flex-shrink-0 rounded-full bg-amber-400 px-[0.9vw] py-[0.3vh] text-[min(1.8vw,2.9vh)] font-black tabular-nums">
                      {c.faltam.length === 1 ? "FALTA 1" : `FALTAM ${c.faltam.length}`}
                    </span>
                  </li>
                ))}
            </ul>
            {perto.filter((c) => c.faltam.length > 0).length > 7 && (
              <p className="mt-[1vh] text-center text-[min(1.6vw,2.6vh)] font-semibold text-blue-200">
                e mais {perto.filter((c) => c.faltam.length > 0).length - 7} cartelas
              </p>
            )}
          </div>
        </aside>
      )}
      </div>

      {/* Embaixo: as bolas que já saíram, na ordem de chamada */}
      {bolas.length > 0 && (
        <footer className="border-t border-white/10 bg-black/25 px-[3vw] py-[2vh]">
          <p className="mb-[1vh] text-[clamp(12px,1.2vw,24px)] font-bold tracking-[0.25em] text-blue-300">
            NÚMEROS SORTEADOS, NA ORDEM
          </p>
          <ol className="flex flex-wrap gap-[0.6vw]">
            {bolas.map((b) => {
              const ultima = b.id === daVez?.id;
              return (
                <li
                  key={b.id}
                  style={{
                    width: tamanhoBolinha,
                    height: tamanhoBolinha,
                    fontSize: `calc(${tamanhoBolinha} * 0.42)`,
                    animation: ultima ? "bingo-pisca 1.4s ease-out 3" : undefined,
                  }}
                  className={cn(
                    "flex items-center justify-center rounded-full font-black tabular-nums",
                    ultima ? "bg-amber-400 text-blue-950" : "bg-white text-blue-900"
                  )}
                >
                  {b.numero}
                </li>
              );
            })}
          </ol>
        </footer>
      )}

      {semRede && (
        <p className="absolute bottom-3 right-4 rounded-lg bg-black/40 px-3 py-1 text-sm text-amber-200">
          Sem conexão — tentando de novo...
        </p>
      )}
    </main>
  );
}
