"use client";

import { useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, Loader2 } from "lucide-react";
import { diaDaPresenca, horaDaPresenca, limiteDaAntecedencia, MINUTOS_ANTES } from "@/lib/gincana";
import {
  estadoDaPresenca,
  registrarChegada,
  type ChegadaRegistrada,
  type EstadoDaPresenca,
} from "@/app/presenca/[token]/actions";

// ─────────────────────────────────────────────────────────────────────────────
// REGISTRAR A CHEGADA, no celular do membro (migration 179)
// ─────────────────────────────────────────────────────────────────────────────
// Uma pergunta por vez: a equipe, o nome, e o botão que registra. Depois fica
// a confirmação com a hora; abrir o QR de novo mostra a mesma confirmação.
// ─────────────────────────────────────────────────────────────────────────────

const LINHA =
  "flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-left text-lg font-semibold text-slate-900 active:bg-blue-50 disabled:bg-blue-600 disabled:text-blue-200";

export function PresencaClient({ token, inicial }: { token: string; inicial: EstadoDaPresenca | { error: string } }) {
  const [estado, setEstado] = useState(inicial);
  const [minha, setMinha] = useState<ChegadaRegistrada | null>("error" in inicial ? null : inicial.minha);
  const [equipeId, setEquipeId] = useState<string | null>(null);
  const [membroId, setMembroId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);

  if ("error" in estado) {
    return (
      <Tela>
        <h1 className="text-2xl font-bold">Registrar chegada</h1>
        <p className="text-lg text-blue-50">{estado.error}</p>
      </Tela>
    );
  }

  const equipe = estado.equipes.find((e) => e.id === equipeId) ?? null;
  const membro = equipe?.membros.find((m) => m.id === membroId) ?? null;

  async function registrar() {
    if (!membro || gravando) return;
    setGravando(true);
    setErro(null);
    try {
      const r = await registrarChegada(token, membro.id);
      if ("ok" in r) setMinha(r.chegada);
      else {
        setErro(r.error);
        const novo = await estadoDaPresenca(token);
        if (!("error" in novo)) {
          setEstado(novo);
          if (novo.minha) setMinha(novo.minha);
        }
      }
    } catch {
      setErro("Sem internet agora. Tente de novo.");
    }
    setGravando(false);
  }

  if (minha) {
    const chegou = new Date(minha.chegou_em).getTime();
    const situacao =
      chegou <= limiteDaAntecedencia(estado.inicio)
        ? `Chegou com ${MINUTOS_ANTES} minutos ou mais de antecedência.`
        : chegou <= new Date(estado.inicio).getTime()
        ? "Chegou antes do início."
        : "Chegou depois do início: a presença fica registrada, mas não conta para os pontos.";
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-emerald-700 px-5 py-10 text-center text-white">
        <CheckCircle2 className="h-20 w-20" />
        <h1 className="text-2xl font-bold">Chegada registrada</h1>
        <p className="text-6xl font-bold tabular-nums">{horaDaPresenca(minha.chegou_em, true)}</p>
        <p className="text-xl font-semibold">{minha.nome}</p>
        <p className="text-lg text-emerald-50">{minha.equipe}</p>
        <p className="max-w-sm text-base text-emerald-50">{situacao}</p>
      </main>
    );
  }

  return (
    <Tela>
      <div>
        <h1 className="text-2xl font-bold">{estado.prova}</h1>
        <p className="flex items-center gap-1.5 text-base text-blue-50">
          <Clock className="h-4 w-4" /> {diaDaPresenca(estado.inicio)}, início às {horaDaPresenca(estado.inicio)}
        </p>
      </div>

      {erro && <p className="rounded-xl bg-red-100 px-4 py-3 text-base font-semibold text-red-800">{erro}</p>}

      {!equipe ? (
        <>
          <h2 className="text-xl font-semibold">Qual é a sua equipe?</h2>
          <div className="space-y-2">
            {estado.equipes.map((e) => (
              <button key={e.id} type="button" className={LINHA} onClick={() => { setEquipeId(e.id); setErro(null); }}>
                {e.nome} <ChevronRight className="h-5 w-5 flex-shrink-0 text-slate-400" />
              </button>
            ))}
          </div>
          {estado.equipes.length === 0 && <p className="text-base text-blue-50">Nenhuma equipe cadastrada. Avise o organizador.</p>}
        </>
      ) : !membro ? (
        <>
          <Voltar onClick={() => { setEquipeId(null); setErro(null); }} />
          <h2 className="text-xl font-semibold">{equipe.nome}: qual é o seu nome?</h2>
          <div className="space-y-2">
            {equipe.membros.map((m) => (
              <button key={m.id} type="button" disabled={m.chegou} className={LINHA} onClick={() => { setMembroId(m.id); setErro(null); }}>
                {m.nome}
                {m.chegou ? <span className="text-sm font-normal">já chegou</span> : <ChevronRight className="h-5 w-5 flex-shrink-0 text-slate-400" />}
              </button>
            ))}
          </div>
          <p className="text-base text-blue-50">Seu nome não está na lista? Avise o organizador para ele incluir.</p>
        </>
      ) : (
        <>
          <Voltar onClick={() => { setMembroId(null); setErro(null); }} />
          <div className="rounded-2xl bg-white px-5 py-6 text-center text-slate-900">
            <p className="text-2xl font-bold">{membro.nome}</p>
            <p className="text-lg text-slate-600">{equipe.nome}</p>
          </div>
          <button
            type="button"
            onClick={registrar}
            disabled={gravando}
            className="flex h-16 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-xl font-bold text-white disabled:opacity-70"
          >
            {gravando ? <Loader2 className="h-6 w-6 animate-spin" /> : <CheckCircle2 className="h-6 w-6" />}
            {gravando ? "Registrando..." : "Registrar minha chegada"}
          </button>
          <p className="text-base text-blue-50">Cada celular registra uma pessoa só.</p>
        </>
      )}
    </Tela>
  );
}

function Tela({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-[100dvh] bg-blue-700 px-5 py-8 text-white">
      <div className="mx-auto max-w-md space-y-4">{children}</div>
    </main>
  );
}

function Voltar({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="-ml-1 inline-flex h-11 items-center gap-1 text-base font-semibold">
      <ChevronLeft className="h-5 w-5" /> Voltar
    </button>
  );
}
