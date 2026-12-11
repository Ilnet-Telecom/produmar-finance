"use server";

import { revalidatePath } from "next/cache";
import { avisarNoCelular } from "@/lib/push";
import { createClient } from "@/lib/supabase/server";
import {
  MACHINE_SERVICO_KINDS,
  type MachineServicoKind,
  type MachineServicoStatus,
} from "@/lib/types";

// ─────────────────────────────────────────────────────────────────────────────
// FROTA — o serviço e a despesa de cada máquina/veículo (migration 073)
// ─────────────────────────────────────────────────────────────────────────────
// Nada aqui vira lançamento no módulo Contas: é registro e relatório dentro da
// Frota, como a despesa da obra (067) e a dos animais (072).

function revalidate() {
  revalidatePath("/frota");
  // o cadastro do veículo é o mesmo de Operações
  revalidatePath("/cadastros-operacionais");
  // a OS enviada aparece (e some) no painel do operador
  revalidatePath("/operador");
}

/** Texto de cadastro: sempre em CAIXA ALTA, vazio vira null. */
function clean(s?: string | null): string | null {
  const v = s?.trim();
  return v ? v.toUpperCase() : null;
}

/** Dinheiro sempre positivo, com 2 casas. */
function money(v?: number | null): number {
  const n = Math.abs(Number(v ?? 0));
  return isNaN(n) ? 0 : Math.round(n * 100) / 100;
}

/** Quantidade positiva com 2 casas (dias, horas, viagens, km). */
function qty(v?: number | null): number {
  const n = Math.abs(Number(v ?? 0));
  return isNaN(n) ? 0 : Math.round(n * 100) / 100;
}

/** Número opcional (litros, marcação do hodômetro): 0 ou vazio vira null. */
function optional(v?: number | null): number | null {
  if (v === null || v === undefined) return null;
  const n = Math.abs(Number(v));
  if (isNaN(n) || n === 0) return null;
  return Math.round(n * 1000) / 1000;
}

/**
 * A leitura do horímetro ou do km: positiva, com 1 casa. Vazio ou inválido vira
 * null — quem decide se é obrigatória é a tela, que sabe o que a máquina mede.
 */
function leitura(v?: number | null): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  if (isNaN(n) || n < 0) return null;
  return Math.round(n * 10) / 10;
}

/** A coluna ou a tabela da migration 094 ainda não existe no banco. */
function faltaA094(error: { code?: string; message: string }): boolean {
  return (
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /hourmeter_|km_start|km_end|machine_servico_pausas/.test(error.message)
  );
}

const RECADO_094 =
  "Rode a migration 094 no Supabase para a OS da máquina ter horímetro, km e pausa";

/** Erro de tabela que ainda não existe → recado que diz o que fazer. */
function frotaError(error: { code?: string; message: string }): string {
  if (/obra_id|pede_confirmacao|confirmada_/.test(error.message))
    return "Rode a migration 161 no Supabase para o serviço da fazenda e a obra da OS";
  if (/hourmeter_|km_start|km_end|machine_servico_pausas/.test(error.message)) return RECADO_094;
  if (error.code === "42P01" || error.message.includes("machine_servicos"))
    return "Rode a migration 073 no Supabase para usar a ficha das máquinas";
  if (error.message.includes("machine_despesas"))
    return "Rode a migration 073 no Supabase para lançar despesas do veículo";
  // coluna que não existe: são as da 074 (situação) e da 075 (envio ao operador)
  if (error.code === "42703")
    return "Rode as migrations 074 e 075 no Supabase para a OS ter situação e ser enviada ao operador";
  return error.message;
}

function normalizeKind(kind?: string | null): MachineServicoKind {
  const found = MACHINE_SERVICO_KINDS.find((k) => k.value === kind);
  return found ? found.value : "diaria";
}

/** A OS nasce ABERTA — é ela que fica verde no calendário do veículo. */
function normalizeStatus(status?: string | null): MachineServicoStatus {
  return status === "concluida" ? "concluida" : "aberta";
}

// ─────────────────────────────────────────────────────────────────────────────
// SERVIÇO — a diária, a hora, a viagem, o km ou o valor fechado
// ─────────────────────────────────────────────────────────────────────────────

export interface MachineServicoInput {
  machine_id: string;
  service_date?: string | null;
  kind: MachineServicoKind;
  contratante?: string | null;
  description?: string | null;
  origin?: string | null;
  destination?: string | null;
  quantity: number;
  unit_price: number;
  operator?: string | null;
  internal?: boolean;
  status?: MachineServicoStatus;
  paid?: boolean;
  /** Operador para quem a OS vai — vazio deixa a OS só no escritório. */
  assigned_to?: string | null;
  notes?: string | null;
  /**
   * A CORREÇÃO DO ESCRITÓRIO no que o operador anotou no celular — o horímetro
   * (ou o km) de quando começou e de quando terminou, e o que foi feito. Só vem
   * quando a tela de editar mostrou esses campos; sem ele, nada disso é tocado.
   */
  anotado?: {
    medicao: "horimetro" | "km";
    inicio: number | null;
    fim: number | null;
    completion_notes: string | null;
  };
  /**
   * As leituras das PAUSAS corrigidas no escritório — onde parou e onde voltou.
   * Só as que mudaram. Um 1.985 digitado no lugar de 1.685 na volta trava o
   * FINALIZAR do operador (o fim não pode ficar abaixo da última anotada).
   */
  pausas?: { id: string; pause_reading: number | null; resume_reading: number | null }[];
  /**
   * A obra em que as horas desta OS entram (migration 161). Ausente = não
   * mexe; null = tira de obra.
   */
  obra_id?: string | null;
  /** O escritório conferiu o serviço da fazenda que o operador abriu. */
  confirmar?: boolean;
}

/** O pedaço do update que corrige as leituras do operador. */
function anotadoRow(anotado: NonNullable<MachineServicoInput["anotado"]>) {
  const inicio = leitura(anotado.inicio);
  const fim = leitura(anotado.fim);
  if (inicio !== null && fim !== null && fim < inicio) {
    return {
      error: `A leitura final (${mostrar(fim)}) não pode ser menor que a inicial (${mostrar(inicio)}).`,
    };
  }
  const patch: Record<string, unknown> =
    anotado.medicao === "km"
      ? { km_start: inicio, km_end: fim }
      : { hourmeter_start: inicio, hourmeter_end: fim };
  patch.completion_notes = clean(anotado.completion_notes);
  return { patch };
}

function servicoRow(input: MachineServicoInput) {
  const kind = normalizeKind(input.kind);
  return {
    machine_id: input.machine_id,
    service_date: input.service_date?.trim() || undefined,
    kind,
    // no valor fechado não existe quantidade: é um serviço só
    quantity: kind === "servico" ? 1 : qty(input.quantity),
    unit_price: money(input.unit_price),
    contratante: clean(input.contratante),
    description: clean(input.description),
    origin: clean(input.origin),
    destination: clean(input.destination),
    operator: clean(input.operator),
    internal: !!input.internal,
    // dinheiro na mão é serviço acabado: recebido fecha a OS sozinho
    status: input.paid ? "concluida" : normalizeStatus(input.status),
    paid: !!input.paid,
    assigned_to: input.assigned_to || null,
    notes: clean(input.notes),
  };
}

function servicoInvalido(input: MachineServicoInput): string | null {
  if (!input.machine_id) return "Escolha a máquina ou o veículo";
  const kind = normalizeKind(input.kind);
  // A OS ABERTA pode nascer sem quantidade: quem abre ainda não sabe quantas
  // horas, viagens ou dias o serviço vai levar — o operador conta ao FINALIZAR
  // (lá a quantidade é obrigatória). Só a OS já concluída precisa dela.
  const aberta = !input.paid && normalizeStatus(input.status) === "aberta";
  if (kind !== "servico" && qty(input.quantity) <= 0 && !aberta)
    return "Informe a quantidade do serviço";
  // O serviço interno pode não ter valor: é trabalho da própria firma.
  if (!input.internal && money(input.unit_price) <= 0)
    return "Informe o valor do serviço";
  return null;
}

/** O que o celular dele mostra na tela de bloqueio. */
function recadoDoServico(input: MachineServicoInput): string {
  const partes: string[] = [];

  const tarefa = clean(input.description);
  if (tarefa) partes.push(tarefa.length > 90 ? tarefa.slice(0, 90) + "..." : tarefa);

  const de = clean(input.origin);
  const para = clean(input.destination);
  if (de && para) partes.push(`${de} → ${para}`);
  else if (para) partes.push("Para " + para);

  return partes.join(" · ") || "Abra o app para ver os detalhes.";
}

export async function createMachineServico(input: MachineServicoInput) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const falta = servicoInvalido(input);
  if (falta) return { error: falta };

  const { data: criado, error } = await supabase
    .from("machine_servicos")
    .insert({ ...servicoRow(input), created_by: user.id })
    .select("id")
    .single();

  if (error || !criado) return { error: error ? frotaError(error) : "Erro ao criar a OS" };

  // O celular dele apita agora. A OS da máquina cai no MESMO painel da OS de
  // Operações (migration 075) e a tela aqui promete que "a OS cai no celular
  // dele" — mas o aviso só existia do lado de Operações, e por isso o celular
  // ficava mudo. Como lá, avisar é acessório: falhou, a OS continua lançada.
  const aviso = input.assigned_to
    ? await avisarNoCelular(input.assigned_to, {
        titulo: "OS nova pra você",
        corpo: recadoDoServico(input),
        url: "/operador",
        assunto: "servico-" + criado.id,
      })
    : null;

  revalidate();
  return { ok: true, id: criado.id as string, avisoNaoEntregue: aviso?.motivo ?? null };
}

export async function updateMachineServico(id: string, input: MachineServicoInput) {
  const supabase = createClient();

  const falta = servicoInvalido(input);
  if (falta) return { error: falta };

  // O que o operador anotou, se a tela trouxe a correção
  let anotado: Record<string, unknown> = {};
  if (input.anotado) {
    const r = anotadoRow(input.anotado);
    if ("error" in r) return { error: r.error };
    anotado = r.patch;
  }
  const pausasCorrigidas = (input.pausas ?? []).map((p) => ({
    id: p.id,
    pause_reading: leitura(p.pause_reading),
    resume_reading: leitura(p.resume_reading),
  }));
  for (const p of pausasCorrigidas) {
    if (p.pause_reading !== null && p.resume_reading !== null && p.resume_reading < p.pause_reading)
      return {
        error: `Na pausa, a leitura da volta (${mostrar(p.resume_reading)}) não pode ser menor que a de quando parou (${mostrar(p.pause_reading)}).`,
      };
  }

  // Quem era o dono antes: avisa SÓ quando a OS troca de mão. Reeditar uma OS
  // que já era dele não é novidade, e celular que apita à toa é celular que ele
  // silencia.
  const { data: antes } = await supabase
    .from("machine_servicos")
    .select("assigned_to")
    .eq("id", id)
    .maybeSingle<{ assigned_to: string | null }>();

  // A obra e a confirmação só entram quando a tela mandou: a OS editada antes
  // da migration 161 (ou por outra tela) segue salvando como sempre.
  const extra: Record<string, unknown> = {};
  if (input.obra_id !== undefined) extra.obra_id = input.obra_id || null;
  if (input.confirmar) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    extra.confirmada_em = new Date().toISOString();
    extra.confirmada_por = user?.id ?? null;
  }

  const { error } = await supabase
    .from("machine_servicos")
    .update({ ...servicoRow(input), ...anotado, ...extra })
    .eq("id", id);

  if (error) return { error: frotaError(error) };

  // As pausas corrigidas — presas a ESTA OS, para não mexer na pausa de outra.
  for (const p of pausasCorrigidas) {
    const { error: erroPausa } = await supabase
      .from("machine_servico_pausas")
      .update({ pause_reading: p.pause_reading, resume_reading: p.resume_reading })
      .eq("id", p.id)
      .eq("machine_servico_id", id);
    if (erroPausa) return { error: frotaError(erroPausa) };
  }

  const trocouDeMao = !!input.assigned_to && input.assigned_to !== antes?.assigned_to;
  const aviso = trocouDeMao
    ? await avisarNoCelular(input.assigned_to as string, {
        titulo: "OS nova pra você",
        corpo: recadoDoServico(input),
        url: "/operador",
        assunto: "servico-" + id,
      })
    : null;

  revalidate();
  return { ok: true, avisoNaoEntregue: aviso?.motivo ?? null };
}

export async function deleteMachineServico(id: string) {
  const supabase = createClient();
  const { error } = await supabase.from("machine_servicos").delete().eq("id", id);
  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

/** Marcar/desmarcar recebido direto na ficha, sem abrir o lançamento. */
export async function setMachineServicoPaid(id: string, paid: boolean) {
  const supabase = createClient();
  // receber fecha a OS junto; desmarcar não reabre (o serviço continua feito)
  const patch = paid ? { paid, status: "concluida" } : { paid };
  const { error } = await supabase.from("machine_servicos").update(patch).eq("id", id);
  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

/** Abrir/concluir a OS com um toque na ficha — é o verde do calendário. */
export async function setMachineServicoStatus(id: string, status: MachineServicoStatus) {
  const supabase = createClient();
  const { error } = await supabase
    .from("machine_servicos")
    .update({ status: normalizeStatus(status) })
    .eq("id", id);
  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// O PAINEL DO OPERADOR — a OS enviada para o celular dele
// ─────────────────────────────────────────────────────────────────────────────
// O operador só alcança a OS que foi enviada a ele: as duas actions abaixo
// filtram por assigned_to, e a policy da migration 075 faz o mesmo no banco.

/**
 * INICIAR: marca a hora em que a máquina começou e a leitura de partida — o
 * horímetro da máquina, ou o km do caminhão e da caçamba. É dessa leitura que
 * sai, no fim, quantas horas ela trabalhou ou quantos km rodou.
 */
export async function iniciarMachineServico(
  id: string,
  input: { horimetro?: number | null; km?: number | null } = {}
) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const patch: Record<string, unknown> = { started_at: new Date().toISOString() };
  const horimetro = leitura(input.horimetro);
  const km = leitura(input.km);
  if (horimetro !== null) patch.hourmeter_start = horimetro;
  if (km !== null) patch.km_start = km;

  let { error } = await supabase
    .from("machine_servicos")
    .update(patch)
    .eq("id", id)
    .eq("assigned_to", user.id);

  // Sem a migration 094 a coluna da leitura não existe: a OS começa do mesmo
  // jeito — o operador na rua não pode ficar travado por causa do banco.
  if (error && faltaA094(error)) {
    ({ error } = await supabase
      .from("machine_servicos")
      .update({ started_at: patch.started_at })
      .eq("id", id)
      .eq("assigned_to", user.id));
  }

  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

/**
 * SERVIÇO DA FAZENDA (migration 161): o operador abre a OS ele mesmo, sem o
 * escritório ter mandado. Escolhe a máquina, diz o que vai fazer e anota a
 * leitura de partida; a OS nasce com a data do celular, já em andamento, para
 * ele, e PEDINDO CONFIRMAÇÃO — o escritório confere, corrige e diz a obra.
 * Daí em diante é a OS de sempre: pausar, continuar, finalizar.
 */
export async function iniciarServicoDaFazenda(input: {
  machineId: string;
  descricao: string;
  leitura: number | null;
  /** O dia do celular — o servidor está em outro fuso. */
  dataLocal: string;
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const descricao = clean(input.descricao);
  if (!descricao) return { error: "Diga o que vai ser feito" };
  if (!input.machineId) return { error: "Escolha a máquina" };
  const lida = leitura(input.leitura);

  const [{ data: perfil }, { data: maquina }] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, email, allowed_categories")
      .eq("id", user.id)
      .maybeSingle<{ full_name: string | null; email: string; allowed_categories: string[] | null }>(),
    supabase
      .from("machines")
      .select("id, name, category, tracking_type, active")
      .eq("id", input.machineId)
      .maybeSingle<{
        id: string;
        name: string;
        category: string | null;
        tracking_type: string | null;
        active: boolean;
      }>(),
  ]);
  if (!maquina || !maquina.active) return { error: "Máquina não encontrada" };
  // as máquinas que liberaram para ele (vazio = todas)
  const cats = perfil?.allowed_categories ?? [];
  if (cats.length > 0 && !(maquina.category && cats.includes(maquina.category)))
    return { error: "Esta máquina não está liberada para você" };

  const medeKm = maquina.tracking_type === "km";
  if (lida === null)
    return { error: medeKm ? "Anote o KM do painel" : "Anote o horímetro da máquina" };

  const dia = /^\d{4}-\d{2}-\d{2}$/.test(input.dataLocal ?? "")
    ? input.dataLocal
    : new Date().toISOString().slice(0, 10);

  const { error } = await supabase.from("machine_servicos").insert({
    machine_id: maquina.id,
    service_date: dia,
    // por hora (horímetro) ou por km (caminhão): as horas saem das leituras
    kind: medeKm ? "km" : "hora",
    quantity: 0,
    unit_price: 0,
    contratante: "FAZENDA",
    description: descricao,
    operator: clean(perfil?.full_name || perfil?.email || null),
    internal: true,
    status: "aberta",
    paid: false,
    assigned_to: user.id,
    started_at: new Date().toISOString(),
    hourmeter_start: medeKm ? null : lida,
    km_start: medeKm ? lida : null,
    created_by: user.id,
    pede_confirmacao: true,
  });
  if (error) return { error: frotaError(error) };

  revalidate();
  return { ok: true };
}

/** O escritório conferiu o serviço da fazenda — sem mexer em mais nada. */
export async function confirmarServicoDaFazenda(id: string) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };
  const { error } = await supabase
    .from("machine_servicos")
    .update({ confirmada_em: new Date().toISOString(), confirmada_por: user.id })
    .eq("id", id);
  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

/** Número de leitura vindo do banco (numeric chega como texto). */
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Leitura no jeito de ler: 1.564,5. */
function mostrar(n: number): string {
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

/**
 * Por onde esta OS já passou: a leitura de partida e a de cada pausa e volta.
 * O horímetro só anda para frente DENTRO de uma OS — começou 1.558, parou
 * 1.564, voltou 1.570 (a máquina fez outra OS no meio) — então cada leitura
 * nova desta OS não pode ser menor que a última que ela registrou.
 *
 * A pausa guarda a leitura sem dizer se é horímetro ou km: vale o que a OS
 * mede, e a de partida é a da coluna que estiver preenchida.
 */
async function leiturasDaOs(supabase: ReturnType<typeof createClient>, id: string) {
  const [osRes, pausasRes] = await Promise.all([
    supabase.from("machine_servicos").select("hourmeter_start, km_start").eq("id", id).maybeSingle(),
    supabase
      .from("machine_servico_pausas")
      .select("pause_reading, resume_reading, resume_time, pause_number")
      .eq("machine_servico_id", id)
      .order("pause_number", { ascending: true }),
  ]);
  const os = osRes.data as { hourmeter_start: unknown; km_start: unknown } | null;
  const pausas =
    (pausasRes.data as {
      pause_reading: unknown;
      resume_reading: unknown;
      resume_time: string | null;
    }[]) ?? [];
  const partida = num(os?.hourmeter_start) ?? num(os?.km_start);
  // a última leitura que esta OS registrou, na ordem em que aconteceu
  let ultima = partida;
  for (const p of pausas) {
    const parou = num(p.pause_reading);
    if (parou !== null && (ultima === null || parou > ultima)) ultima = parou;
    const voltou = num(p.resume_reading);
    if (voltou !== null && (ultima === null || voltou > ultima)) ultima = voltou;
  }
  return { partida, ultima };
}

/**
 * PAUSAR: teve um motivo de força maior, ou acabou o expediente. Grava a hora,
 * a leitura do horímetro/km naquele momento e o porquê. A máquina fica livre
 * para outra OS; esta espera o CONTINUAR. Uma pausa aberta por vez, e quantas
 * pausas forem precisas ao longo do serviço.
 */
export async function pausarMachineServico(
  id: string,
  input: {
    pauseDate?: string | null;
    pauseTime?: string | null;
    reading?: number | null;
    notes?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    locationAccuracy?: number | null;
  }
) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: aberta, error: erroAberta } = await supabase
    .from("machine_servico_pausas")
    .select("id")
    .eq("machine_servico_id", id)
    .is("resume_time", null)
    .limit(1)
    .maybeSingle();
  if (erroAberta) return { error: faltaA094(erroAberta) ? RECADO_094 : erroAberta.message };
  if (aberta) return { error: "Este serviço já está pausado." };

  // A leitura da pausa não pode ser menor que a de quando o serviço começou
  // (ou voltou da última pausa): entre uma e outra a máquina estava NESTA OS.
  const lida = leitura(input.reading);
  if (lida !== null) {
    const { ultima: desde } = await leiturasDaOs(supabase, id);
    if (desde !== null && lida < desde)
      return {
        error: `A leitura da pausa (${mostrar(lida)}) não pode ser menor que a de quando este serviço começou ou voltou (${mostrar(desde)}).`,
      };
  }

  const { data: ultima } = await supabase
    .from("machine_servico_pausas")
    .select("pause_number")
    .eq("machine_servico_id", id)
    .order("pause_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from("machine_servico_pausas").insert({
    machine_servico_id: id,
    pause_number: (ultima?.pause_number ?? 0) + 1,
    pause_date: input.pauseDate?.trim() || null,
    pause_time: input.pauseTime?.trim() || null,
    pause_reading: leitura(input.reading),
    pause_notes: clean(input.notes),
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    location_accuracy: input.locationAccuracy ?? null,
  });
  if (error) return { error: faltaA094(error) ? RECADO_094 : error.message };

  revalidate();
  return { ok: true };
}

/** CONTINUAR: fecha a pausa aberta com a hora e a leitura de quando voltou. */
export async function retomarMachineServico(
  id: string,
  input: { resumeDate?: string | null; resumeTime?: string | null; reading?: number | null }
) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: aberta, error: erroAberta } = await supabase
    .from("machine_servico_pausas")
    .select("id, pause_reading")
    .eq("machine_servico_id", id)
    .is("resume_time", null)
    .order("pause_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (erroAberta) return { error: faltaA094(erroAberta) ? RECADO_094 : erroAberta.message };
  if (!aberta) return { error: "Este serviço não está pausado." };

  // Voltar com leitura menor que a da pausa é horímetro andando para trás.
  const volta = leitura(input.reading);
  const parou = num((aberta as { pause_reading: unknown }).pause_reading);
  if (volta !== null && parou !== null && volta < parou)
    return {
      error: `A leitura da volta (${mostrar(volta)}) não pode ser menor que a de quando parou (${mostrar(parou)}).`,
    };

  const { error } = await supabase
    .from("machine_servico_pausas")
    .update({
      resume_date: input.resumeDate?.trim() || null,
      resume_time: input.resumeTime?.trim() || null,
      resume_reading: leitura(input.reading),
    })
    .eq("id", aberta.id);
  if (error) return { error: error.message };

  revalidate();
  return { ok: true };
}

/** As paradas de uma OS da ficha, para o histórico do escritório. */
export async function pausasDaOsDaMaquina(id: string) {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("machine_servico_pausas")
    .select("*")
    .eq("machine_servico_id", id)
    .order("pause_number", { ascending: true });
  // Sem a 094 a tabela não existe: o histórico mostra o resto, sem paradas.
  if (error) return { pausas: [] };
  return { pausas: data ?? [] };
}

/**
 * FINALIZAR: fecha a OS pelo painel. O operador conta o que realmente fez —
 * se foram 4 viagens e não 3, o valor acompanha, porque quem estava na rua era
 * ele. A OS vira concluída e o dia deixa de ficar verde no calendário.
 */
export async function finalizarMachineServico(
  id: string,
  input: {
    quantity?: number | null;
    completion_notes?: string | null;
    /** Leitura final — horímetro da máquina ou km do caminhão/caçamba. */
    horimetroFinal?: number | null;
    kmFinal?: number | null;
    /**
     * Leitura inicial, para a OS que começou SEM ela — a que foi iniciada antes
     * de o celular pedir o horímetro, ou fechada direto em "Já terminei". Só
     * grava onde a de partida está vazia: nunca apaga a que veio do INICIAR.
     */
    horimetroInicial?: number | null;
    kmInicial?: number | null;
    /** Relógio do celular, para fechar uma pausa que ficou aberta. */
    dataLocal?: string | null;
    horaLocal?: string | null;
  }
) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const horimetroFinal = leitura(input.horimetroFinal);
  const kmFinal = leitura(input.kmFinal);
  let horimetroInicial = leitura(input.horimetroInicial);
  let kmInicial = leitura(input.kmInicial);

  // A leitura final não pode ser menor que a de partida: o horímetro e o
  // hodômetro só andam para frente. Pego a de partida no banco, e não na
  // tela, para a conta valer mesmo se o celular estiver desatualizado.
  if (horimetroFinal !== null || kmFinal !== null) {
    const { data: os } = await supabase
      .from("machine_servicos")
      .select("hourmeter_start, km_start")
      .eq("id", id)
      .maybeSingle();
    const partida = os as { hourmeter_start: number | null; km_start: number | null } | null;
    // A de partida que já estava gravada manda; a digitada agora só preenche o vazio.
    if (partida?.hourmeter_start != null) horimetroInicial = null;
    if (partida?.km_start != null) kmInicial = null;
    const hIni = partida?.hourmeter_start ?? horimetroInicial;
    const kIni = partida?.km_start ?? kmInicial;
    if (horimetroFinal !== null && hIni != null && horimetroFinal < Number(hIni))
      return {
        error: `O horímetro final não pode ser menor que o inicial (${Number(hIni).toLocaleString(
          "pt-BR"
        )}).`,
      };
    if (kmFinal !== null && kIni != null && kmFinal < Number(kIni))
      return {
        error: `O km final não pode ser menor que o inicial (${Number(kIni).toLocaleString(
          "pt-BR"
        )}).`,
      };
    // Com pausa no meio, o fim também não pode ser menor que a última leitura
    // da OS (a pausa, ou a volta dela): começou 1.558, parou 1.564, voltou
    // 1.570 — fechar com 1.566 não existe.
    const fimLido = horimetroFinal ?? kmFinal;
    const { ultima } = await leiturasDaOs(supabase, id);
    if (fimLido !== null && ultima !== null && fimLido < ultima)
      return {
        error: `A leitura final (${mostrar(fimLido)}) não pode ser menor que a última anotada neste serviço (${mostrar(ultima)}), na pausa ou na volta. Se a pausa foi anotada errado, peça ao escritório para corrigir no "editar" da OS.`,
      };
  }

  const base: Record<string, unknown> = {
    status: "concluida",
    finished_at: new Date().toISOString(),
    finalized_by: user.id,
    completion_notes: clean(input.completion_notes),
  };
  // quantidade só entra se veio preenchida: em branco mantém a combinada
  if (input.quantity !== null && input.quantity !== undefined && qty(input.quantity) > 0)
    base.quantity = qty(input.quantity);

  const patch = { ...base };
  if (horimetroFinal !== null) patch.hourmeter_end = horimetroFinal;
  if (kmFinal !== null) patch.km_end = kmFinal;
  if (horimetroInicial !== null) patch.hourmeter_start = horimetroInicial;
  if (kmInicial !== null) patch.km_start = kmInicial;

  let { error } = await supabase
    .from("machine_servicos")
    .update(patch)
    .eq("id", id)
    .eq("assigned_to", user.id);

  // Sem a migration 094 a OS fecha do mesmo jeito, só sem a leitura.
  if (error && faltaA094(error)) {
    ({ error } = await supabase
      .from("machine_servicos")
      .update(base)
      .eq("id", id)
      .eq("assigned_to", user.id));
  }

  if (error) return { error: frotaError(error) };

  // Terminou com a OS pausada: a pausa aberta fecha junto, na hora do fim.
  // Senão o histórico mostraria uma parada que nunca voltou. Best-effort.
  await supabase
    .from("machine_servico_pausas")
    .update({
      resume_date: input.dataLocal?.trim() || null,
      resume_time: input.horaLocal?.trim() || null,
      resume_reading: horimetroFinal ?? kmFinal,
    })
    .eq("machine_servico_id", id)
    .is("resume_time", null);

  revalidate();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// O HISTÓRICO DE UMA OS DE OPERAÇÕES
// ─────────────────────────────────────────────────────────────────────────────
// A ficha do veículo mostra a OS de Operações como uma linha só, com o valor.
// Mas quem olha a máquina quer o que está DENTRO dela: as horas do horímetro,
// o km rodado, cada viagem e o material carregado.
//
// Isso é pesado demais para vir junto com a tela — são três tabelas filhas para
// cada OS. Então vem sob demanda: só quando alguém abre o histórico daquela
// linha. Somente leitura; quem corrige a OS continua sendo o módulo Operações.

export async function historicoDaOs(id: string) {
  const supabase = createClient();

  const { data: order, error } = await supabase
    .from("service_orders")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) return { error: frotaError(error) };
  if (!order) return { error: "Esta OS não existe mais." };

  // As três de uma vez: nenhuma depende da outra. Best-effort — se alguma
  // tabela ainda não existe (migrations 016/025/026), aquela lista vem vazia e
  // o histórico mostra o resto.
  const [tripsRes, itemsRes, pausesRes] = await Promise.all([
    supabase
      .from("service_order_trips")
      .select("*")
      .eq("service_order_id", id)
      .order("trip_number", { ascending: true }),
    supabase
      .from("service_order_items")
      .select("*, products(name)")
      .eq("service_order_id", id),
    supabase
      .from("service_order_pauses")
      .select("*")
      .eq("service_order_id", id)
      .order("pause_number", { ascending: true }),
  ]);

  return {
    historico: {
      order,
      trips: tripsRes.data ?? [],
      items: itemsRes.data ?? [],
      pauses: pausesRes.data ?? [],
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// DESPESA — combustível, manutenção, peça, motorista, imposto
// ─────────────────────────────────────────────────────────────────────────────

export interface MachineDespesaInput {
  machine_id: string;
  expense_date?: string | null;
  category?: string | null;
  description: string;
  amount: number;
  supplier?: string | null;
  liters?: number | null;
  odometer?: number | null;
  notes?: string | null;
}

function despesaRow(input: MachineDespesaInput) {
  return {
    machine_id: input.machine_id,
    expense_date: input.expense_date?.trim() || undefined,
    category: clean(input.category),
    description: clean(input.description),
    amount: money(input.amount),
    supplier: clean(input.supplier),
    liters: optional(input.liters),
    odometer: optional(input.odometer),
    notes: clean(input.notes),
  };
}

function despesaInvalida(input: MachineDespesaInput): string | null {
  if (!input.machine_id) return "Escolha a máquina ou o veículo";
  if (!clean(input.description)) return "Escreva o que foi a despesa";
  if (money(input.amount) <= 0) return "Informe o valor da despesa";
  return null;
}

export async function createMachineDespesa(input: MachineDespesaInput) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const falta = despesaInvalida(input);
  if (falta) return { error: falta };

  const { error } = await supabase
    .from("machine_despesas")
    .insert({ ...despesaRow(input), created_by: user.id });

  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

export async function updateMachineDespesa(id: string, input: MachineDespesaInput) {
  const supabase = createClient();

  const falta = despesaInvalida(input);
  if (falta) return { error: falta };

  const { error } = await supabase
    .from("machine_despesas")
    .update(despesaRow(input))
    .eq("id", id);

  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

export async function deleteMachineDespesa(id: string) {
  const supabase = createClient();
  const { error } = await supabase.from("machine_despesas").delete().eq("id", id);
  if (error) return { error: frotaError(error) };
  revalidate();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// PARCEIRO — a troca de diárias de máquina (migration 076)
// ─────────────────────────────────────────────────────────────────────────────
// Aqui não entra dinheiro: é dia de máquina pagando dia de máquina. Por isso
// nada disto soma na receita nem na despesa da ficha do veículo.

/** Erro das tabelas da parceria → recado que diz o que fazer. */
function parceriaError(error: { code?: string; message: string }): string {
  if (error.code === "42P01" || error.message.includes("machine_parceiro_veiculos"))
    return "Rode as migrations 076 e 077 no Supabase para usar a troca com o parceiro";
  // coluna que falta aqui é veiculos_dele/veiculos_meus, da 077
  if (error.code === "42703")
    return "Rode a migration 077 no Supabase para marcar as placas no dia da troca";
  if (error.code === "23505" && error.message.includes("uq_machine_parceiros_nome"))
    return "Já existe um parceiro com esse nome";
  return error.message;
}

export interface MachineParceiroInput {
  name: string;
  phone?: string | null;
  notes?: string | null;
  active?: boolean;
}

export async function createMachineParceiro(input: MachineParceiroInput) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  if (!clean(input.name)) return { error: "Escreva o nome do parceiro" };

  const { error } = await supabase.from("machine_parceiros").insert({
    name: clean(input.name),
    phone: input.phone?.trim() || null,
    notes: clean(input.notes),
    created_by: user.id,
  });

  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}

export async function updateMachineParceiro(id: string, input: MachineParceiroInput) {
  const supabase = createClient();

  if (!clean(input.name)) return { error: "Escreva o nome do parceiro" };

  const { error } = await supabase
    .from("machine_parceiros")
    .update({
      name: clean(input.name),
      phone: input.phone?.trim() || null,
      notes: clean(input.notes),
      ...(input.active === undefined ? {} : { active: input.active }),
    })
    .eq("id", id);

  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}

/** Apagar o parceiro leva junto o histórico de troca dele (on delete cascade). */
export async function deleteMachineParceiro(id: string) {
  const supabase = createClient();
  const { error } = await supabase.from("machine_parceiros").delete().eq("id", id);
  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}

export interface MachineTrocaInput {
  parceiro_id: string;
  entry_date: string;
  category: string;
  /** Quantas máquinas DELE trabalharam para nós no dia. */
  recebidas: number;
  /** Quantas máquinas NOSSAS trabalharam para ele no dia. */
  cedidas: number;
  /** Quais foram — placas do momento, marcadas na caixa do dia. */
  veiculos_dele?: string | null;
  veiculos_meus?: string | null;
  notes?: string | null;
}

/** Diária de máquina: nunca negativa, e aceita a metade (0,5). */
function diarias(v?: number | null): number {
  const n = Math.abs(Number(v ?? 0));
  return isNaN(n) ? 0 : Math.round(n * 100) / 100;
}

/**
 * O DIA DA TROCA — grava (ou corrige) o dia inteiro de um tipo de máquina.
 *
 * Um dia + um tipo = uma linha só: salvar de novo corrige o que estava lá, não
 * soma escondido. Zerar os dois números APAGA o dia — é assim que se desmarca
 * um dia lançado por engano.
 */
export async function salvarMachineTroca(input: MachineTrocaInput) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  if (!input.parceiro_id) return { error: "Escolha o parceiro" };
  if (!input.entry_date) return { error: "Escolha o dia" };

  const recebidas = diarias(input.recebidas);
  const cedidas = diarias(input.cedidas);
  const category = input.category?.trim() || "cacamba";

  // Dia zerado nos dois lados não é troca nenhuma: sai do calendário.
  if (recebidas === 0 && cedidas === 0) {
    const { error } = await supabase
      .from("machine_trocas")
      .delete()
      .eq("parceiro_id", input.parceiro_id)
      .eq("entry_date", input.entry_date)
      .eq("category", category);
    if (error) return { error: parceriaError(error) };
    revalidate();
    return { ok: true };
  }

  const { error } = await supabase.from("machine_trocas").upsert(
    {
      parceiro_id: input.parceiro_id,
      entry_date: input.entry_date,
      category,
      recebidas,
      cedidas,
      veiculos_dele: clean(input.veiculos_dele),
      veiculos_meus: clean(input.veiculos_meus),
      notes: clean(input.notes),
      created_by: user.id,
    },
    { onConflict: "parceiro_id,entry_date,category" }
  );

  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}

export async function deleteMachineTroca(id: string) {
  const supabase = createClient();
  const { error } = await supabase.from("machine_trocas").delete().eq("id", id);
  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// OS VEÍCULOS DO PARCEIRO (migration 077)
// ─────────────────────────────────────────────────────────────────────────────
// A placa é o que identifica o veículo na conversa do fim do mês: "a caçamba
// ABC-1234 trabalhou dia 12 e parou dia 13".

export interface MachineParceiroVeiculoInput {
  parceiro_id: string;
  plate?: string | null;
  name?: string | null;
  category?: string | null;
  notes?: string | null;
  active?: boolean;
}

function veiculoRow(input: MachineParceiroVeiculoInput) {
  return {
    parceiro_id: input.parceiro_id,
    plate: clean(input.plate),
    name: clean(input.name),
    category: input.category?.trim() || "cacamba",
    notes: clean(input.notes),
    ...(input.active === undefined ? {} : { active: input.active }),
  };
}

/** Sem placa e sem apelido ninguém reconhece o veículo no dia. */
function veiculoInvalido(input: MachineParceiroVeiculoInput): string | null {
  if (!input.parceiro_id) return "Escolha o parceiro";
  if (!clean(input.plate) && !clean(input.name))
    return "Informe a placa (ou pelo menos um apelido)";
  return null;
}

export async function createMachineParceiroVeiculo(input: MachineParceiroVeiculoInput) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const falta = veiculoInvalido(input);
  if (falta) return { error: falta };

  const { error } = await supabase
    .from("machine_parceiro_veiculos")
    .insert({ ...veiculoRow(input), created_by: user.id });

  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}

export async function updateMachineParceiroVeiculo(
  id: string,
  input: MachineParceiroVeiculoInput
) {
  const supabase = createClient();

  const falta = veiculoInvalido(input);
  if (falta) return { error: falta };

  const { error } = await supabase
    .from("machine_parceiro_veiculos")
    .update(veiculoRow(input))
    .eq("id", id);

  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}

/**
 * Apagar o veículo do cadastro NÃO apaga o histórico: o dia guardou a placa
 * como texto, então o que já passou continua contando a história certa.
 */
export async function deleteMachineParceiroVeiculo(id: string) {
  const supabase = createClient();
  const { error } = await supabase.from("machine_parceiro_veiculos").delete().eq("id", id);
  if (error) return { error: parceriaError(error) };
  revalidate();
  return { ok: true };
}
