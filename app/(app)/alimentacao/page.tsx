import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { AlimentacaoClient } from "@/components/alimentacao/alimentacao-client";
import type {
  AlimentacaoPessoa,
  AlimentacaoRefeicao,
  SupplyObraSector,
} from "@/lib/types";
import type { ColaboradorDaFicha } from "@/components/alimentacao/pessoa-dialog";
import type { DiariaDaComida, ObraDaComida } from "@/components/alimentacao/onde-comeu-dialog";

export const dynamic = "force-dynamic";

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * ALIMENTAÇÃO — a lista de quem come o bandeco e, para cada dia, quem comeu.
 * A conta do mês (quantas refeições saíram) é o que mede o custo da comida.
 *
 * O dia da tela vem em ?d=AAAA-MM-DD; sem ele, é hoje no horário daqui (o
 * servidor roda em UTC, e depois das 21h o UTC já está no dia seguinte).
 * Carrega as refeições do MÊS desse dia: andar de um dia para o outro dentro
 * do mês é só na tela, sem ir ao servidor.
 */
export default async function AlimentacaoPage(
  props: {
    searchParams: Promise<{ d?: string; v?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const supabase = createClient();

  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(
    new Date()
  );
  const dia = searchParams.d && DATA.test(searchParams.d) ? searchParams.d : hoje;
  const [ano, mes] = dia.split("-").map(Number);
  const de = `${dia.slice(0, 7)}-01`;
  const ate = `${dia.slice(0, 7)}-${String(new Date(ano, mes, 0).getDate()).padStart(2, "0")}`;

  const [pessoasRes, refeicoes, profile, configRes, obrasRes, setoresRes, fichasRes, diasRes] =
    await Promise.all([
      supabase.from("alimentacao_pessoas").select("*").order("nome", { ascending: true }),
      refeicoesDoMes(supabase, de, ate),
      getProfile(),
      // o valor de cada refeição hoje (155); sem a config, R$ 15,00
      supabase.from("alimentacao_config").select("valor_refeicao").eq("id", 1).maybeSingle(),
      // onde a pessoa trabalhou (157): só as obras em andamento e seus setores
      supabase
        .from("supply_obras")
        .select("id, name, client")
        .eq("active", true)
        .order("name", { ascending: true }),
      supabase
        .from("supply_obra_sectors")
        .select("*")
        .eq("active", true)
        .order("name", { ascending: true }),
      // as fichas de Colaboradores, para ligar a pessoa (157)
      supabase
        .from("diaristas")
        .select("id, name, profession, active")
        .order("name", { ascending: true }),
      // as diárias do mês, para mostrar a azul (a confirmar) ao lado do nome
      supabase
        .from("diarista_dias")
        .select("id, diarista_id, work_date, half_day, acerto_id, origem, a_confirmar")
        .gte("work_date", de)
        .lte("work_date", ate)
        .limit(5000),
    ]);
  const valorConfig = Number(
    (configRes.data as { valor_refeicao?: number } | null)?.valor_refeicao
  );
  const valorRefeicao = Number.isFinite(valorConfig) && valorConfig >= 0 ? valorConfig : 15;

  const role = profile?.role as string | undefined;
  const podeMarcar =
    role === "admin" ||
    role === "financeiro" ||
    ((role === "operador" || role === "encarregado") &&
      (profile?.allowed_modules ?? []).includes("diaristas"));

  return (
    <AlimentacaoClient
      // trocar de mês monta a tela de novo, com as marcações daquele mês
      key={dia.slice(0, 7)}
      pessoas={(pessoasRes.data as AlimentacaoPessoa[]) ?? []}
      refeicoes={refeicoes}
      diaInicial={dia}
      hoje={hoje}
      abaInicial={searchParams.v === "mes" ? "mes" : "dia"}
      podeMarcar={podeMarcar}
      valorRefeicao={valorRefeicao}
      migrationPendente={!!pessoasRes.error}
      obras={(obrasRes.data as ObraDaComida[]) ?? []}
      setores={(setoresRes.data as SupplyObraSector[]) ?? []}
      colaboradores={((fichasRes.data as (ColaboradorDaFicha & { active?: boolean })[]) ?? []).filter(
        (c) => c.active !== false
      )}
      // sem a 157 a coluna a_confirmar não existe e a consulta volta vazia
      diarias={(diasRes.data as DiariaDaComida[]) ?? []}
    />
  );
}

/**
 * Todas as refeições do mês. O Supabase devolve no máximo 1000 linhas por
 * pedido — 40 pessoas × 26 dias já passa disso —, então vem em lotes.
 */
async function refeicoesDoMes(
  supabase: ReturnType<typeof createClient>,
  de: string,
  ate: string
): Promise<AlimentacaoRefeicao[]> {
  const todas: AlimentacaoRefeicao[] = [];
  const LOTE = 1000;
  // a obra e o setor vêm da 157; sem ela, cai na consulta antiga
  let colunas = "pessoa_id, data, valor, obra_id, sector_id";
  for (let i = 0; i < 50_000; i += LOTE) {
    let { data, error } = await supabase
      .from("alimentacao_refeicoes")
      .select(colunas)
      .gte("data", de)
      .lte("data", ate)
      .order("data", { ascending: true })
      .order("pessoa_id", { ascending: true })
      .range(i, i + LOTE - 1);
    if (error && i === 0 && colunas.includes("obra_id")) {
      colunas = "pessoa_id, data, valor";
      ({ data, error } = await supabase
        .from("alimentacao_refeicoes")
        .select(colunas)
        .gte("data", de)
        .lte("data", ate)
        .order("data", { ascending: true })
        .order("pessoa_id", { ascending: true })
        .range(i, i + LOTE - 1));
    }
    if (error || !data) break;
    todas.push(
      ...(data as unknown as AlimentacaoRefeicao[]).map((r) => ({
        ...r,
        valor: Number(r.valor ?? 0),
      }))
    );
    if (data.length < LOTE) break;
  }
  return todas;
}
