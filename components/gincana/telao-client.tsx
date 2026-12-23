"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Expand, Gavel, Hourglass } from "lucide-react";
import { cn } from "@/lib/utils";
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
          {!telaCheia && (
            <button
              type="button"
              onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)}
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
            <p className="mt-[4vh] text-[clamp(28px,5.5vw,120px)] font-extrabold leading-none">{arremate.nome}</p>
            <p className="mt-[2vh] text-[clamp(28px,6vw,130px)] font-black tabular-nums leading-none">
              <span className="mr-[1vw] align-middle text-[0.4em] font-bold text-blue-200">ILNET</span>
              {numeroIlnet(arremate.valor)}
            </p>
            <p className="mt-[4vh] flex items-center justify-center gap-3 text-[clamp(18px,2.2vw,46px)] font-semibold text-blue-200">
              <Hourglass className="h-[1em] w-[1em] animate-pulse" /> aguardando o pagamento
            </p>
          </div>
        ) : (
          <div className="w-full">
            <p className="text-[clamp(16px,1.8vw,40px)] font-bold tracking-[0.3em] text-blue-300">EM LEILÃO</p>
            <p key={item.id} style={ENTRADA} className="mt-[1vh] break-words text-[clamp(36px,6.5vw,150px)] font-black leading-[1.05]">
              {item.nome}
            </p>
            {maior ? (
              <div key={maior.id} style={ENTRADA} className="mt-[4vh]">
                <p className="text-[clamp(16px,2vw,44px)] font-bold tracking-[0.25em] text-blue-200">LANCE ATUAL</p>
                <p className="text-[clamp(48px,11vw,240px)] font-black tabular-nums leading-none">
                  <span className="mr-[1vw] align-middle text-[0.35em] font-bold text-blue-200">ILNET</span>
                  {numeroIlnet(maior.valor)}
                </p>
                <p className="mt-[1.5vh] text-[clamp(26px,4.5vw,100px)] font-extrabold leading-none text-amber-300">{maior.nome}</p>
              </div>
            ) : (
              <div className="mt-[4vh]">
                <p className="text-[clamp(16px,2vw,44px)] font-bold tracking-[0.25em] text-blue-200">LANCE INICIAL</p>
                <p className="text-[clamp(44px,9vw,200px)] font-black tabular-nums leading-none">
                  <span className="mr-[1vw] align-middle text-[0.35em] font-bold text-blue-200">ILNET</span>
                  {numeroIlnet(item.lance_inicial)}
                </p>
                <p className="mt-[2vh] text-[clamp(18px,2.2vw,46px)] text-blue-200">Quem dá o primeiro lance?</p>
              </div>
            )}
            {anteriores.length > 0 && (
              <ul className="mx-auto mt-[4vh] flex max-w-[80vw] flex-wrap justify-center gap-[1vw]">
                {anteriores.map((l) => (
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
