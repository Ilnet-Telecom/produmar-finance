"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, Wallet } from "lucide-react";
import {
  carteiraDesteCelular,
  entradaDoLeilao,
  escolherMeuNome,
  type EntradaDoLeilao,
} from "@/app/carteira/leilao/[token]/actions";

// ─────────────────────────────────────────────────────────────────────────────
// ENTRAR NO LEILÃO, no celular do participante (migration 181)
// ─────────────────────────────────────────────────────────────────────────────
// Uma pergunta só, o nome, e o botão que abre a carteira. O nome fica preso a
// este celular: abrir o QR de novo cai direto na mesma carteira.
// ─────────────────────────────────────────────────────────────────────────────

const CHAVE = "gincana_leilao_aparelho";

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();

function lerAparelho(): string | null {
  try {
    return localStorage.getItem(CHAVE);
  } catch {
    return null;
  }
}

/**
 * A identidade deste celular é guardada ANTES de escolher o nome: se a resposta
 * se perder na internet ruim, tentar de novo cai na mesma carteira.
 */
function criarAparelho(): string {
  const novo = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(CHAVE, novo);
  } catch {
    /* sem armazenamento: vale só enquanto a página está aberta */
  }
  return novo;
}

export function EntradaDoLeilaoClient({ token, inicial }: { token: string; inicial: EntradaDoLeilao | { error: string } }) {
  const [estado, setEstado] = useState(inicial);
  const [aparelho, setAparelho] = useState<string | null>(null);
  const [procurando, setProcurando] = useState(true);
  const [busca, setBusca] = useState("");
  const [escolhidoId, setEscolhidoId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState(false);

  useEffect(() => {
    let vale = true;
    const id = lerAparelho();
    setAparelho(id);
    if (!id) {
      setProcurando(false);
      return;
    }
    carteiraDesteCelular(token, id)
      .then((r) => {
        if (!vale) return;
        if (r.carteira) window.location.replace(`/carteira/${r.carteira}`);
        else setProcurando(false);
      })
      .catch(() => vale && setProcurando(false));
    return () => {
      vale = false;
    };
  }, [token]);

  if ("error" in estado) {
    return (
      <Tela>
        <h1 className="text-2xl font-bold">Leilão</h1>
        <p className="text-lg text-blue-50">{estado.error}</p>
      </Tela>
    );
  }

  if (procurando) {
    return (
      <Tela>
        <p className="flex items-center gap-2 text-lg">
          <Loader2 className="h-5 w-5 animate-spin" /> Abrindo...
        </p>
      </Tela>
    );
  }

  const achados = estado.participantes.filter((p) => semAcento(p.nome).includes(semAcento(busca)));
  const escolhido = estado.participantes.find((p) => p.id === escolhidoId) ?? null;

  async function abrir() {
    if (!escolhido || abrindo) return;
    setAbrindo(true);
    setErro(null);
    const id = aparelho ?? criarAparelho();
    setAparelho(id);
    try {
      const r = await escolherMeuNome(token, escolhido.id, id);
      if ("carteira" in r) {
        window.location.replace(`/carteira/${r.carteira}`);
        return;
      }
      setErro(r.error);
      setEscolhidoId(null);
      const novo = await entradaDoLeilao(token);
      if (!("error" in novo)) setEstado(novo);
    } catch {
      setErro("Sem internet agora. Tente de novo.");
    }
    setAbrindo(false);
  }

  return (
    <Tela>
      <h1 className="text-2xl font-bold">{estado.leilao}</h1>
      {erro && (
        <p role="alert" className="rounded-xl bg-red-100 px-4 py-3 text-base font-semibold text-red-800">
          {erro}
        </p>
      )}

      {!escolhido ? (
        <>
          <h2 className="text-xl font-semibold">Qual é o seu nome?</h2>
          {estado.participantes.length > 8 && (
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Procurar meu nome"
              aria-label="Procurar meu nome"
              autoComplete="off"
              className="h-14 w-full rounded-xl bg-white px-4 text-lg text-slate-900 placeholder:text-slate-500"
            />
          )}
          <div className="space-y-2">
            {achados.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={p.ocupado}
                onClick={() => {
                  setEscolhidoId(p.id);
                  setErro(null);
                }}
                className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-left text-lg font-semibold text-slate-900 active:bg-blue-50 disabled:bg-blue-800 disabled:text-blue-100"
              >
                {p.nome}
                {p.ocupado ? (
                  <span className="flex-shrink-0 text-sm font-normal">já entrou</span>
                ) : (
                  <ChevronRight className="h-5 w-5 flex-shrink-0 text-slate-400" />
                )}
              </button>
            ))}
          </div>
          <p className="text-base text-blue-50">
            {achados.length === 0 ? "Nenhum nome encontrado. " : ""}Seu nome não está na lista, ou aparece “já entrou” e não foi
            você? Avise o leiloeiro.
          </p>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setEscolhidoId(null)}
            disabled={abrindo}
            className="-ml-1 inline-flex h-11 items-center gap-1 text-base font-semibold"
          >
            <ChevronLeft className="h-5 w-5" /> Voltar
          </button>
          <div className="rounded-2xl bg-white px-5 py-6 text-center text-slate-900">
            <p className="text-lg text-slate-600">Você é</p>
            <p className="text-2xl font-bold">{escolhido.nome}?</p>
          </div>
          <button
            type="button"
            onClick={abrir}
            disabled={abrindo}
            className="flex h-16 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-xl font-bold text-white disabled:opacity-70"
          >
            {abrindo ? <Loader2 className="h-6 w-6 animate-spin" /> : <Wallet className="h-6 w-6" />}
            {abrindo ? "Abrindo..." : "Sim, abrir minha carteira"}
          </button>
          <p className="text-base text-blue-50">Este nome fica preso ao seu celular. Cada celular abre uma carteira só.</p>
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
