"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Expand, Gavel, Hourglass, Volume2, VolumeX } from "lucide-react";
import { cn } from "@/lib/utils";
import { BotaoVoltar } from "./botao-voltar";
import { formatIlnet, numeroIlnet } from "@/lib/gincana";
import { estadoDoTelao, type ArremateDoTelao, type EstadoDoTelao } from "@/app/telao/[token]/actions";

// ─────────────────────────────────────────────────────────────────────────────
// O TELÃO DO LEILÃO (migration 170)
// ─────────────────────────────────────────────────────────────────────────────
// Tela grande, para projetor ou TV: o item que o leiloeiro pôs no telão, o
// lance atual (quem e quanto), os lances anteriores, o "ARREMATADO!" com quem
// levou e por quanto, e o "PAGAMENTO CONFIRMADO" quando o arrematador paga.
// Atualiza sozinha a cada 2 segundos. Não tem botão de mexer em nada.
// ─────────────────────────────────────────────────────────────────────────────

const INTERVALO_MS = 2000;
const AVISO_MS = 9000;

// OS SONS DO TELÃO — um carrilhão feito na hora pelo navegador, sem arquivo de
// áudio. Cada nota é um sino: o tom com os harmônicos de sino, que soam juntos
// e vão sumindo devagar, com um eco leve de salão.
//   lance: "dim-dom" de dois sinos · arremate: quatro sinos subindo ·
//   pagamento: um acorde de sinos · bola do bingo: três sinos de carrilhão.
export type Som = "lance" | "arremate" | "pago" | "bola";

// nota: frequência (Hz), quando toca (s depois do início), quanto dura soando (s)
const NOTAS: Record<Som, { f: number; t: number; d: number }[]> = {
  lance: [
    { f: 784, t: 0, d: 1.6 }, // sol
    { f: 1047, t: 0.22, d: 2.2 }, // dó
  ],
  arremate: [
    { f: 523, t: 0, d: 1.4 }, // dó
    { f: 659, t: 0.2, d: 1.4 }, // mi
    { f: 784, t: 0.4, d: 1.6 }, // sol
    { f: 1047, t: 0.62, d: 2.6 }, // dó
  ],
  pago: [
    { f: 523, t: 0, d: 2.6 },
    { f: 659, t: 0.06, d: 2.6 },
    { f: 784, t: 0.12, d: 2.6 },
    { f: 1047, t: 0.35, d: 3 },
  ],
  bola: [
    { f: 659, t: 0, d: 1.8 }, // mi
    { f: 831, t: 0.28, d: 1.8 }, // sol#
    { f: 988, t: 0.56, d: 2.8 }, // si
  ],
};

// os harmônicos de um sino: proporção da frequência, volume e quanto dura (fração da nota)
const SINO = [
  { r: 1, g: 0.6, d: 1 },
  { r: 2, g: 0.28, d: 0.7 },
  { r: 2.76, g: 0.16, d: 0.5 },
  { r: 4.07, g: 0.08, d: 0.35 },
  { r: 5.43, g: 0.04, d: 0.25 },
];

// a saída de som com o eco de salão, montada uma vez por tela
const saidas = new WeakMap<AudioContext, AudioNode>();
function saidaDe(ctx: AudioContext): AudioNode {
  const pronta = saidas.get(ctx);
  if (pronta) return pronta;
  const entrada = ctx.createGain();
  entrada.gain.value = 0.55;
  const limite = ctx.createDynamicsCompressor();
  limite.threshold.value = -14;
  limite.ratio.value = 6;
  // eco: duas repetições suaves que vão se apagando
  const eco = ctx.createDelay(1);
  eco.delayTime.value = 0.19;
  const volta = ctx.createGain();
  volta.gain.value = 0.32;
  const abafa = ctx.createBiquadFilter();
  abafa.type = "lowpass";
  abafa.frequency.value = 2600;
  entrada.connect(limite);
  entrada.connect(eco);
  eco.connect(abafa).connect(volta).connect(eco);
  volta.connect(limite);
  limite.connect(ctx.destination);
  saidas.set(ctx, entrada);
  return entrada;
}

export function tocarSom(ctx: AudioContext | null, som: Som) {
  if (!ctx) return;
  const saida = saidaDe(ctx);
  const agora = ctx.currentTime + 0.03;
  for (const n of NOTAS[som]) {
    for (const h of SINO) {
      const inicio = agora + n.t;
      const dura = n.d * h.d;
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = n.f * h.r;
      // a batida do sino: sobe num instante e some devagar
      ganho.gain.setValueAtTime(0.0001, inicio);
      ganho.gain.exponentialRampToValueAtTime(h.g * 0.35, inicio + 0.008);
      ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + dura);
      osc.connect(ganho).connect(saida);
      osc.start(inicio);
      osc.stop(inicio + dura + 0.05);
    }
  }
}

const ENTRADA = { animation: "telao-entra 0.55s cubic-bezier(.2,.9,.3,1.2)" } as const;

export function TelaoClient({
  token,
  inicial,
}: {
  token: string;
  inicial: EstadoDoTelao | { error: string };
}) {
  const [estado, setEstado] = useState<EstadoDoTelao | null>("error" in inicial ? null : inicial);
  const [erroLink, setErroLink] = useState<string | null>("error" in inicial ? inicial.error : null);
  const [semRede, setSemRede] = useState(false);
  const [aviso, setAviso] = useState<ArremateDoTelao | null>(null);
  const [telaCheia, setTelaCheia] = useState(false);
  const ocupado = useRef(false);
  const jaAbriu = useRef(estado !== null);
  // o som: o navegador só deixa tocar depois de um toque na tela
  const audio = useRef<AudioContext | null>(null);
  const [somLigado, setSomLigado] = useState(false);
  const ultimoLance = useRef<string | null>("error" in inicial ? null : inicial.lances[0]?.id ?? null);
  const ultimoArremate = useRef<string | null>("error" in inicial ? null : inicial.arremate?.id ?? null);

  function ligarSom() {
    try {
      if (!audio.current) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audio.current = new Ctx();
      }
      audio.current.resume().catch(() => undefined);
      setSomLigado(true);
      tocarSom(audio.current, "lance");
    } catch {
      setSomLigado(false);
    }
  }

  const pagosVistos = useRef(new Set(("error" in inicial ? [] : inicial.pagamentos).map((p) => p.id)));

  const atualizar = useCallback(async () => {
    if (ocupado.current) return;
    ocupado.current = true;
    try {
      const r = await estadoDoTelao(token);
      if (!r) setSemRede(true);
      else if ("error" in r) {
        if (!jaAbriu.current) setErroLink(r.error);
        else setSemRede(true);
      } else {
        // pagamento novo: o aviso grande de confirmação
        const novo = r.pagamentos.find((p) => !pagosVistos.current.has(p.id));
        if (jaAbriu.current && novo) setAviso(novo);
        // o alerta: pagamento, arremate ou lance novo (um som por vez, o mais importante)
        const lanceNovo = r.lances[0]?.id ?? null;
        const arremateNovo = r.arremate?.id ?? null;
        if (jaAbriu.current) {
          if (novo) tocarSom(audio.current, "pago");
          else if (arremateNovo && arremateNovo !== ultimoArremate.current) tocarSom(audio.current, "arremate");
          else if (lanceNovo && lanceNovo !== ultimoLance.current) tocarSom(audio.current, "lance");
        }
        ultimoLance.current = lanceNovo;
        ultimoArremate.current = arremateNovo;
        pagosVistos.current = new Set(r.pagamentos.map((p) => p.id));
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
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), AVISO_MS);
    return () => clearTimeout(t);
  }, [aviso]);

  useEffect(() => {
    const mudou = () => setTelaCheia(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", mudou);
    return () => document.removeEventListener("fullscreenchange", mudou);
  }, []);

  if (!estado) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-blue-950 p-10 text-center text-white">
        <div>
          <Gavel className="mx-auto h-16 w-16 text-blue-300" />
          <p className="mt-4 text-3xl font-bold">{erroLink ?? "Abrindo o telão..."}</p>
          {erroLink && <p className="mt-2 text-lg text-blue-200">Peça o link do telão ao leiloeiro.</p>}
        </div>
      </main>
    );
  }

  const { item, lances, arremate } = estado;
  const maior = lances[0] ?? null;
  const anteriores = lances.slice(1, 5);

  return (
    <main className="relative flex min-h-screen flex-col overflow-hidden bg-gradient-to-br from-blue-950 via-blue-900 to-blue-800 text-white">
      <style>{`
        @keyframes telao-entra { from { opacity: 0; transform: scale(.8) } to { opacity: 1; transform: scale(1) } }
        @keyframes telao-sobe { from { opacity: 0; transform: translateY(40px) } to { opacity: 1; transform: translateY(0) } }
      `}</style>

      {/* Topo: o leilão e a moeda */}
      <header className="flex items-center justify-between gap-4 px-[3vw] pt-[2.5vh]">
        <div className="flex min-w-0 items-center gap-3">
          {!telaCheia && <BotaoVoltar para="/gincana" fecharAba escuro />}
          <span className="flex h-[5vh] w-[5vh] min-h-10 min-w-10 flex-shrink-0 items-center justify-center rounded-xl bg-white/15">
            <Gavel className="h-[60%] w-[60%]" />
          </span>
          <p className="truncate text-[clamp(20px,2.4vw,48px)] font-extrabold tracking-wide">{estado.leilao}</p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-4">
          {estado.itensTotal > 0 && (
            <p className="text-[clamp(14px,1.4vw,28px)] font-semibold text-blue-200 tabular-nums">
              {estado.itensVendidos} de {estado.itensTotal} itens arrematados
            </p>
          )}
          <p className="rounded-full bg-white/15 px-4 py-1.5 text-[clamp(14px,1.4vw,28px)] font-bold tracking-widest">MOEDA ILNET</p>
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

      {/* O centro: o item e o que está acontecendo com ele */}
      <section className="flex flex-1 flex-col items-center justify-center px-[4vw] py-[3vh] text-center">
        {!item ? (
          <div style={ENTRADA}>
            <Gavel className="mx-auto h-[14vh] w-[14vh] text-blue-300" />
            <p className="mt-[3vh] text-[clamp(28px,5vw,110px)] font-black leading-tight">Aguardando o próximo item</p>
            <p className="mt-2 text-[clamp(16px,2vw,40px)] text-blue-200">O leilão já vai continuar</p>
          </div>
        ) : arremate?.situacao === "paga" ? (
          <div key={`pago-${arremate.id}`} style={ENTRADA} className="w-full">
            <p className="text-[clamp(18px,2.4vw,52px)] font-bold tracking-[0.2em] text-emerald-300">{item.nome}</p>
            <CheckCircle2 className="mx-auto mt-[2vh] h-[16vh] w-[16vh] text-emerald-400" />
            <p className="mt-[2vh] text-[clamp(32px,6vw,130px)] font-black leading-none text-emerald-300">PAGAMENTO CONFIRMADO</p>
            <p className="mt-[3vh] text-[clamp(24px,4vw,90px)] font-extrabold">{arremate.nome}</p>
            <p className="text-[clamp(20px,3vw,64px)] font-bold tabular-nums text-emerald-200">pagou {formatIlnet(arremate.valor)}</p>
          </div>
        ) : arremate ? (
          <div key={`arremate-${arremate.id}`} style={ENTRADA} className="w-full">
            <p className="text-[clamp(18px,2.4vw,52px)] font-bold tracking-[0.2em] text-amber-300">{item.nome}</p>
            <p className="mt-[1vh] flex items-center justify-center gap-[2vw] text-[clamp(36px,8vw,170px)] font-black leading-none text-amber-300">
              <Gavel className="h-[1em] w-[1em]" /> ARREMATADO!
            </p>
            <p className="mt-[3vh] break-words text-[min(9vw,13vh)] font-black leading-[0.95]">{arremate.nome}</p>
            <p className="mt-[2vh] whitespace-nowrap text-[min(12vw,18vh)] font-black tabular-nums leading-none text-amber-300">
              <span className="mr-[1vw] align-middle text-[0.4em] font-bold text-blue-200">IL$</span>
              {numeroIlnet(arremate.valor)}
            </p>
            <p className="mt-[4vh] flex items-center justify-center gap-3 text-[clamp(18px,2.2vw,46px)] font-semibold text-blue-200">
              <Hourglass className="h-[1em] w-[1em] animate-pulse" /> aguardando o pagamento
            </p>
          </div>
        ) : (
          <div className="w-full">
            <p key={item.id} style={ENTRADA} className="break-words text-[min(4vw,6vh)] font-black leading-tight">
              <span className="mr-[1vw] text-[0.6em] font-bold tracking-[0.25em] text-blue-300">EM LEILÃO</span>
              {item.nome}
            </p>
            {maior ? (
              // o lance atual em destaque: quem ofertou e quanto, num cartão branco que se lê de longe
              <div
                key={maior.id}
                style={ENTRADA}
                className="mx-auto mt-[3vh] w-full max-w-[92vw] rounded-[3vw] bg-white px-[3vw] py-[3vh] text-blue-950 shadow-2xl ring-[0.6vw] ring-amber-400"
              >
                <p className="text-[min(2.2vw,3.5vh)] font-black tracking-[0.3em] text-blue-700">LANCE ATUAL</p>
                <p className="mt-[1vh] break-words text-[min(9vw,13vh)] font-black uppercase leading-[0.95]">{maior.nome}</p>
                <p className="mt-[1.5vh] whitespace-nowrap text-[min(14vw,20vh)] font-black tabular-nums leading-none text-blue-700">
                  <span className="mr-[1.5vw] align-middle text-[0.35em] font-extrabold text-blue-500">IL$</span>
                  {numeroIlnet(maior.valor)}
                </p>
              </div>
            ) : (
              <div className="mt-[4vh]">
                <p className="text-[clamp(16px,2vw,44px)] font-bold tracking-[0.25em] text-blue-200">LANCE INICIAL</p>
                <p className="whitespace-nowrap text-[min(12vw,18vh)] font-black tabular-nums leading-none">
                  <span className="mr-[1vw] align-middle text-[0.35em] font-bold text-blue-200">IL$</span>
                  {numeroIlnet(item.lance_inicial)}
                </p>
                <p className="mt-[2vh] text-[clamp(18px,2.2vw,46px)] text-blue-200">Quem dá o primeiro lance?</p>
              </div>
            )}
            {anteriores.length > 0 && (
              <ul className="mx-auto mt-[3vh] flex max-w-[80vw] flex-wrap justify-center gap-[1vw]">
                {anteriores.slice(0, 3).map((l) => (
                  <li
                    key={l.id}
                    className="rounded-2xl bg-white/10 px-[1.5vw] py-[1vh] text-[clamp(14px,1.6vw,34px)] font-semibold text-blue-100 tabular-nums"
                  >
                    {l.nome} · {formatIlnet(l.valor)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Embaixo: os últimos arremates */}
      {estado.ultimos.length > 0 && (
        <footer className="border-t border-white/10 bg-black/20 px-[3vw] py-[1.8vh]">
          <ul className="flex flex-wrap items-center gap-x-[2vw] gap-y-2 text-[clamp(13px,1.3vw,28px)]">
            <li className="font-bold tracking-widest text-blue-300">ÚLTIMOS ARREMATES</li>
            {estado.ultimos.slice(0, 6).map((a) => (
              <li key={a.id} className="flex items-center gap-2 font-semibold">
                {a.situacao === "paga" ? (
                  <CheckCircle2 className="h-[1.1em] w-[1.1em] text-emerald-400" />
                ) : (
                  <Hourglass className="h-[1.1em] w-[1.1em] text-amber-300" />
                )}
                <span>{a.item}</span>
                <span className="text-blue-200">— {a.nome} — {formatIlnet(a.valor)}</span>
              </li>
            ))}
          </ul>
        </footer>
      )}

      {/* O aviso grande quando um pagamento é confirmado (de outro item que não o do centro) */}
      {aviso && aviso.item_id !== item?.id && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[12vh] flex justify-center px-[4vw]">
          <div
            key={aviso.id}
            style={{ animation: "telao-sobe .5s ease-out" }}
            className="flex items-center gap-[2vw] rounded-3xl bg-emerald-600 px-[3vw] py-[2.5vh] shadow-2xl ring-4 ring-emerald-300/60"
          >
            <CheckCircle2 className="h-[8vh] w-[8vh] flex-shrink-0" />
            <div className="text-left">
              <p className="text-[clamp(20px,3vw,64px)] font-black leading-none">PAGAMENTO CONFIRMADO</p>
              <p className="mt-[1vh] text-[clamp(16px,2vw,44px)] font-semibold">
                {aviso.nome} pagou {formatIlnet(aviso.valor)} · {aviso.item}
              </p>
            </div>
          </div>
        </div>
      )}

      {semRede && (
        <p className={cn("absolute bottom-3 right-3 rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-semibold text-amber-950")}>
          Sem conexão — tentando de novo...
        </p>
      )}
    </main>
  );
}
