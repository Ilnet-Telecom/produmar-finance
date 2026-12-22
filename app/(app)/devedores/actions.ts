"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOAN_PAYMENT_METHODS } from "@/lib/types";
import type { LoanPaymentMethod, LoanRepaymentType, LoanStatus } from "@/lib/types";
import { loanTotalDue } from "@/lib/utils";
import { removerArquivos, uploadArquivo, urlDoArquivo } from "@/lib/storage";
import { descartarAssinatura } from "@/lib/documentos-assinados";
import {
  cancelarBoletoDaDivida,
  conferirBoletosDasDividasNaCora,
  criarBoletosDaDividaNoSistema,
  registrarBoletosDaDividaNoBanco,
} from "@/lib/devedores-boletos-banco";

/**
 * ESTE MÓDULO NÃO ENCOSTA NO CAIXA. NUNCA.
 *
 * Ele nasceu como "Empréstimos" e lançava tudo sozinho: a saída quando o
 * dinheiro era emprestado, um recebível por parcela e a entrada a cada
 * pagamento. O dono pediu para parar — quem lança no caixa é ele, na mão, no
 * dia em que o dinheiro de fato se move. Aqui é CONTROLE DE DEVEDORES: quem
 * deve, quanto, quando vence e quanto já pagou.
 *
 * A regra é uma só, sem exceção: NENHUMA operação daqui escreve, atualiza ou
 * APAGA linha em `transactions`. Nem criar dívida, nem editar, nem excluir,
 * nem registrar ou remover pagamento.
 *
 * Por que nem apagar: as dívidas lançadas antes desta mudança deixaram
 * lançamentos no caixa, e eles são passado do dono — dinheiro que ele já
 * conferiu. Excluir uma dívida aqui e ver o caixa encolher sozinho é
 * exatamente o susto que este módulo existe para não dar. Se um "A RECEBER"
 * ficar sobrando lá depois de a dívida sumir daqui, quem apaga é ele, em
 * Finanças, olhando o que está apagando.
 *
 * As colunas `transaction_id` / `receivable_transaction_id` continuam na
 * tabela por causa dessas dívidas antigas — ninguém mais as lê nem as
 * escreve. Em dívida nova elas ficam nulas.
 */
function revalidate() {
  // Só a tela do módulo: nada do que se faz aqui muda o caixa.
  revalidatePath("/devedores");
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Soma N meses a uma data YYYY-MM-DD, devolvendo YYYY-MM-DD (sem fuso). */
function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const base = new Date(y, m - 1 + months, d);
  return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(
    base.getDate()
  ).padStart(2, "0")}`;
}

/** Uma linha do cronograma: o número 0 é o sinal de entrada (migration 163). */
interface ParcelaPlanejada {
  number: number;
  due_date: string;
  amount: number;
}

/**
 * O cronograma da dívida, do jeito que deve ficar gravado:
 *   - o sinal de entrada (se tiver) é a parcela 0, no dia dele;
 *   - o resto do total vai em N parcelas mensais a partir do 1º vencimento
 *     (centavos para baixo, a última fecha a conta).
 * Dívida "de uma vez" sem sinal não tem cronograma: vence tudo no due_date.
 */
function cronogramaDaDivida(fields: ReturnType<typeof sanitize>): ParcelaPlanejada[] {
  const total = loanTotalDue(fields);
  const sinal = Number(fields.down_payment_amount) > 0 ? Number(fields.down_payment_amount) : 0;
  const plano: ParcelaPlanejada[] = [];
  if (sinal > 0 && fields.down_payment_date)
    plano.push({ number: 0, due_date: fields.down_payment_date, amount: sinal });

  const count = fields.repayment_type === "parcelado" ? fields.installments_count ?? 0 : 0;
  if (count < 1) return plano;

  const resto = Math.round((total - (plano.length ? sinal : 0)) * 100) / 100;
  const firstDue = fields.due_date || addMonths(fields.loan_date, 1);
  const base = Math.floor((resto / count) * 100) / 100;
  for (let i = 0; i < count; i++) {
    const isLast = i === count - 1;
    plano.push({
      number: i + 1,
      due_date: addMonths(firstDue, i),
      // a última parcela absorve o arredondamento
      amount: isLast ? Math.round((resto - base * (count - 1)) * 100) / 100 : base,
    });
  }
  return plano;
}

/**
 * Gera/recria o cronograma de parcelas da dívida.
 *
 * O cronograma é do MÓDULO, não do caixa: aqui nascem só as linhas de
 * `loan_installments` — a parcela, o valor e o vencimento, que é o que a
 * cobrança precisa. Nenhum lançamento é criado (ver a nota no topo do arquivo).
 *
 * O recebível que as parcelas antigas deixaram no caixa NÃO é tocado — ver a
 * regra no topo do arquivo.
 */
async function regenerateInstallments(supabase: SupabaseClient, loanId: string, plano: ParcelaPlanejada[]) {
  await supabase.from("loan_installments").delete().eq("loan_id", loanId);
  if (plano.length === 0) return;
  await supabase.from("loan_installments").insert(plano.map((p) => ({ loan_id: loanId, ...p })));
}

/**
 * O cronograma que está gravado já é este? Comparar antes de refazer importa:
 * `regenerateInstallments` apaga e recria as parcelas, e com elas vai embora a
 * marca de PAGA de cada uma (o pagamento em si sobrevive, mas a parcela volta
 * a aparecer em aberto). Sem esta conferência, corrigir o telefone do devedor
 * ressuscitava parcela que já tinha sido paga.
 */
async function cronogramaMudou(
  supabase: SupabaseClient,
  loanId: string,
  plano: ParcelaPlanejada[]
): Promise<boolean> {
  const { data } = await supabase
    .from("loan_installments")
    .select("number, amount, due_date")
    .eq("loan_id", loanId)
    .order("number", { ascending: true });

  const atuais = (data ?? []) as ParcelaPlanejada[];
  if (atuais.length !== plano.length) return true;
  return atuais.some(
    (a, i) =>
      a.number !== plano[i].number ||
      a.due_date !== plano[i].due_date ||
      Math.abs(Number(a.amount) - plano[i].amount) >= 0.005
  );
}

/** Recalcula o status (quitado / em_aberto) com base nos pagamentos. Não mexe em 'cancelado'. */
async function recomputeStatus(supabase: SupabaseClient, loanId: string) {
  const { data: loan } = await supabase
    .from("loans")
    .select("principal, interest_rate, term_months, interest_amount, status")
    .eq("id", loanId)
    .single();
  if (!loan || loan.status === "cancelado") return;

  const { data: payments } = await supabase
    .from("loan_payments")
    .select("amount")
    .eq("loan_id", loanId);

  const totalPaid = (payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
  const total = loanTotalDue(loan);
  const newStatus: LoanStatus = totalPaid + 0.005 >= total ? "quitado" : "em_aberto";

  if (newStatus !== loan.status) {
    await supabase.from("loans").update({ status: newStatus }).eq("id", loanId);
  }
}

// ── Loan input ───────────────────────────────────────────────────────────────

export interface LoanInput {
  borrower_name: string;
  borrower_document?: string | null;
  borrower_phone?: string | null;
  /** A qualificação para a confissão de dívida (141) — undefined = não mexe. */
  borrower_nationality?: string | null;
  borrower_marital_status?: string | null;
  borrower_profession?: string | null;
  borrower_rg?: string | null;
  borrower_address?: string | null;
  borrower_rep_name?: string | null;
  borrower_rep_document?: string | null;
  /** O endereço em partes (144) — undefined = não mexe. */
  borrower_street?: string | null;
  borrower_number?: string | null;
  borrower_complement?: string | null;
  borrower_district?: string | null;
  borrower_city?: string | null;
  borrower_state?: string | null;
  borrower_zip?: string | null;
  principal: number;
  interest_rate?: number | null;
  term_months?: number | null;
  interest_amount?: number | null;
  repayment_type: LoanRepaymentType;
  installments_count?: number | null;
  /** Boleto, pix, cartão ou dinheiro (093) — em branco quando não informado. */
  payment_method?: LoanPaymentMethod | null;
  loan_date: string;
  due_date?: string | null;
  /**
   * O sinal de entrada, num dia próprio (163) — como o caução do aluguel.
   * undefined = a tela não mexeu (a dívida salva como antes).
   */
  down_payment_amount?: number | null;
  down_payment_date?: string | null;
  notes?: string | null;
}

/** Só os quatro meios que a tela oferece entram no banco. */
function normPaymentMethod(v?: LoanPaymentMethod | null): LoanPaymentMethod | null {
  return v && LOAN_PAYMENT_METHODS.includes(v) ? v : null;
}

/**
 * Erro do banco em recado que diz o que fazer. O caso que importa é a coluna
 * da forma de pagamento faltando: sem separar, o dono via o erro cru do
 * Postgres e não tinha como saber que o que faltava era rodar a 093.
 */
function loanError(error: { code?: string; message: string }, padrao: string): string {
  if (
    (error.code === "42703" || error.code === "PGRST204") &&
    error.message.includes("payment_method")
  )
    return "Rode a migration 093 no Supabase para guardar a forma de pagamento";
  if (
    (error.code === "42703" || error.code === "PGRST204") &&
    /borrower_(street|number|complement|district|city|state|zip)/.test(error.message)
  )
    return "Rode a migration 144 no Supabase para guardar o endereço em partes";
  if ((error.code === "42703" || error.code === "PGRST204") && /down_payment/.test(error.message))
    return "Rode a migration 163 no Supabase para guardar o sinal de entrada";
  return error.message || padrao;
}

function validate(input: LoanInput): string | null {
  if (!input.borrower_name?.trim()) return "Nome do devedor é obrigatório";
  if (!(input.principal > 0)) return "Valor devido inválido";
  if (!input.loan_date) return "Data da dívida é obrigatória";
  if (input.interest_rate != null && input.interest_rate < 0) return "Juros inválido";
  if (input.repayment_type === "parcelado") {
    if (!input.installments_count || input.installments_count < 1)
      return "Informe o número de parcelas";
  }
  const sinal = Number(input.down_payment_amount) || 0;
  if (sinal > 0) {
    if (!input.down_payment_date) return "Informe o dia do sinal de entrada";
    const total = loanTotalDue({
      principal: input.principal,
      interest_rate: input.interest_rate ?? null,
      term_months: input.term_months ?? null,
      interest_amount: input.interest_amount ?? null,
    });
    if (sinal >= total - 0.005)
      return "O sinal de entrada tem que ser menor que o total da dívida";
  }
  return null;
}

/**
 * Os campos da qualificação (migration 141), em caixa alta. Só entram os que
 * a tela mandou: sem eles (undefined), a dívida salva como antes.
 */
function qualificacao(input: LoanInput) {
  const campos = [
    "borrower_nationality",
    "borrower_marital_status",
    "borrower_profession",
    "borrower_rg",
    "borrower_address",
    "borrower_rep_name",
    "borrower_rep_document",
    "borrower_street",
    "borrower_number",
    "borrower_complement",
    "borrower_district",
    "borrower_city",
    "borrower_state",
    "borrower_zip",
  ] as const;
  const out: Partial<Record<(typeof campos)[number], string | null>> = {};
  for (const c of campos) {
    if (input[c] === undefined) continue;
    const v = input[c]?.trim();
    out[c] = v ? v.toUpperCase() : null;
  }
  return out;
}

/**
 * O sinal de entrada (163). Só vai para o banco quando a tela mandou — sem a
 * migration, a dívida sem sinal continua salvando. Com sinal, "de uma vez"
 * vira "1 parcela": o sinal num dia e o resto no vencimento escolhido.
 */
function sinalDeEntrada(input: LoanInput) {
  if (input.down_payment_amount === undefined) return {};
  const valor = Number(input.down_payment_amount) || 0;
  if (!(valor > 0) || !input.down_payment_date) return { down_payment_amount: null, down_payment_date: null };
  return { down_payment_amount: Math.round(valor * 100) / 100, down_payment_date: input.down_payment_date };
}

function sanitize(input: LoanInput) {
  const sinal = sinalDeEntrada(input);
  const comSinal = !!sinal.down_payment_amount;
  const repayment_type: LoanRepaymentType =
    comSinal && input.repayment_type === "avulso" ? "parcelado" : input.repayment_type;
  return {
    borrower_name: input.borrower_name.trim().toUpperCase(),
    borrower_document: input.borrower_document?.trim() || null,
    borrower_phone: input.borrower_phone?.trim() || null,
    ...qualificacao(input),
    principal: input.principal,
    interest_rate:
      input.interest_rate != null && !isNaN(input.interest_rate) && input.interest_rate > 0
        ? input.interest_rate
        : null,
    term_months:
      input.term_months != null && !isNaN(input.term_months) && input.term_months > 0
        ? input.term_months
        : null,
    interest_amount:
      input.interest_amount != null && !isNaN(Number(input.interest_amount)) && Number(input.interest_amount) > 0
        ? input.interest_amount
        : null,
    repayment_type,
    installments_count:
      input.repayment_type === "parcelado"
        ? input.installments_count ?? null
        : repayment_type === "parcelado"
          ? 1
          : null,
    payment_method: normPaymentMethod(input.payment_method),
    loan_date: input.loan_date,
    due_date: input.due_date || null,
    ...sinal,
    notes: input.notes?.trim() ? input.notes.trim().toUpperCase() : null,
  };
}

// ── CRUD ───────────────────────────────────────────────────────────────────

export async function createLoan(input: LoanInput) {
  const err = validate(input);
  if (err) return { error: err };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const fields = sanitize(input);

  const { data: loan, error } = await supabase
    .from("loans")
    .insert({ ...fields, created_by: user.id })
    .select()
    .single();
  if (error || !loan)
    return { error: error ? loanError(error, "Erro ao criar a dívida") : "Erro ao criar a dívida" };

  // Parcelado (ou com sinal): nasce o cronograma. Nada vai para o caixa —
  // quem lança lá é o dono, na mão, no dia em que o dinheiro de fato entrar.
  const plano = cronogramaDaDivida(fields);
  if (plano.length > 0) await regenerateInstallments(supabase, loan.id, plano);

  revalidate();
  return { ok: true, id: loan.id };
}

export async function updateLoan(id: string, input: LoanInput) {
  const err = validate(input);
  if (err) return { error: err };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };
  const fields = sanitize(input);

  const { error } = await supabase.from("loans").update(fields).eq("id", id);
  if (error) return { error: loanError(error, "Erro ao salvar a dívida") };

  // O lançamento que uma dívida ANTIGA deixou no caixa não é mexido aqui de
  // propósito: o caixa é da mão do dono agora, e a tela corrigindo valor por
  // baixo do dedo é justamente o que ele pediu para acabar.
  const plano = cronogramaDaDivida(fields);
  if (plano.length > 0) {
    // Só refaz o cronograma quando ele REALMENTE mudou — refazer à toa apaga
    // a marca das parcelas já pagas.
    if (await cronogramaMudou(supabase, id, plano)) await regenerateInstallments(supabase, id, plano);
  } else {
    // Virou avulso: o cronograma não vale mais. O recebível que as parcelas
    // antigas deixaram no caixa fica onde está — ver a regra no topo.
    await supabase.from("loan_installments").delete().eq("loan_id", id);
  }

  await recomputeStatus(supabase, id);
  // A confissão de dívida assinada com certificado tem o texto de antes: com a
  // dívida mudada ela não vale mais — como no contrato de aluguel editado.
  await descartarAssinatura("confissao_divida", id);
  revalidate();
  return { ok: true };
}

export async function deleteLoan(id: string) {
  const supabase = createClient();

  // O que esta dívida deixou no caixa quando o módulo ainda lançava sozinho
  // NÃO é tocado: é passado do dono, e ver o caixa encolher por causa de uma
  // exclusão feita aqui é o susto que este módulo existe para não dar. Sobrou
  // um "A RECEBER" lá? Quem apaga é ele, em Finanças.
  const { data: attachments } = await supabase
    .from("loan_attachments")
    .select("storage_path")
    .eq("loan_id", id);

  // Os comprovantes, sim: são arquivos DESTE módulo, e sem a dívida eles
  // viram lixo pago no storage.
  if (attachments && attachments.length > 0) {
    await removerArquivos(attachments.map((a) => a.storage_path));
  }

  // installments + payments + attachments caem por cascade
  const { error } = await supabase.from("loans").delete().eq("id", id);
  if (error) return { error: error.message };
  // a confissão assinada desta dívida vira lixo sem ela
  await descartarAssinatura("confissao_divida", id);

  revalidate();
  return { ok: true };
}

export async function setLoanStatus(id: string, status: LoanStatus) {
  const supabase = createClient();
  const { error } = await supabase.from("loans").update({ status }).eq("id", id);
  if (error) return { error: error.message };
  revalidate();
  return { ok: true };
}

// ── Pagamentos ─────────────────────────────────────────────────────────────

export interface PaymentInput {
  amount: number;
  payment_date: string;
  installment_id?: string | null;
  notes?: string | null;
}

export async function addPayment(loanId: string, input: PaymentInput) {
  if (!(input.amount > 0)) return { error: "Valor do pagamento inválido" };
  if (!input.payment_date) return { error: "Data do pagamento é obrigatória" };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  // O pagamento fica SÓ aqui: abate o saldo do devedor e marca a parcela.
  // A entrada no caixa é lançada à mão pelo dono, no dia em que o dinheiro
  // entrou de verdade — foi para isso que a integração automática saiu.
  const { error } = await supabase.from("loan_payments").insert({
    loan_id: loanId,
    installment_id: input.installment_id || null,
    amount: input.amount,
    payment_date: input.payment_date,
    notes: input.notes?.trim() ? input.notes.trim().toUpperCase() : null,
    created_by: user.id,
  });
  if (error) return { error: error.message };

  if (input.installment_id) {
    await supabase.from("loan_installments").update({ paid: true }).eq("id", input.installment_id);
  }

  await recomputeStatus(supabase, loanId);
  revalidate();
  return { ok: true };
}

export async function deletePayment(paymentId: string) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: payment } = await supabase
    .from("loan_payments")
    .select("loan_id, installment_id")
    .eq("id", paymentId)
    .single();
  if (!payment) return { error: "Pagamento não encontrado" };

  // A entrada que um pagamento ANTIGO deixou no caixa fica lá: é dinheiro que
  // o dono já conferiu, e quem decide tirar é ele, em Finanças.
  await supabase.from("loan_payments").delete().eq("id", paymentId);

  if (payment.installment_id) {
    await supabase
      .from("loan_installments")
      .update({ paid: false })
      .eq("id", payment.installment_id);
  }

  await recomputeStatus(supabase, payment.loan_id);
  revalidate();
  return { ok: true };
}

// ── Comprovantes (anexos) ────────────────────────────────────────────────────

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

/** Faz upload de um ou mais comprovantes para o bucket 'attachments' sob loans/<id>/. */
export async function uploadLoanAttachments(loanId: string, formData: FormData) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { error: "Nenhum arquivo selecionado" };

  const paymentId = (formData.get("payment_id") as string) || null;
  const rows: Record<string, unknown>[] = [];
  const errors: string[] = [];

  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) {
      errors.push(`${file.name}: maior que 10 MB`);
      continue;
    }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `loans/${loanId}/${randomUUID()}_${safeName}`;

    const { error: uploadErr } = await uploadArquivo(path, file);

    if (uploadErr) {
      errors.push(`${file.name}: ${uploadErr.message}`);
      continue;
    }

    rows.push({
      loan_id: loanId,
      payment_id: paymentId,
      storage_path: path,
      file_name: file.name,
      file_size: file.size,
      mime_type: file.type || null,
      created_by: user.id,
    });
  }

  if (rows.length > 0) {
    const { error } = await supabase.from("loan_attachments").insert(rows);
    if (error) return { error: error.message };
  }

  revalidate();
  if (errors.length > 0) return { ok: true as const, warning: errors.join("; ") };
  return { ok: true as const };
}

/** Gera uma URL assinada (1h) para abrir/baixar um comprovante. */
export async function getLoanAttachmentSignedUrl(storagePath: string) {
  return { url: urlDoArquivo(storagePath) };
}

export async function deleteLoanAttachment(id: string) {
  const supabase = createClient();

  const { data: att } = await supabase
    .from("loan_attachments")
    .select("storage_path")
    .eq("id", id)
    .single();
  if (!att) return { error: "Comprovante não encontrado" };

  await removerArquivos([att.storage_path]);

  const { error } = await supabase.from("loan_attachments").delete().eq("id", id);
  if (error) return { error: error.message };

  revalidate();
  return { ok: true };
}

// ── Boletos da dívida (migration 139) ─────────────────────────────────────────
// Do mesmo jeito dos boletos do aluguel: "Gerar no sistema" cria os boletos
// (um por parcela, ou um com o saldo); depois de confirmar, "Gerar no banco"
// registra na Cora. Pago no banco, a baixa entra sozinha — ver
// lib/devedores-boletos-banco. Nada disso encosta no caixa.

/** "Gerar no sistema": os boletos que faltam, só aqui (sem banco). */
export async function gerarBoletosDaDivida(loanId: string) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };
  const r = await criarBoletosDaDividaNoSistema(supabase, loanId, user.id);
  revalidate();
  if (r.gerados === 0 && r.aviso) return { error: r.aviso };
  return { ok: true as const, ...r };
}

/** "Gerar no banco": um boleto (id) ou todos os da dívida que estão só no sistema. */
export async function gerarBoletoDaDividaNoBanco(loanId: string, boletoId: string | null) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };
  const r = await registrarBoletosDaDividaNoBanco(supabase, loanId, boletoId ? [boletoId] : null);
  revalidate();
  if (r.gerados === 0 && r.aviso) return { error: r.aviso };
  return { ok: true as const, ...r };
}

/** Cancela um boleto da dívida (pagou de outro jeito, valor errado...). */
export async function cancelarBoletoDivida(id: string) {
  const supabase = createClient();
  const r = await cancelarBoletoDaDivida(supabase, id);
  revalidate();
  return r;
}

// a última conferência automática (por processo): abrir a tela várias vezes
// seguidas não pergunta à Cora toda vez
let ultimaConferenciaDividas = 0;

/**
 * Confere na Cora os boletos de dívida em aberto no banco e dá a baixa dos
 * pagos. A tela de Devedores chama sozinha ao abrir (no máximo a cada 5 min).
 */
export async function conferirPagamentosDasDividas(agora = false) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };
  if (!agora && Date.now() - ultimaConferenciaDividas < 5 * 60 * 1000)
    return { ok: true as const, conferidos: 0, baixados: 0 };
  ultimaConferenciaDividas = Date.now();
  const r = await conferirBoletosDasDividasNaCora(supabase);
  if (r.baixados > 0) revalidate();
  if (agora && r.erros.length > 0 && r.baixados === 0)
    return { error: `Não consegui conferir no banco: ${r.erros[0]}` };
  return { ok: true as const, conferidos: r.conferidos, baixados: r.baixados };
}

// ── Checklist de entrega de veículo (migration 150) ─────────────────────────

export interface ChecklistVeiculoInput {
  loan_id: string | null;
  buyer_name: string;
  buyer_document: string;
  buyer_rg: string;
  buyer_address: string;
  buyer_phone: string;
  vehicle_model: string;
  vehicle_plate: string;
  vehicle_year: string;
  vehicle_color: string;
  vehicle_chassis: string;
  vehicle_renavam: string;
  vehicle_km: string;
  delivery_place: string;
  delivery_date: string;
  notes: string;
}

/** Em branco vira nulo; o resto, sem espaço sobrando e em caixa alta. */
function textoOuNulo(s: string | null | undefined): string | null {
  const t = (s ?? "").trim().replace(/\s+/g, " ");
  return t ? t.toUpperCase() : null;
}

/**
 * Grava o checklist (novo ou corrigido) e devolve o id — a tela abre a folha
 * para imprimir em seguida. Não mexe na dívida nem no caixa.
 */
export async function salvarChecklistVeiculo(id: string | null, input: ChecklistVeiculoInput) {
  const nome = textoOuNulo(input.buyer_name);
  if (!nome) return { error: "Escreva o nome de quem está recebendo o veículo" };
  if (!input.delivery_date) return { error: "Informe o dia da entrega" };

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const campos = {
    loan_id: input.loan_id || null,
    buyer_name: nome,
    buyer_document: textoOuNulo(input.buyer_document),
    buyer_rg: textoOuNulo(input.buyer_rg),
    buyer_address: textoOuNulo(input.buyer_address),
    buyer_phone: textoOuNulo(input.buyer_phone),
    vehicle_model: textoOuNulo(input.vehicle_model),
    vehicle_plate: textoOuNulo(input.vehicle_plate),
    vehicle_year: textoOuNulo(input.vehicle_year),
    vehicle_color: textoOuNulo(input.vehicle_color),
    vehicle_chassis: textoOuNulo(input.vehicle_chassis),
    vehicle_renavam: textoOuNulo(input.vehicle_renavam),
    vehicle_km: textoOuNulo(input.vehicle_km),
    delivery_place: textoOuNulo(input.delivery_place),
    delivery_date: input.delivery_date,
    notes: textoOuNulo(input.notes),
  };

  const res = id
    ? await supabase.from("vehicle_delivery_checklists").update(campos).eq("id", id).select("id").single()
    : await supabase
        .from("vehicle_delivery_checklists")
        .insert({ ...campos, created_by: user.id })
        .select("id")
        .single();

  if (res.error || !res.data) {
    const msg = res.error?.message ?? "";
    if (/vehicle_delivery_checklists/.test(msg) && /does not exist|schema cache/i.test(msg))
      return { error: "Falta rodar a migration 150 (checklist de entrega de veículo)." };
    if (/row-level security/i.test(msg)) return { error: "Seu usuário não pode gravar em Devedores." };
    return { error: `Erro ao salvar o checklist: ${msg || "tente de novo"}` };
  }

  // O RG que faltava no cadastro do devedor e foi digitado aqui fica gravado
  // na dívida dele: da próxima vez (outro checklist, a confissão de dívida)
  // ele já vem. Só preenche o que está em branco — nunca troca um RG que existe.
  if (campos.loan_id && campos.buyer_rg) {
    await supabase
      .from("loans")
      .update({ borrower_rg: campos.buyer_rg })
      .eq("id", campos.loan_id)
      .or("borrower_rg.is.null,borrower_rg.eq.");
  }
  revalidate();
  return { ok: true as const, id: (res.data as { id: string }).id };
}

export async function excluirChecklistVeiculo(id: string) {
  const supabase = createClient();
  const { error } = await supabase.from("vehicle_delivery_checklists").delete().eq("id", id);
  if (error) return { error: `Erro ao excluir: ${error.message}` };
  revalidate();
  return { ok: true as const };
}
