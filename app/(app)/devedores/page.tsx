import { createClient } from "@/lib/supabase/server";
import { DevedoresPageClient } from "@/components/devedores/devedores-page-client";
import type {
  Loan,
  LoanInstallment,
  LoanPayment,
  LoanAttachment,
  LoanBoleto,
  VehicleDeliveryChecklist,
  PropertyBuyer,
  RentalContract,
} from "@/lib/types";
import {
  JuntarClientes,
  clientesDasDividas,
  clientesDosAlugueis,
  clientesDosCompradores,
  clientesDosContatos,
} from "@/lib/devedor-clientes";

export const dynamic = "force-dynamic";

export type LoanWithDetails = Loan & {
  loan_payments: LoanPayment[];
  loan_installments: LoanInstallment[];
  loan_attachments: LoanAttachment[];
  /** Os boletos da dívida (migration 139) — vazio enquanto ela não roda. */
  loan_boletos: LoanBoleto[];
};

export default async function DevedoresPage() {
  const supabase = createClient();

  const [{ data }, boletosRes, checklistsRes, veiculosRes, contratosRes, compradoresRes, contatosRes] = await Promise.all([
    supabase
      .from("loans")
      .select("*, loan_payments(*), loan_installments(*), loan_attachments(*)")
      .order("loan_date", { ascending: false })
      .order("loan_number", { ascending: false }),
    // À parte, e não no select de cima: sem a migration 139 a tabela não existe
    // e o select inteiro cairia — aqui só os boletos vêm vazios.
    supabase.from("loan_boletos").select("*").order("due_date", { ascending: true }),
    // Os checklists de entrega de veículo (migration 150) — à parte pelo mesmo
    // motivo: sem a migration só a lista vem vazia.
    supabase
      .from("vehicle_delivery_checklists")
      .select("*")
      .order("delivery_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(50),
    // Os veículos da frota: a placa e o nome a um toque no checklist
    supabase.from("machines").select("id, name, plate").order("name"),
    // Os outros cadastros de pessoas (inquilino, fiador, comprador de imóvel):
    // o RG que a pessoa já deu — o checklist acha pelo CPF quando a dívida não
    // tem RG — e a lista de "cliente já cadastrado" da dívida nova
    supabase.from("rental_contracts").select("*"),
    supabase.from("property_buyers").select("*"),
    // os clientes de Finanças (só nome, documento e telefone)
    supabase.from("contacts").select("name, document, phone").eq("is_customer", true),
  ]);

  const boletos = boletosRes.error ? [] : ((boletosRes.data as LoanBoleto[]) ?? []);
  const loans = ((data as Omit<LoanWithDetails, "loan_boletos">[]) ?? []).map((l) => ({
    ...l,
    loan_boletos: boletos.filter((b) => b.loan_id === l.id),
  }));

  const checklists = checklistsRes.error ? [] : ((checklistsRes.data as VehicleDeliveryChecklist[]) ?? []);
  const veiculos = veiculosRes.error
    ? []
    : ((veiculosRes.data as { id: string; name: string; plate: string | null }[]) ?? []);

  /** CPF/CNPJ (só os dígitos) → RG, juntado dos outros cadastros. */
  const rgsPorDocumento: Record<string, string> = {};
  const guardarRg = (doc: string | null | undefined, rg: string | null | undefined) => {
    const d = (doc ?? "").replace(/\D/g, "");
    const r = (rg ?? "").trim();
    if (d && r && !rgsPorDocumento[d]) rgsPorDocumento[d] = r;
  };
  const contratos = contratosRes.error ? [] : ((contratosRes.data as RentalContract[]) ?? []);
  const compradores = compradoresRes.error ? [] : ((compradoresRes.data as PropertyBuyer[]) ?? []);
  for (const c of contratos) {
    guardarRg(c.tenant_document, c.tenant_rg);
    guardarRg(c.guarantor_document, c.guarantor_rg);
  }
  for (const b of compradores) guardarRg(b.document, b.rg);

  // "Cliente já cadastrado" na dívida nova: quem já deveu vem primeiro (o
  // cadastro mais completo), depois compradores, inquilinos e Finanças
  const juntar = new JuntarClientes();
  clientesDasDividas(juntar, loans);
  clientesDosCompradores(juntar, compradores);
  clientesDosAlugueis(juntar, contratos);
  if (!contatosRes.error)
    clientesDosContatos(
      juntar,
      (contatosRes.data as { name: string; document: string | null; phone: string | null }[]) ?? []
    );
  const clientes = juntar.lista();

  return (
    <DevedoresPageClient
      loans={loans}
      checklists={checklists}
      veiculos={veiculos}
      rgsPorDocumento={rgsPorDocumento}
      clientes={clientes}
    />
  );
}
