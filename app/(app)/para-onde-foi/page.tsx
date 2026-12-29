import { createClient } from "@/lib/supabase/server";
import { ParaOndeFoiClient } from "@/components/para-onde-foi/para-onde-foi-client";
import type { Category, CostCenter } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ParaOndeFoiPage(
  props: {
    searchParams: Promise<{ m?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const supabase = createClient();

  const today = new Date();
  const month =
    searchParams.m ??
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;

  const [year, monthNum] = month.split("-").map(Number);
  const startDate = `${month}-01`;
  const endDate = new Date(year, monthNum, 0).toISOString().split("T")[0];

  const [transactionsRes, categoriesRes, costCentersRes] = await Promise.all([
    supabase
      .from("transactions")
      .select("*, categories(name, color, type), cost_centers(name)")
      .eq("type", "saida")
      .neq("status", "cancelado")
      .gte("due_date", startDate)
      .lte("due_date", endDate)
      .order("amount", { ascending: false }),
    supabase.from("categories").select("*").eq("type", "saida").order("name"),
    supabase.from("cost_centers").select("*").eq("active", true).order("name"),
  ]);

  return (
    <ParaOndeFoiClient
      transactions={transactionsRes.data ?? []}
      categories={(categoriesRes.data as Category[]) ?? []}
      costCenters={(costCentersRes.data as CostCenter[]) ?? []}
      month={month}
    />
  );
}
