"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import QRCode from "qrcode";
import { Check, Copy, Dices, Gavel, Loader2, Share2, Trash2, Trophy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { actionError } from "@/lib/action-result";
import { liberarCelular, removerParticipante } from "@/app/(app)/gincana/actions";
import type { GincanaParticipante, GincanaPonto, GincanaProvaTipo } from "@/lib/types";

// ─────────────────────────────────────────────────────────────────────────────
// O que as telas da gincana usam em comum (migrations 164 e 165)
// ─────────────────────────────────────────────────────────────────────────────

const INTERVALO_MS = 3000;

/**
 * A tela pede o estado de novo a cada poucos segundos (só com a tela à vista):
 * o que o participante paga pelo celular aparece sozinho no caixa e no placar.
 */
export function useAtualizacao<T>(
  inicial: T,
  buscar: () => Promise<T | { error: string }>
): { estado: T; semRede: boolean; atualizar: () => Promise<void> } {
  const [estado, setEstado] = useState<T>(inicial);
  const [semRede, setSemRede] = useState(false);
  const ocupado = useRef(false);
  const buscarRef = useRef(buscar);
  buscarRef.current = buscar;

  const atualizar = useCallback(async () => {
    if (ocupado.current) return;
    ocupado.current = true;
    try {
      const r = await buscarRef.current();
      if (r && !(typeof r === "object" && "error" in (r as object))) {
        setEstado(r as T);
        setSemRede(false);
      } else setSemRede(true);
    } catch {
      setSemRede(true);
    } finally {
      ocupado.current = false;
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") atualizar();
    }, INTERVALO_MS);
    const aoVoltar = () => document.visibilityState === "visible" && atualizar();
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [atualizar]);

  return { estado, semRede, atualizar };
}

export function AvisoSemRede({ semRede }: { semRede: boolean }) {
  if (!semRede) return null;
  return (
    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-400">
      Sem conexão agora — a tela pode estar desatualizada.
    </p>
  );
}

export function AvisoDeErro({ erro, onFechar }: { erro: string | null; onFechar?: () => void }) {
  if (!erro) return null;
  return (
    <p className="flex items-start justify-between gap-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400">
      <span>{erro}</span>
      {onFechar && (
        <button type="button" onClick={onFechar} aria-label="Fechar aviso">
          <X className="h-4 w-4" />
        </button>
      )}
    </p>
  );
}

/** O ícone e o nome de cada tipo de prova. */
export const TIPOS_DE_PROVA: Record<GincanaProvaTipo, { rotulo: string; Icone: typeof Gavel }> = {
  pontos: { rotulo: "Prova com pontos", Icone: Trophy },
  leilao: { rotulo: "Leilão", Icone: Gavel },
  bingo: { rotulo: "Bingo", Icone: Dices },
};

/** "12" · "12,5" · "−3" */
export function formatarPontos(n: number): string {
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

export interface LinhaDoPlacar {
  participante: GincanaParticipante;
  total: number;
  posicao: number;
}

/** O placar: a soma dos pontos de cada um, do maior para o menor (empate divide a posição). */
export function montarPlacar(participantes: GincanaParticipante[], pontos: GincanaPonto[]): LinhaDoPlacar[] {
  const soma = new Map<string, number>();
  for (const p of pontos) soma.set(p.participante_id, (soma.get(p.participante_id) ?? 0) + Number(p.pontos));
  const linhas = participantes
    .map((p) => ({ participante: p, total: Math.round((soma.get(p.id) ?? 0) * 100) / 100, posicao: 0 }))
    .sort((a, b) => b.total - a.total || a.participante.ordem - b.participante.ordem);
  linhas.forEach((l, i) => {
    l.posicao = i > 0 && l.total === linhas[i - 1].total ? linhas[i - 1].posicao : i + 1;
  });
  return linhas;
}

function linkDaCarteira(token: string): string {
  return `${window.location.origin}/carteira/${token}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// A CARTEIRA DE UM PARTICIPANTE — o QR e o link para abrir no celular dele.
// O participante é do leilão e a carteira vale só nele (migration 167).
// ─────────────────────────────────────────────────────────────────────────────

export function CarteiraDialog({
  participante,
  podeTirar,
  rodape,
  onClose,
  onFeito,
}: {
  participante: GincanaParticipante | null;
  /** Sem item arrematado: dá para tirar do leilão. */
  podeTirar: boolean;
  /** Uma linha embaixo do QR (o saldo no leilão, por exemplo). */
  rodape?: string;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const link = participante ? linkDaCarteira(participante.token) : "";

  useEffect(() => {
    setCopiado(false);
    setErro(null);
    setQr(null);
    if (!link) return;
    QRCode.toDataURL(link, { margin: 1, width: 560, errorCorrectionLevel: "M" })
      .then(setQr)
      .catch(() => setQr(null));
  }, [link]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
    } catch {
      setErro("Não deu para copiar. Segure o dedo no link para copiar.");
    }
  }

  async function compartilhar() {
    if (!participante) return;
    const texto = `${participante.nome}, esta é a sua carteira do leilão (dinheiro de brincadeira): ${link}`;
    try {
      if (navigator.share) await navigator.share({ title: "Carteira do leilão", text: texto });
      else window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank");
    } catch {
      /* fechou o compartilhar */
    }
  }

  function liberar() {
    if (!participante) return;
    if (!confirm(`Liberar o nome de ${participante.nome} para outro celular? O celular que está com a carteira agora perde o acesso. O saldo não muda.`)) return;
    startTransition(async () => {
      const falha = actionError(await liberarCelular(participante.id));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  function remover() {
    if (!participante) return;
    if (!confirm(`Tirar ${participante.nome} do leilão?`)) return;
    startTransition(async () => {
      const falha = actionError(await removerParticipante(participante.id));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  return (
    <Dialog open={!!participante} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="dark:text-slate-100">Carteira de {participante?.nome}</DialogTitle>
        </DialogHeader>
        {participante && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Peça para {participante.nome} apontar a câmera do celular para o QR. A carteira abre sem
              senha e vale para este leilão — quem tiver este link usa a carteira, então mande só
              para ele.
            </p>
            <div className="mx-auto aspect-square w-full max-w-[280px] rounded-2xl bg-white p-3">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt={`QR da carteira de ${participante.nome}`} className="h-full w-full" />
              ) : (
                <div className="flex h-full items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                </div>
              )}
            </div>
            {rodape && (
              <p className="text-center text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                {rodape}
              </p>
            )}
            <p className="break-all rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {link}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" className="h-11 flex-1" onClick={copiar}>
                {copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copiado ? "Copiado" : "Copiar link"}
              </Button>
              <Button className="h-11 flex-1" onClick={compartilhar}>
                <Share2 className="h-4 w-4" /> Enviar
              </Button>
            </div>
            <AvisoDeErro erro={erro} />
            {participante.aparelho && (
              <Button variant="outline" className="h-11 w-full" onClick={liberar} disabled={isPending}>
                {isPending ? "Liberando..." : "Liberar para outro celular"}
              </Button>
            )}
            {podeTirar && (
              <button
                type="button"
                onClick={remover}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 text-sm text-red-600 hover:underline dark:text-red-400"
              >
                <Trash2 className="h-4 w-4" /> Tirar do leilão
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
