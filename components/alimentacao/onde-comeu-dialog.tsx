"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, HardHat, History, MapPin, Search } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { paraBusca } from "@/lib/utils";
import type { DiaristaDia, SupplyObraSector } from "@/lib/types";
import type { OndeComeu } from "@/app/(app)/alimentacao/actions";

// ─────────────────────────────────────────────────────────────────────────────
// ONDE ELE TRABALHOU HOJE — a obra e o setor da quentinha (migration 157)
// ─────────────────────────────────────────────────────────────────────────────
// Tocou no nome para marcar a comida: primeiro a obra (só as em andamento),
// depois o setor dela, se tiver. Um toque em cada — a tela já marca. A obra
// leva a refeição para o custo dela, e a diária do colaborador entra na mesma
// obra e setor.
// ─────────────────────────────────────────────────────────────────────────────

/** Obra em andamento, do jeito enxuto que esta tela precisa. */
export interface ObraDaComida {
  id: string;
  name: string;
  client?: string | null;
}

/** A diária do mês, do jeito enxuto que a Alimentação precisa (157). */
export type DiariaDaComida = Pick<
  DiaristaDia,
  "id" | "diarista_id" | "work_date" | "half_day" | "acerto_id" | "origem" | "a_confirmar"
>;

interface Props {
  open: boolean;
  onClose: () => void;
  /** "BRUNO" ou "os 5" — de quem é a comida. */
  quem: string;
  /** Vários de uma vez: a pergunta vai no plural. */
  plural?: boolean;
  /** O dia da tela é hoje? Senão a pergunta diz "nesse dia". */
  ehHoje?: boolean;
  obras: ObraDaComida[];
  setores: SupplyObraSector[];
  /** Onde ele comeu da última vez: vira o primeiro botão. */
  ultima?: OndeComeu | null;
  onEscolher: (onde: OndeComeu) => void;
}

export function OndeComeuDialog({
  open,
  onClose,
  quem,
  plural,
  ehHoje = true,
  obras,
  setores,
  ultima,
  onEscolher,
}: Props) {
  const [obraId, setObraId] = useState<string | null>(null);
  const [busca, setBusca] = useState("");

  useEffect(() => {
    if (!open) return;
    setObraId(null);
    setBusca("");
  }, [open]);

  const nomeObra = useMemo(() => new Map(obras.map((o) => [o.id, o.name])), [obras]);
  const nomeSetor = useMemo(() => new Map(setores.map((s) => [s.id, s.name])), [setores]);

  const setoresDaObra = useMemo(
    () => (obraId ? setores.filter((s) => s.obra_id === obraId) : []),
    [setores, obraId]
  );

  const obrasFiltradas = useMemo(() => {
    const q = paraBusca(busca.trim());
    if (!q) return obras;
    return obras.filter((o) => paraBusca(`${o.name} ${o.client ?? ""}`).includes(q));
  }, [obras, busca]);

  /** A última obra dele ainda está em andamento? Só aí vira atalho. */
  const atalho =
    ultima && nomeObra.has(ultima.obra_id)
      ? {
          ...ultima,
          // setor que saiu da obra (ou foi desativado) não volta no atalho
          sector_id: ultima.sector_id && nomeSetor.has(ultima.sector_id) ? ultima.sector_id : null,
        }
      : null;

  function escolherObra(id: string) {
    const temSetor = setores.some((s) => s.obra_id === id);
    if (!temSetor) {
      onEscolher({ obra_id: id, sector_id: null });
      return;
    }
    setObraId(id);
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="dark:text-slate-100 pr-6">
            {obraId
              ? "Em qual setor?"
              : `Onde ${quem} ${plural ? "trabalharam" : "trabalhou"} ${ehHoje ? "hoje" : "nesse dia"}?`}
          </DialogTitle>
        </DialogHeader>

        {!obraId ? (
          <div className="space-y-3">
            {atalho && (
              <button
                type="button"
                onClick={() => onEscolher(atalho)}
                className="w-full flex items-center gap-3 rounded-xl border border-orange-300 bg-orange-50 px-3 py-3 text-left active:scale-[0.99] transition dark:border-orange-900/60 dark:bg-orange-950/30"
              >
                <History className="w-5 h-5 text-orange-600 dark:text-orange-400 flex-shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-medium text-orange-700 dark:text-orange-400">
                    Mesmo lugar da última vez
                  </span>
                  <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {nomeObra.get(atalho.obra_id)}
                    {atalho.sector_id ? ` · ${nomeSetor.get(atalho.sector_id)}` : ""}
                  </span>
                </span>
              </button>
            )}

            {obras.length > 6 && (
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <Input
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar obra..."
                  className="pl-9 h-11 text-base"
                />
              </div>
            )}

            {obras.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6">
                Nenhuma obra em andamento. Cadastre a obra em Obras para mandar a comida para ela.
              </p>
            ) : (
              <div className="space-y-2">
                {obrasFiltradas.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => escolherObra(o.id)}
                    className="w-full flex items-center gap-3 min-h-[52px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-left active:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:active:bg-slate-800 transition-colors"
                  >
                    <HardHat className="w-4 h-4 text-produmar-600 dark:text-produmar-400 flex-shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {o.name}
                      </span>
                      {o.client && (
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {o.client}
                        </span>
                      )}
                    </span>
                    {setores.some((s) => s.obra_id === o.id) && (
                      <ChevronRight className="w-4 h-4 text-slate-300 flex-shrink-0" />
                    )}
                  </button>
                ))}
                {obrasFiltradas.length === 0 && (
                  <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-4">
                    Nenhuma obra com esse nome.
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <HardHat className="w-3.5 h-3.5" />
              {nomeObra.get(obraId)}
            </p>
            <div className="space-y-2">
              {setoresDaObra.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onEscolher({ obra_id: obraId, sector_id: s.id })}
                  className="w-full flex items-center gap-3 min-h-[52px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-left active:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:active:bg-slate-800 transition-colors"
                >
                  <MapPin className="w-4 h-4 text-produmar-600 dark:text-produmar-400 flex-shrink-0" />
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {s.name}
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => onEscolher({ obra_id: obraId, sector_id: null })}
                className="w-full min-h-[48px] rounded-xl border border-dashed border-slate-300 text-sm font-medium text-slate-500 dark:border-slate-700 dark:text-slate-400"
              >
                Sem setor — só a obra
              </button>
            </div>
            <button
              type="button"
              onClick={() => setObraId(null)}
              className="inline-flex items-center gap-1 text-sm font-medium text-produmar-600 dark:text-produmar-400"
            >
              <ChevronLeft className="w-4 h-4" />
              Outra obra
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
