import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { MedidorDeCerca } from "@/components/obras/medidor-de-cerca";
import { TecnicoMedicoesTopo } from "@/components/tecnico/tecnico-medicoes-topo";
import type { Medicao } from "@/lib/types";

export const dynamic = "force-dynamic";

/** MEDIR CERCA do encarregado de obra — só as cercas que ele mediu. */
export default async function TecnicoMedirCercaPage() {
  const profile = await getProfile();
  if (!profile) redirect("/login");
  if (profile.role !== "tecnico" && profile.role !== "admin") redirect("/inicio");

  const supabase = createClient();
  const { data } = await supabase
    .from("medicoes")
    .select("*")
    .eq("created_by", profile.id)
    .order("created_at", { ascending: false });
  const salvas = ((data as Medicao[]) ?? []).filter((m) => m.tipo === "cerca");

  return (
    <div className="space-y-4 animate-fade-in max-w-md mx-auto">
      <TecnicoMedicoesTopo ativa="cerca" />
      <div>
        <h1 className="text-xl font-medium text-produmar-800 dark:text-slate-100">Medir cerca</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Marque o começo e o fim da cerca pelo GPS — o sistema dá a metragem
        </p>
      </div>
      <MedidorDeCerca salvas={salvas} />
    </div>
  );
}
