"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { estadoDaGincana } from "@/app/(app)/gincana/actions";
import { formatarPontos, montarPlacar, useAtualizacao } from "./compartilhado";

type Estado = Exclude<Awaited<ReturnType<typeof estadoDaGincana>>, { error: string }>;

/**
 * O PLACAR GERAL NO TELÃO: a soma de todas as provas, com os pontos de cada uma
 * embaixo do nome da equipe. Atualiza sozinho a cada poucos segundos.
 */
export function PlacarTelao({ inicial }: { inicial: Estado }) {
  const { estado, semRede } = useAtualizacao<Estado>(inicial, () => estadoDaGincana(inicial.gincana.id));
  const { participantes, provas, pontos } = estado;
  const placar = useMemo(() => montarPlacar(participantes, pontos), [participantes, pontos]);
  // só as provas que já têm ponto lançado para alguém
  const pontuadas = provas.filter((p) => pontos.some((x) => x.prova_id === p.id && Number(x.pontos) !== 0));

  return (
    <main className="min-h-[100dvh] bg-blue-950 text-white">
      <div className="mx-auto flex min-h-[100dvh] max-w-[1600px] flex-col justify-center gap-6 px-6 py-6 lg:px-12">
        <h1 className="text-5xl font-extrabold lg:text-7xl">Placar da Gincana</h1>
        {placar.length === 0 && <p className="text-2xl text-blue-100">Nenhuma equipe cadastrada ainda.</p>}
        <ol className="space-y-4">
          {placar.map((l) => {
            const lider = l.posicao === 1 && l.total > 0;
            return (
              <li
                key={l.participante.id}
                className={cn("flex items-center gap-6 rounded-3xl px-6 py-4 lg:px-10", lider ? "bg-yellow-300 text-blue-950" : "bg-blue-800")}
              >
                <span className="w-20 flex-shrink-0 text-5xl font-extrabold tabular-nums">{pontuadas.length > 0 ? `${l.posicao}º` : "–"}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-4xl font-bold lg:text-5xl">{l.participante.nome}</p>
                  {pontuadas.length > 0 && (
                    <p className="mt-1 text-xl font-semibold">
                      {pontuadas
                        .map((p) => {
                          const x = pontos.find((y) => y.prova_id === p.id && y.participante_id === l.participante.id);
                          return `${p.nome}: ${formatarPontos(Number(x?.pontos ?? 0))}`;
                        })
                        .join(" · ")}
                    </p>
                  )}
                </div>
                <span className="flex-shrink-0 text-6xl font-extrabold tabular-nums lg:text-8xl">{formatarPontos(l.total)}</span>
              </li>
            );
          })}
        </ol>
        <p role="status" className="min-h-[1.75rem] text-xl text-yellow-200">
          {semRede && "Sem conexão agora: o placar pode estar desatualizado."}
        </p>
      </div>
    </main>
  );
}
