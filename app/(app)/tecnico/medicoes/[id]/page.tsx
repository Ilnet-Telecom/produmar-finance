import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { EditorDeMedicao } from "@/components/medicoes/editor-de-medicao";
import type { Medicao } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Abrir uma medição DELE: rever o mapa, mexer nos pontos, corrigir o nome. */
export default async function TecnicoMedicaoPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const profile = await getProfile();
  if (!profile) redirect("/login");

  const supabase = createClient();
  const { data } = await supabase
    .from("medicoes")
    .select("*")
    .eq("id", params.id)
    .maybeSingle<Medicao>();

  // só a que ele mesmo mediu (o admin, conferindo, abre qualquer uma)
  if (!data || (profile.role !== "admin" && data.created_by !== profile.id)) {
    return (
      <div className="space-y-3 py-10 text-center">
        <p className="text-slate-600 dark:text-slate-300">Medição não encontrada.</p>
        <Link href="/tecnico/medicoes" className="text-sm font-medium text-produmar-600 underline">
          Voltar para Medições
        </Link>
      </div>
    );
  }

  if (data.tipo === "cerca") redirect("/tecnico/medicoes/cerca");

  return <EditorDeMedicao medicao={data} rota="/tecnico/medicoes" />;
}
