"use client";

import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * O BOTÃO VOLTAR DA GINCANA — o mesmo em todas as telas.
 *
 * Vai para a tela de cima (`para`): da prova para a Gincana, da Gincana para o
 * início do sistema. No telão, que abre numa aba própria, `fecharAba` fecha a
 * aba e só vai para `para` se o navegador não deixar fechar.
 */
export function BotaoVoltar({
  para,
  rotulo = "Voltar",
  fecharAba = false,
  escuro = false,
  className,
}: {
  para: string;
  rotulo?: string;
  fecharAba?: boolean;
  /** No fundo escuro (telão). */
  escuro?: boolean;
  className?: string;
}) {
  function voltar() {
    if (fecharAba && window.opener) {
      window.close();
      // o navegador não deixou fechar: segue para a tela de cima
      setTimeout(() => window.location.assign(para), 300);
      return;
    }
    // navegação inteira: as telas da gincana se atualizam sozinhas e o
    // router.push do Next 14.2 às vezes ficava para trás
    window.location.assign(para);
  }

  return (
    <button
      type="button"
      onClick={voltar}
      className={cn(
        "inline-flex h-10 flex-shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition-colors",
        escuro
          ? "bg-white/15 text-white hover:bg-white/25"
          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800",
        className
      )}
    >
      <ArrowLeft className="h-4 w-4" /> {rotulo}
    </button>
  );
}
