import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { MedicoesClient } from "@/components/medicoes/medicoes-client";
import { TecnicoMedicoesTopo } from "@/components/tecnico/tecnico-medicoes-topo";
import type { Medicao } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * MEDIÇÕES DO ENCARREGADO DE OBRA — o lote medido pelo GPS, na tela dele. Só
 * aparece o que ELE mediu; no escritório essas medidas ficam numa aba com o
 * nome dele, separadas das do dono (migration 162).
 */
export default async function TecnicoMedicoesPage() {
  const profile = await getProfile();
  if (!profile) redirect("/login");
  if (profile.role !== "tecnico" && profile.role !== "admin") redirect("/inicio");

  const supabase = createClient();
  const { data, error } = await supabase
    .from("medicoes")
    .select("*")
    .eq("created_by", profile.id)
    .order("created_at", { ascending: false });

  const lotes = ((data as Medicao[]) ?? []).filter((m) => m.tipo !== "cerca");
  return (
    <MedicoesClient
      medicoes={lotes}
      migrationPendente={!!error}
      rota="/tecnico/medicoes"
      topo={<TecnicoMedicoesTopo ativa="lote" />}
    />
  );
}
