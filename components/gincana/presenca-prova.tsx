"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import QRCode from "qrcode";
import { CalendarClock, Check, Loader2, Printer, QrCode, Share2, Trophy, UserCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PerguntaDoPasso, RevisaoDosPassos, usePassoAPasso, type PassoDef } from "@/components/ui/passo-a-passo";
import { FOOTER_CANCEL, FOOTER_SUBMIT, STICKY_FOOTER } from "@/components/alugueis/alugueis-shared";
import { actionError } from "@/lib/action-result";
import {
  MINUTOS_ANTES,
  PONTOS_DA_PONTUALIDADE,
  calcularPontualidade,
  diaDaPresenca,
  horaDaPresenca,
  janelaDaPresenca,
  limiteDaAntecedencia,
} from "@/lib/gincana";
import { cn } from "@/lib/utils";
import {
  apagarChegada,
  lancarPontualidade,
  marcarChegada,
  salvarPresenca,
  type EstadoDaProva,
} from "@/app/(app)/gincana/actions";
import { AvisoDeErro, formatarPontos } from "./compartilhado";

// ─────────────────────────────────────────────────────────────────────────────
// A PRESENÇA PELO QR CODE, na tela da prova (migration 179)
// ─────────────────────────────────────────────────────────────────────────────
// O QR para imprimir ou mostrar, quem já chegou e a que horas, a contagem das
// três disputas e o botão que lança os pontos no placar depois do início.
// ─────────────────────────────────────────────────────────────────────────────

const CAIXA = "space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900";

export function PresencaDaProva({ estado, atualizar }: { estado: EstadoDaProva; atualizar: () => Promise<void> }) {
  const { prova, participantes: equipes, membros, presencas, pontos } = estado;
  const token = prova.presenca_token ?? null;
  const inicio = prova.presenca_inicio ?? null;

  const [horario, setHorario] = useState(false);
  const [marcar, setMarcar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [qr, setQr] = useState<string | null>(null);
  const [link, setLink] = useState("");
  // a hora só entra depois de montar: no servidor ela seria outra
  const [agora, setAgora] = useState<number | null>(null);

  useEffect(() => {
    const ler = () => setAgora(Date.now());
    ler();
    const id = setInterval(ler, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!token) return;
    const l = `${window.location.origin}/presenca/${token}`;
    setLink(l);
    QRCode.toDataURL(l, { margin: 1, width: 560, errorCorrectionLevel: "M" }).then(setQr).catch(() => setQr(null));
  }, [token]);

  const r = useMemo(
    () => (inicio ? calcularPontualidade(presencas, inicio, equipes.map((e) => e.id)) : null),
    [presencas, inicio, equipes]
  );

  function rodar(acao: () => Promise<{ ok: true } | { error: string }>) {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await acao());
      if (falha) setErro(falha);
      await atualizar();
    });
  }

  if (!token || !inicio || !r) {
    return (
      <section className={CAIXA}>
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <QrCode className="h-5 w-5 text-blue-600" /> Presença pelo QR code
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Para prova de pontualidade: cada membro aponta a câmera do celular para o QR no local, e o sistema grava a
          hora da chegada e conta os pontos.
        </p>
        <Button className="h-11" onClick={() => setHorario(true)}>
          <QrCode className="h-4 w-4" /> Criar o QR code
        </Button>
        <HorarioDialog aberto={horario} provaId={prova.id} inicio={null} onClose={() => setHorario(false)} onFeito={atualizar} />
      </section>
    );
  }

  const nomeDaEquipe = (id: string) => equipes.find((e) => e.id === id)?.nome ?? "—";
  const nomeDoMembro = (id: string) => membros.find((m) => m.id === id)?.nome ?? "—";
  const chegaram = new Set(presencas.map((p) => p.membro_id));
  const faltam = membros.filter((m) => !chegaram.has(m.id));
  const t = new Date(inicio).getTime();
  const comecou = agora !== null && agora >= t;
  const lancados = new Map(pontos.map((p) => [p.participante_id, p.pontos]));
  const jaLancou = equipes.length > 0 && equipes.every((e) => lancados.get(e.id) === r.equipes[e.id].pontos);
  const quemVence = (ids: string[]) => (ids.length === 0 ? "ninguém ainda" : ids.map(nomeDaEquipe).join(" e "));

  async function enviar() {
    try {
      if (navigator.share) await navigator.share({ title: prova.nome, url: `${link}/cartaz` });
      else await navigator.clipboard.writeText(`${link}/cartaz`);
    } catch {
      /* fechou o compartilhar */
    }
  }

  return (
    <section className={CAIXA}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
          <QrCode className="h-5 w-5 text-blue-600" /> Presença pelo QR code
        </h2>
        <Button variant="outline" className="h-10" onClick={() => setHorario(true)}>
          <CalendarClock className="h-4 w-4" /> Mudar horário
        </Button>
      </div>
      <p className="text-base font-semibold text-slate-800 dark:text-slate-100">
        {diaDaPresenca(inicio)}, início às {horaDaPresenca(inicio)}
      </p>
      <p className="text-sm text-slate-500 dark:text-slate-400">
        O QR aceita registro a partir das {horaDaPresenca(janelaDaPresenca(inicio).abre)} desse dia.
      </p>

      <div className="mx-auto aspect-square w-full max-w-[260px] rounded-2xl bg-white p-3">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qr} alt="QR code para registrar a chegada" className="h-full w-full" />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <Button className="h-11 flex-1" onClick={() => window.open(`/presenca/${token}/cartaz`, "_blank")}>
          <Printer className="h-4 w-4" /> Cartaz para imprimir
        </Button>
        <Button variant="outline" className="h-11" onClick={enviar}>
          <Share2 className="h-4 w-4" /> Enviar cartaz
        </Button>
      </div>

      <AvisoDeErro erro={erro} onFechar={() => setErro(null)} />

      {/* as três disputas */}
      <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
        <Disputa titulo="Membro mais pontual">
          {r.primeiro
            ? `${nomeDoMembro(r.primeiro.membro_id)}, ${horaDaPresenca(r.primeiro.chegou_em, true)} (${nomeDaEquipe(r.primeiro.equipe_id)})`
            : "ninguém ainda"}
        </Disputa>
        <Disputa titulo={`Mais membros até ${horaDaPresenca(limiteDaAntecedencia(inicio))} (${MINUTOS_ANTES} min antes)`}>
          {quemVence(r.venceAntes)}
        </Disputa>
        <Disputa titulo={`Mais membros até ${horaDaPresenca(inicio)} (início)`}>{quemVence(r.venceInicio)}</Disputa>
      </ul>

      <div className="overflow-x-auto">
        <table className="w-full text-sm text-slate-800 dark:text-slate-100">
          <thead className="text-left text-xs text-slate-500 dark:text-slate-400">
            <tr>
              <th className="py-1 pr-2 font-medium">Equipe</th>
              <th className="px-2 py-1 text-right font-medium">Até {horaDaPresenca(limiteDaAntecedencia(inicio))}</th>
              <th className="px-2 py-1 text-right font-medium">Até {horaDaPresenca(inicio)}</th>
              <th className="py-1 pl-2 text-right font-medium">Pontos</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {equipes.map((e) => (
              <tr key={e.id} className="border-t border-slate-100 dark:border-slate-800">
                <td className="py-2 pr-2 font-semibold">{e.nome}</td>
                <td className="px-2 text-right">{r.equipes[e.id].antes}</td>
                <td className="px-2 text-right">{r.equipes[e.id].inicio}</td>
                <td className="pl-2 text-right font-bold">{formatarPontos(r.equipes[e.id].pontos)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        No empate, cada equipe empatada leva os {PONTOS_DA_PONTUALIDADE} pontos.
      </p>

      {jaLancou && comecou ? (
        <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
          <Check className="h-4 w-4" /> Estes pontos já estão no placar.
        </p>
      ) : (
        <Button
          className="h-12 w-full bg-amber-500 text-white hover:bg-amber-600"
          disabled={!comecou || !r.primeiro || isPending}
          onClick={() => rodar(() => lancarPontualidade(prova.id))}
        >
          <Trophy className="h-4 w-4" />
          {comecou ? "Lançar estes pontos no placar" : `Lançar os pontos (libera às ${horaDaPresenca(inicio)})`}
        </Button>
      )}

      {/* quem chegou */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <h3 className="font-semibold text-slate-800 dark:text-slate-100">
          Chegaram {presencas.length} de {membros.length}
        </h3>
        <Button variant="outline" className="h-10" onClick={() => setMarcar(true)} disabled={faltam.length === 0}>
          <UserCheck className="h-4 w-4" /> Marcar sem celular
        </Button>
      </div>
      {membros.length === 0 && (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          As equipes ainda não têm membros. Cadastre os nomes na Gincana, senão ninguém consegue registrar a chegada.
        </p>
      )}
      <ol className="divide-y divide-slate-100 dark:divide-slate-800">
        {presencas.map((p, i) => (
          <li key={p.id} className="flex items-center gap-3 py-2 text-sm text-slate-800 dark:text-slate-100">
            <span className="w-6 flex-shrink-0 text-right tabular-nums text-slate-400">{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{nomeDoMembro(p.membro_id)}</span>
              <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                {nomeDaEquipe(p.equipe_id)}
                {p.manual && " · marcado pelo organizador"}
              </span>
            </span>
            <span className={cn("flex-shrink-0 font-bold tabular-nums", new Date(p.chegou_em).getTime() > t && "text-red-600 dark:text-red-400")}>
              {horaDaPresenca(p.chegou_em, true)}
            </span>
            <button
              type="button"
              aria-label={`Tirar a chegada de ${nomeDoMembro(p.membro_id)}`}
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center text-slate-400 hover:text-red-600"
              disabled={isPending}
              onClick={() =>
                confirm(`Tirar a chegada de ${nomeDoMembro(p.membro_id)}? A hora registrada se perde.`) &&
                rodar(() => apagarChegada(p.id))
              }
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ol>

      <HorarioDialog aberto={horario} provaId={prova.id} inicio={inicio} onClose={() => setHorario(false)} onFeito={atualizar} />

      <Dialog open={marcar} onOpenChange={setMarcar}>
        <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="dark:text-slate-100">Quem chegou sem celular?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500 dark:text-slate-400">Toque no nome: a chegada é gravada com a hora de agora.</p>
          <AvisoDeErro erro={erro} />
          {equipes.map((e) => {
            const dela = faltam.filter((m) => m.equipe_id === e.id);
            if (dela.length === 0) return null;
            return (
              <div key={e.id} className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-600 dark:text-slate-300">{e.nome}</h4>
                <div className="flex flex-wrap gap-2">
                  {dela.map((m) => (
                    <Button key={m.id} variant="outline" className="h-11" disabled={isPending} onClick={() => rodar(() => marcarChegada(prova.id, m.id))}>
                      {m.nome}
                    </Button>
                  ))}
                </div>
              </div>
            );
          })}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Disputa({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <span className="min-w-0">
        <span className="block text-slate-500 dark:text-slate-400">{titulo}</span>
        <span className="block font-semibold text-slate-800 dark:text-slate-100">{children}</span>
      </span>
      <span className="flex-shrink-0 font-bold text-amber-600 dark:text-amber-400">{PONTOS_DA_PONTUALIDADE} pts</span>
    </li>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// O DIA E A HORA DO INÍCIO — uma pergunta por vez
// ─────────────────────────────────────────────────────────────────────────────

type CampoHorario = "dia" | "hora";
const PASSOS: PassoDef<CampoHorario>[] = [
  { campo: "dia", secao: "Início", pergunta: "Que dia é a prova?", tipo: "data", obrigatorio: true },
  {
    campo: "hora",
    secao: "Início",
    pergunta: "A que horas ela começa?",
    tipo: "especial",
    obrigatorio: true,
    especial: (v, mudar) => (
      <Input type="time" value={v} onChange={(e) => mudar(e.target.value)} aria-label="Hora do início" className="h-12 text-base" />
    ),
  },
];

function HorarioDialog({
  aberto,
  provaId,
  inicio,
  onClose,
  onFeito,
}: {
  aberto: boolean;
  provaId: string;
  inicio: string | null;
  onClose: () => void;
  onFeito: () => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<Record<CampoHorario, string>>({ dia: "", hora: "09:00" });

  useEffect(() => {
    if (!aberto) return;
    setErro(null);
    setDados(
      inicio
        ? { dia: diaDaPresenca(inicio).split("/").reverse().join("-"), hora: horaDaPresenca(inicio) }
        : { dia: "", hora: "09:00" }
    );
    // só ao abrir: a tela se atualizando por trás não pode apagar o que se digita
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const fluxo = usePassoAPasso(PASSOS, dados, aberto, !!inicio);
  const { passo, passos, idx } = fluxo;

  function salvar() {
    setErro(null);
    startTransition(async () => {
      const falha = actionError(await salvarPresenca({ provaId, ...dados }));
      if (falha) {
        setErro(falha);
        return;
      }
      onClose();
      await onFeito();
    });
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="dark:text-slate-100">Início da prova</DialogTitle>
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
          />
        ) : (
          <div className="space-y-4">
            <RevisaoDosPassos passos={passos} dados={dados} onEditar={fluxo.editar} />
            <AvisoDeErro erro={erro} />
            <DialogFooter className={STICKY_FOOTER}>
              <Button type="button" variant="outline" onClick={fluxo.voltar} disabled={isPending} className={cn(FOOTER_CANCEL, "h-11 sm:h-10")}>
                Voltar
              </Button>
              <Button type="button" onClick={salvar} disabled={isPending} className={cn(FOOTER_SUBMIT, "h-11 sm:h-10")}>
                {isPending ? "Salvando..." : "Salvar"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
