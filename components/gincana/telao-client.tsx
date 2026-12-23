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

// OS SONS DO TELÃO — som de impacto, de programa de auditório, feito na hora
// pelo navegador (sem arquivo de áudio):
//   bola do bingo: rufar de tambor que cresce + BUM grave + acorde de metais;
//   lance: BUM + acorde curto de metais;
//   arremate: rufar + BUM + fanfarra de três acordes subindo;
//   pagamento: BUM + acorde maior longo com brilho de pratos.
export type Som = "lance" | "arremate" | "pago" | "bola";

// a saída: tudo passa por um limitador, para o BUM não estourar a caixa de som
const saidas = new WeakMap<AudioContext, AudioNode>();
function saidaDe(ctx: AudioContext): AudioNode {
  const pronta = saidas.get(ctx);
  if (pronta) return pronta;
  const entrada = ctx.createGain();
  entrada.gain.value = 0.9;
  const limite = ctx.createDynamicsCompressor();
  limite.threshold.value = -10;
  limite.knee.value = 6;
  limite.ratio.value = 12;
  limite.attack.value = 0.003;
  limite.release.value = 0.25;
  entrada.connect(limite).connect(ctx.destination);
  saidas.set(ctx, entrada);
  return entrada;
}

// ruído branco (tambor e prato), feito uma vez por tela
const ruidos = new WeakMap<AudioContext, AudioBuffer>();
function ruidoDe(ctx: AudioContext): AudioBuffer {
  const pronto = ruidos.get(ctx);
  if (pronto) return pronto;
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  ruidos.set(ctx, buf);
  return buf;
}

/** O BUM: bumbo grave que cai de tom, com o estalo do ataque. */
function bum(ctx: AudioContext, saida: AudioNode, t: number, forca = 1) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(170, t);
  osc.frequency.exponentialRampToValueAtTime(42, t + 0.4);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(1.1 * forca, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
  osc.connect(g).connect(saida);
  osc.start(t);
  osc.stop(t + 1);
  ruido(ctx, saida, t, 0.06, "highpass", 1800, 0.5 * forca);
}

/** Um golpe de ruído filtrado: caixa do tambor ou prato. */
function ruido(
  ctx: AudioContext,
  saida: AudioNode,
  t: number,
  dura: number,
  tipo: BiquadFilterType,
  freq: number,
  volume: number
) {
  const src = ctx.createBufferSource();
  src.buffer = ruidoDe(ctx);
  const filtro = ctx.createBiquadFilter();
  filtro.type = tipo;
  filtro.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(volume, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dura);
  src.connect(filtro).connect(g).connect(saida);
  src.start(t, Math.random());
  src.stop(t + dura + 0.05);
}

/** Rufar de tambor que acelera e cresce até o BUM. */
function rufar(ctx: AudioContext, saida: AudioNode, t: number, dura: number) {
  let x = 0;
  while (x < dura) {
    const p = x / dura;
    ruido(ctx, saida, t + x, 0.07, "bandpass", 1500 + p * 1500, 0.12 + p * 0.45);
    x += 0.075 - p * 0.05;
  }
}

/** Acorde de metais: serras desafinadas de leve, com o brilho abrindo e fechando. */
function metais(ctx: AudioContext, saida: AudioNode, t: number, freqs: number[], dura: number, volume = 0.22) {
  const filtro = ctx.createBiquadFilter();
  filtro.type = "lowpass";
  filtro.Q.value = 2;
  filtro.frequency.setValueAtTime(600, t);
  filtro.frequency.exponentialRampToValueAtTime(5200, t + 0.05);
  filtro.frequency.exponentialRampToValueAtTime(1400, t + dura);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(volume, t + 0.025);
  g.gain.setValueAtTime(volume * 0.8, t + dura * 0.5);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dura);
  filtro.connect(g).connect(saida);
  for (const f of freqs) {
    for (const desafina of [-7, 0, 7]) {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = f;
      osc.detune.value = desafina;
      osc.connect(filtro);
      osc.start(t);
      osc.stop(t + dura + 0.05);
    }
  }
}

// os acordes (Hz): dó maior, fá maior, sol maior, dó maior agudo
const DO = [261.6, 329.6, 392, 523.3];
const FA = [349.2, 440, 523.3, 698.5];
const SOL = [392, 493.9, 587.3, 784];
const DO_ALTO = [523.3, 659.3, 784, 1046.5];

export function tocarSom(ctx: AudioContext | null, som: Som) {
  if (!ctx) return;
  const saida = saidaDe(ctx);
  const t = ctx.currentTime + 0.04;
  if (som === "bola") {
    rufar(ctx, saida, t, 0.7);
    bum(ctx, saida, t + 0.72, 1);
    ruido(ctx, saida, t + 0.72, 1.4, "highpass", 6000, 0.25);
    metais(ctx, saida, t + 0.72, DO_ALTO, 1.1);
  } else if (som === "lance") {
    bum(ctx, saida, t, 0.9);
    metais(ctx, saida, t, SOL, 0.45, 0.2);
  } else if (som === "arremate") {
    rufar(ctx, saida, t, 0.6);
    bum(ctx, saida, t + 0.62, 1);
    metais(ctx, saida, t + 0.62, DO, 0.28);
    metais(ctx, saida, t + 0.92, FA, 0.28);
    bum(ctx, saida, t + 1.22, 1);
    ruido(ctx, saida, t + 1.22, 1.6, "highpass", 6000, 0.3);
    metais(ctx, saida, t + 1.22, DO_ALTO, 1.4);
  } else {
    bum(ctx, saida, t, 1);
    ruido(ctx, saida, t, 1.8, "highpass", 7000, 0.3);
    metais(ctx, saida, t, DO_ALTO, 1.6, 0.2);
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
