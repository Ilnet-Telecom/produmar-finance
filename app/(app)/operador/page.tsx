import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUserId, getProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { PAPEIS_QUE_RECEBEM_OS, nomeComPapel, recebeOs } from "@/lib/module-access";
import { OperadorClient } from "@/components/operador/operador-client";
import { COLUNAS_OS_SEM_ASSINATURA } from "@/lib/os-colunas";
import { PreviewBanner } from "@/components/layout/preview-banner";
import type {
  MachineServicoDoOperador,
  MachineServicoPausa,
  MaquinaDaFazenda,
  Profile,
  ServiceOrder,
  ServiceOrderAttachment,
  ServiceOrderForward,
  ServiceOrderItem,
  ServiceOrderTrip,
  ServiceOrderPause,
} from "@/lib/types";

export const dynamic = "force-dynamic";

type OrderWithDetails = ServiceOrder & {
  machines: { name: string; plate: string | null } | null;
  pickup_locations: { name: string } | null;
  service_order_items: (ServiceOrderItem & { products: { name: string } | null })[];
  service_order_trips?: ServiceOrderTrip[];
  service_order_pauses?: ServiceOrderPause[];
  service_order_attachments?: ServiceOrderAttachment[];
  service_order_forwards?: ServiceOrderForward[];
};

export default async function OperadorPage(
  props: {
    searchParams: Promise<{ ver?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const supabase = createClient();

  // Id vem do header que o middleware preencheu — sem ida e volta ao Supabase.
  const meuId = await getCurrentUserId();
  if (!meuId) redirect("/login");

  // VER COMO O OPERADOR: o admin abre o painel de outra pessoa para conferir se
  // a OS chegou, sem precisar da senha dela. Só o admin, e só leitura — a faixa
  // no topo desliga o toque no que vem abaixo. (Iniciar e finalizar já são
  // travados no servidor pelo assigned_to, então nem por fora daria.)
  //
  // O perfil vem do cache da requisição: o layout já buscou.
  const eu = await getProfile();
  const vendoOutro = eu?.role === "admin" && !!searchParams.ver && searchParams.ver !== meuId;
  const userId = vendoOutro ? (searchParams.ver as string) : meuId;

  // Busca OS em aberto (pendente ou em andamento) ENVIADAS para este operador.
  // Isolamento estrito: cada operador só vê o que foi direcionado a ele — a OS
  // de um operador NÃO aparece para outro. OS sem dono (assigned_to NULL) não
  // aparecem em nenhum painel; o escritório precisa enviá-las a alguém.
  // Sem a assinatura da OS (uma imagem por OS — ver lib/os-colunas.ts): o
  // painel não a mostra, e o operador abre esta tela no 4G, no meio da rua.
  const select = `${COLUNAS_OS_SEM_ASSINATURA}, machines(name, plate, tracking_type), pickup_locations(name), service_order_items(*, products(name))`;

  // Histórico: OS que ESTE operador finalizou (somente leitura). Estrito a
  // finalized_by = ele — gravado ao clicar FINALIZAR. Best-effort: se a coluna
  // ainda não existe (migration 030 não aplicada), cai para as OS entregues que
  // estavam atribuídas a ele, que é o mesmo conjunto (encaminhar reatribui antes
  // do fechamento). Sem detalhes aninhados pesados — o toque abre o detalhe.
  const finishedSelect = `${COLUNAS_OS_SEM_ASSINATURA}, machines(name, plate, tracking_type), pickup_locations(name), service_order_items(*, products(name))`;

  // Para quem dá para ENCAMINHAR a OS: os outros operadores e também o admin —
  // quem está na rua às vezes precisa devolver o serviço para o escritório.
  // Usa o service-role porque a RLS de profiles só deixa o admin ver os outros.
  // Best-effort: sem a service key, segue sem a lista (o botão de encaminhar
  // fica sem destinos).
  const operatorsPromise = (async () => {
    try {
      const admin = createAdminClient();
      const { data } = await admin
        .from("profiles")
        .select("id, full_name, email, role")
        .in("role", [...PAPEIS_QUE_RECEBEM_OS])
        .order("full_name", { ascending: true });
      return ((data as Pick<Profile, "id" | "full_name" | "email" | "role">[]) ?? [])
        .filter((p) => p.id !== userId)
        .map((p) => ({ id: p.id, name: nomeComPapel(p.full_name || p.email, p.role) }));
    } catch {
      return [] as { id: string; name: string }[];
    }
  })();

  // Nenhuma depende da outra — vão todas na mesma leva, em vez de uma
  // esperar a outra.
  const [assigned, finished, operators, perfilRes, frotaRes, frotaFeitasRes] =
    await Promise.all([
      supabase
        .from("service_orders")
        .select(select)
        .in("status", ["pendente", "em_andamento"])
        .eq("assigned_to", userId)
        .order("created_at", { ascending: false }),
      supabase
        .from("service_orders")
        .select(finishedSelect)
        .eq("status", "entregue")
        .eq("finalized_by", userId)
        .order("delivery_date", { ascending: false })
        .limit(100),
      operatorsPromise,
      // de quem é o painel: o meu, ou o de quem o admin está olhando
      vendoOutro
        ? supabase.from("profiles").select("*").eq("id", userId).maybeSingle()
        : Promise.resolve({ data: eu }),
      // A OS DE MÁQUINA da ficha do veículo (migrations 073-075), enviada para
      // este operador e ainda em aberto. Best-effort: sem as migrations, a
      // consulta falha e o painel segue igual, só sem esta lista.
      supabase
        .from("machine_servicos")
        .select("*, machines(name, plate, tracking_type)")
        .eq("assigned_to", userId)
        .eq("status", "aberta")
        .order("service_date", { ascending: true })
        // várias no mesmo dia: na ordem em que foram lançadas (manhã, tarde...)
        .order("created_at", { ascending: true }),
      // e o histórico: o que ELE mesmo finalizou na máquina (só leitura)
      supabase
        .from("machine_servicos")
        .select("*, machines(name, plate, tracking_type)")
        .eq("finalized_by", userId)
        .order("finished_at", { ascending: false })
        .limit(50),
    ]);

  // De quem é o painel: o meu perfil, ou o de quem o admin está olhando.
  const profile = (perfilRes.data as Profile | null) ?? null;

  const frotaSemPausas = (frotaRes.data as MachineServicoDoOperador[]) ?? [];

  // As paradas das OS de máquina em aberto — é por elas que o card sabe se o
  // serviço está pausado. Vêm à parte, e não junto na consulta de cima: antes
  // da migration 094 a tabela não existe, e pendurada ali ela derrubaria a
  // lista inteira. Assim, sem a 094, as OS aparecem do mesmo jeito, só sem pausa.
  let pausasDaFrota: MachineServicoPausa[] = [];
  // Onde cada máquina parou: a maior leitura já anotada em qualquer OS dela
  // (o horímetro e o hodômetro só andam para frente). Com várias OS no mesmo
  // dia — 4 h de manhã para um, 2 h à tarde para outro —, a OS seguinte já
  // oferece começar de onde a anterior terminou. Best-effort, como as pausas.
  const ultimaLeitura = new Map<string, { horimetro: number | null; km: number | null }>();
  if (frotaSemPausas.length > 0) {
    const maquinas = [...new Set(frotaSemPausas.map((s) => s.machine_id))];
    const [pausasRes, leiturasRes] = await Promise.all([
      supabase
        .from("machine_servico_pausas")
        .select("*")
        .in(
          "machine_servico_id",
          frotaSemPausas.map((s) => s.id)
        )
        .order("pause_number", { ascending: true }),
      supabase
        .from("machine_servicos")
        .select("machine_id, hourmeter_start, hourmeter_end, km_start, km_end")
        .in("machine_id", maquinas)
        .order("service_date", { ascending: false })
        .limit(500),
    ]);
    if (!pausasRes.error) pausasDaFrota = (pausasRes.data as MachineServicoPausa[]) ?? [];
    if (!leiturasRes.error) {
      const maior = (a: number | null, b: unknown) => {
        const n = b === null || b === undefined ? NaN : Number(b);
        if (!Number.isFinite(n)) return a;
        return a === null || n > a ? n : a;
      };
      for (const r of (leiturasRes.data ?? []) as {
        machine_id: string;
        hourmeter_start: number | null;
        hourmeter_end: number | null;
        km_start: number | null;
        km_end: number | null;
      }[]) {
        const cur = ultimaLeitura.get(r.machine_id) ?? { horimetro: null, km: null };
        cur.horimetro = maior(maior(cur.horimetro, r.hourmeter_start), r.hourmeter_end);
        cur.km = maior(maior(cur.km, r.km_start), r.km_end);
        ultimaLeitura.set(r.machine_id, cur);
      }
    }
    // as leituras da pausa e da volta também contam: a máquina passou por ali
    for (const p of pausasDaFrota) {
      const os = frotaSemPausas.find((s) => s.id === p.machine_servico_id);
      if (!os) continue;
      // a mesma regra do celular: hora é horímetro; km e viagem, o km do painel
      const medeKm =
        os.kind === "km" ||
        os.kind === "viagem" ||
        (os.kind !== "hora" && os.machines?.tracking_type === "km");
      for (const bruto of [p.pause_reading, p.resume_reading]) {
        if (bruto == null) continue;
        const n = Number(bruto);
        if (!Number.isFinite(n)) continue;
        const cur = ultimaLeitura.get(os.machine_id) ?? { horimetro: null, km: null };
        if (medeKm) cur.km = cur.km === null || n > cur.km ? n : cur.km;
        else cur.horimetro = cur.horimetro === null || n > cur.horimetro ? n : cur.horimetro;
        ultimaLeitura.set(os.machine_id, cur);
      }
    }
  }
  const frotaOS = frotaSemPausas.map((s) => ({
    ...s,
    pausas: pausasDaFrota.filter((p) => p.machine_servico_id === s.id),
    ultima_leitura: ultimaLeitura.get(s.machine_id),
  }));
  const frotaFinalizadas = (frotaFeitasRes.data as MachineServicoDoOperador[]) ?? [];

  // SERVIÇO DA FAZENDA (migration 161): as máquinas que ele pode pegar sem OS
  // do escritório — as das categorias liberadas para ele (nenhuma marcada =
  // todas) —, com onde cada uma parou, para o horímetro inicial vir num toque.
  // Best-effort: falhou, o botão simplesmente não aparece.
  let maquinasDaFazenda: MaquinaDaFazenda[] = [];
  // sem a migration 161 a coluna não existe: o botão nem aparece
  const fazendaPronta =
    !!profile &&
    recebeOs(profile.role) &&
    !(await supabase.from("machine_servicos").select("pede_confirmacao").limit(1)).error;
  if (fazendaPronta) {
    const { data: maquinasRes } = await supabase
      .from("machines")
      .select("id, name, plate, category, tracking_type")
      .eq("active", true)
      .order("name");
    const cats = profile.allowed_categories ?? [];
    const liberadas = (
      (maquinasRes as {
        id: string;
        name: string;
        plate: string | null;
        category: string | null;
        tracking_type: string | null;
      }[]) ?? []
    ).filter((m) => cats.length === 0 || (m.category && cats.includes(m.category)));
    if (liberadas.length > 0) {
      const { data: leituras } = await supabase
        .from("machine_servicos")
        .select("machine_id, hourmeter_start, hourmeter_end, km_start, km_end")
        .in(
          "machine_id",
          liberadas.map((m) => m.id)
        )
        .order("service_date", { ascending: false })
        .limit(1000);
      const maior = new Map<string, { h: number | null; km: number | null }>();
      const sobe = (a: number | null, b: unknown) => {
        const n = b === null || b === undefined ? NaN : Number(b);
        return Number.isFinite(n) && (a === null || n > a) ? n : a;
      };
      for (const r of (leituras ?? []) as {
        machine_id: string;
        hourmeter_start: unknown;
        hourmeter_end: unknown;
        km_start: unknown;
        km_end: unknown;
      }[]) {
        const cur = maior.get(r.machine_id) ?? { h: null, km: null };
        cur.h = sobe(sobe(cur.h, r.hourmeter_start), r.hourmeter_end);
        cur.km = sobe(sobe(cur.km, r.km_start), r.km_end);
        maior.set(r.machine_id, cur);
      }
      // as pausas e voltas também contam: a OS ainda aberta já passou dali
      const { data: pausasMaq } = await supabase
        .from("machine_servico_pausas")
        .select("pause_reading, resume_reading, machine_servicos!inner(machine_id, km_start, km_end)")
        .in(
          "machine_servicos.machine_id",
          liberadas.map((m) => m.id)
        )
        .order("created_at", { ascending: false })
        .limit(1000);
      for (const p of (pausasMaq ?? []) as unknown as {
        pause_reading: unknown;
        resume_reading: unknown;
        machine_servicos: { machine_id: string; km_start: unknown; km_end: unknown } | null;
      }[]) {
        const os = p.machine_servicos;
        if (!os) continue;
        const cur = maior.get(os.machine_id) ?? { h: null, km: null };
        // a pausa não diz o que mede: vale o da OS (km anotado = km)
        if (os.km_start != null || os.km_end != null)
          cur.km = sobe(sobe(cur.km, p.pause_reading), p.resume_reading);
        else cur.h = sobe(sobe(cur.h, p.pause_reading), p.resume_reading);
        maior.set(os.machine_id, cur);
      }
      maquinasDaFazenda = liberadas.map((m) => ({
        id: m.id,
        name: m.name,
        plate: m.plate,
        tracking_type: m.tracking_type,
        ultima:
          (m.tracking_type === "km" ? maior.get(m.id)?.km : maior.get(m.id)?.h) ?? null,
      }));
    }
  }

  // A consulta da OS de máquina falha quando as migrations 073-075 ainda não
  // rodaram (tabela ou coluna que não existe). Sem este aviso o painel ficava
  // vazio sem dizer por quê — e quem está na rua achava que não tinha serviço.
  const frotaIndisponivel = !!frotaRes.error;

  // Coluna assigned_to ausente (migration 023 não aplicada): mostra todas as OS
  // abertas — assim o painel não fica vazio antes da migration rodar.
  let orders = assigned.data;
  if (assigned.error) {
    const fallback = await supabase
      .from("service_orders")
      .select(select)
      .in("status", ["pendente", "em_andamento"])
      .order("created_at", { ascending: false });
    orders = fallback.data;
  }

  const list = (orders as unknown as OrderWithDetails[]) ?? [];

  let finishedRows = finished.data;
  if (finished.error) {
    const fallback = await supabase
      .from("service_orders")
      .select(finishedSelect)
      .eq("status", "entregue")
      .eq("assigned_to", userId)
      .order("delivery_date", { ascending: false })
      .limit(100);
    finishedRows = fallback.data;
  }
  const finalizedList = (finishedRows as unknown as OrderWithDetails[]) ?? [];

  // Detalhes das OS abertas. Nenhuma depende da outra, então saem todas na
  // mesma leva — antes eram cinco esperas em fila, uma para cada tabela.
  // Best-effort: se alguma tabela ainda não existe (migrations 016/025/026/027
  // não aplicadas), aquela lista volta vazia e o painel segue igual.
  const lastKmByMachine: Record<string, number> = {};

  if (list.length > 0) {
    const orderIds = list.map((o) => o.id);

    // Último km conhecido de cada veículo (facilita o Iniciar: o técnico usa o
    // botão "Usar último km" em vez de digitar). Vem da OS mais recente daquele
    // veículo que tenha km anotado — preferindo o km de chegada.
    const machineIds = [
      ...new Set(list.map((o) => o.machine_id).filter((id): id is string => !!id)),
    ];

    const [tripsRes, pausesRes, attachmentsRes, forwardsRes, kmRes] = await Promise.all([
      supabase.from("service_order_trips").select("*").in("service_order_id", orderIds),
      supabase.from("service_order_pauses").select("*").in("service_order_id", orderIds),
      supabase.from("service_order_attachments").select("*").in("service_order_id", orderIds),
      supabase
        .from("service_order_forwards")
        .select("*")
        .in("service_order_id", orderIds)
        .order("created_at", { ascending: true }),
      machineIds.length > 0
        ? supabase
            .from("service_orders")
            .select("machine_id, km_start, km_end, updated_at")
            .in("machine_id", machineIds)
            .or("km_end.not.is.null,km_start.not.is.null")
            .order("updated_at", { ascending: false })
            .limit(200)
        : Promise.resolve({ data: null }),
    ]);

    // Agrupa por OS uma vez só, em vez de varrer a lista inteira por OS.
    const byOrder = <T extends { service_order_id: string }>(rows: T[] | null) => {
      const map = new Map<string, T[]>();
      for (const row of rows ?? []) {
        const bucket = map.get(row.service_order_id);
        if (bucket) bucket.push(row);
        else map.set(row.service_order_id, [row]);
      }
      return map;
    };

    const trips = byOrder(tripsRes.data as ServiceOrderTrip[] | null);
    const pauses = byOrder(pausesRes.data as ServiceOrderPause[] | null);
    const attachments = byOrder(attachmentsRes.data as ServiceOrderAttachment[] | null);
    const forwards = byOrder(forwardsRes.data as ServiceOrderForward[] | null);

    for (const o of list) {
      o.service_order_trips = trips.get(o.id) ?? [];
      o.service_order_pauses = pauses.get(o.id) ?? [];
      o.service_order_attachments = attachments.get(o.id) ?? [];
      o.service_order_forwards = forwards.get(o.id) ?? [];
    }

    for (const row of (kmRes.data as Pick<
      ServiceOrder,
      "machine_id" | "km_start" | "km_end"
    >[]) ?? []) {
      if (!row.machine_id || lastKmByMachine[row.machine_id] != null) continue;
      const km = row.km_end ?? row.km_start;
      if (km != null) lastKmByMachine[row.machine_id] = Number(km);
    }
  }

  const painel = (
    <OperadorClient
      orders={list}
      finalizedOrders={finalizedList}
      frotaOS={frotaOS}
      frotaFinalizadas={frotaFinalizadas}
      frotaIndisponivel={frotaIndisponivel}
      maquinasDaFazenda={maquinasDaFazenda}
      operadorName={profile?.full_name ?? profile?.email ?? "Operador"}
      lastKmByMachine={lastKmByMachine}
      operators={operators}
    />
  );

  if (!vendoOutro) return painel;

  return (
    <>
      <PreviewBanner
        nome={profile?.full_name ?? profile?.email ?? "operador"}
        tela="o painel"
      />
      {/* só leitura: nada aqui aceita toque */}
      <div className="pointer-events-none select-none">{painel}</div>
    </>
  );
}
