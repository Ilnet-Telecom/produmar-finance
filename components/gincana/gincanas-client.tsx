"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronRight, Gavel, Plus, Users } from "lucide-react";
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
import { cn, formatBRL, formatDate, parseMoney } from "@/lib/utils";
import { criarGincana } from "@/app/(app)/gincana/actions";

export interface GincanaDaLista {
  id: string;
  nome: string;
  valor_inicial: number;
  created_at: string;
  participantes: number;
}

/** Um nome por linha (também aceita vírgula ou ponto e vírgula). */
export function nomesDaLista(texto: string): string[] {
  return texto
    .split(/[\n;,]+/)
    .map((n) => n.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function GincanasClient({
  gincanas,
  migrationPendente,
}: {
  gincanas: GincanaDaLista[];
  migrationPendente: boolean;
}) {
  const [nova, setNova] = useState(false);

  return (
    <div className="mx-auto max-w-3xl space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium text-produmar-800 dark:text-slate-100">Gincana</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Leilão com dinheiro de brincadeira: você cobra no caixa, o participante paga pelo celular
          </p>
        </div>
        {!migrationPendente && (
          <Button onClick={() => setNova(true)} className="h-11 text-base sm:h-10 sm:text-sm">
            <Plus className="h-4 w-4" />
            Nova gincana
          </Button>
        )}
      </div>

      {migrationPendente && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>Rode a migration 164 no Supabase para a gincana funcionar.</span>
        </p>
      )}

      {!migrationPendente && gincanas.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-slate-900">
          <Gavel className="mx-auto h-10 w-10 text-fuchsia-600 dark:text-fuchsia-400" />
          <p className="mt-2 font-semibold text-slate-800 dark:text-slate-100">Nenhuma gincana ainda</p>
          <p className="mx-auto max-w-sm text-sm text-slate-500 dark:text-slate-400">
            Crie a gincana com o nome dos participantes. Cada um ganha uma carteira no celular com o
            mesmo valor para gastar no leilão.
          </p>
          <Button onClick={() => setNova(true)} className="mt-4 h-11">
            <Plus className="h-4 w-4" /> Nova gincana
          </Button>
        </div>
      )}

      <div className="space-y-2">
        {gincanas.map((g) => (
          <Link
            key={g.id}
            href={`/gincana/${g.id}`}
            className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/60"
          >
            <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-900/40 dark:text-fuchsia-400">
              <Gavel className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{g.nome}</span>
              <span className="flex flex-wrap gap-x-3 text-sm text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" /> {g.participantes}{" "}
                  {g.participantes === 1 ? "participante" : "participantes"}
                </span>
                <span>{formatBRL(g.valor_inicial)} cada</span>
                <span>{formatDate(g.created_at)}</span>
              </span>
            </span>
            <ChevronRight className="h-5 w-5 flex-shrink-0 text-slate-400" />
          </Link>
        ))}
      </div>

      <NovaGincanaDialog open={nova} onClose={() => setNova(false)} />
    </div>
  );
}

type Campo = "nome" | "valor" | "participantes";
type Dados = Record<Campo, string>;

const PASSOS: PassoDef<Campo>[] = [
  {
    campo: "nome",
    secao: "Gincana",
    pergunta: "Nome da gincana",
    tipo: "texto",
    obrigatorio: true,
    placeholder: "ex: Gincana de fim de ano",
  },
  {
    campo: "valor",
    secao: "Gincana",
    pergunta: "Quanto cada participante recebe?",
    tipo: "dinheiro",
    obrigatorio: true,
    dica: "Dinheiro de brincadeira, sem valor. Todo mundo começa com o mesmo saldo.",
  },
  {
    campo: "participantes",
    secao: "Participantes",
    pergunta: "Nome dos participantes — um por linha",
    tipo: "longo",
    obrigatorio: true,
    placeholder: "João\nMaria\nEquipe Azul",
    dica: "Pode ser uma pessoa ou uma equipe. Dá para incluir mais gente depois.",
    mostrar: (v) => {
      const n = nomesDaLista(v);
      return n.length ? `${n.length} — ${n.join(", ")}` : "";
    },
  },
];

const VAZIO: Dados = { nome: "", valor: "2.617,00", participantes: "" };

function NovaGincanaDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [isPending, startTransition] = useTransition();
  const [indo, setIndo] = useState(false);
  const ocupado = isPending || indo;
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Dados>(VAZIO);

  useEffect(() => {
    if (!open) return;
    setDados(VAZIO);
    setErro(null);
    setIndo(false);
  }, [open]);

  const fluxo = usePassoAPasso(PASSOS, dados, open, false);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    const nomes = nomesDaLista(dados.participantes);
    if (!dados.nome.trim() || parseMoney(dados.valor) <= 0 || nomes.length === 0) {
      setErro("Preencha o nome, o valor e pelo menos um participante.");
      return;
    }
    startTransition(async () => {
      const r = await criarGincana({
        nome: dados.nome,
        valorInicial: parseMoney(dados.valor),
        participantes: nomes,
      });
      const falha = actionError(r);
      if (falha || !("id" in r)) {
        setErro(falha ?? "Não foi possível criar a gincana.");
        return;
      }
      // Navegação inteira, não router.push: no Next 14.2 o refresh da lista que
      // a action pede (revalidatePath) chegava depois do push e voltava a tela
      // para /gincana vazia. O diálogo fica em "Criando..." até a gincana abrir.
      setIndo(true);
      window.location.assign(`/gincana/${r.id}`);
    });
  }

  const nomes = nomesDaLista(dados.participantes);
  const total = nomes.length * parseMoney(dados.valor);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 dark:text-slate-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-900/30 dark:text-fuchsia-400">
              <Gavel className="h-4 w-4" />
            </span>
            {fluxo.naRevisao ? "Revisar a gincana" : "Nova gincana"}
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
              passo.campo === "participantes" && nomes.length > 0 ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {nomes.length} {nomes.length === 1 ? "participante" : "participantes"} ·{" "}
                  {formatBRL(total)} em carteiras
                </p>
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
                disabled={ocupado}
                className={cn(FOOTER_CANCEL, "h-11 sm:h-10")}
              >
                Voltar
              </Button>
              <Button
                type="button"
                onClick={salvar}
                disabled={ocupado || fluxo.faltando.length > 0}
                className={cn(FOOTER_SUBMIT, "h-11 sm:h-10")}
              >
                {ocupado ? "Criando..." : "Criar gincana"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
