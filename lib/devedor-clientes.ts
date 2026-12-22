import type { Contact, Loan, PropertyBuyer, RentalContract } from "./types";

/**
 * OS CLIENTES JÁ CADASTRADOS — para a dívida nova puxar os dados de alguém que
 * o sistema já conhece, em vez de digitar tudo de novo (pedido do dono).
 *
 * Não existe um cadastro único de pessoas: cada módulo guarda as suas. Aqui
 * elas são juntadas — quem já deveu, os inquilinos e fiadores dos aluguéis, os
 * compradores de imóvel e os clientes de Finanças. A mesma pessoa (mesmo
 * CPF/CNPJ, ou o mesmo nome quando não tem documento) vira uma linha só, e o
 * que faltar num cadastro é completado pelo outro.
 */
export interface ClienteCadastrado {
  chave: string;
  /** De onde veio: "Dívida nº 12", "Inquilino", "Comprador de imóvel"... */
  origens: string[];
  nome: string;
  documento: string;
  telefone: string;
  rg: string;
  nacionalidade: string;
  estadoCivil: string;
  profissao: string;
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  /** Empresa: quem assina por ela. */
  repNome: string;
  repDoc: string;
}

type Parcial = Partial<Omit<ClienteCadastrado, "chave" | "origens">> & { nome: string };

const t = (v: string | null | undefined) => (v ?? "").trim();

function chaveDe(nome: string, documento: string): string {
  const d = documento.replace(/\D/g, "");
  return d.length >= 11 ? `doc:${d}` : `nome:${nome.trim().toUpperCase().replace(/\s+/g, " ")}`;
}

/** Junta os cadastros, na ordem de preferência em que chegam (o primeiro manda). */
export class JuntarClientes {
  private mapa = new Map<string, ClienteCadastrado>();

  add(origem: string, p: Parcial) {
    const nome = t(p.nome).toUpperCase();
    if (!nome) return;
    const documento = t(p.documento);
    const chave = chaveDe(nome, documento);
    const atual = this.mapa.get(chave);
    const novo: ClienteCadastrado = {
      chave,
      origens: [],
      nome,
      documento,
      telefone: t(p.telefone),
      rg: t(p.rg),
      nacionalidade: t(p.nacionalidade),
      estadoCivil: t(p.estadoCivil),
      profissao: t(p.profissao),
      rua: t(p.rua),
      numero: t(p.numero),
      complemento: t(p.complemento),
      bairro: t(p.bairro),
      cidade: t(p.cidade),
      uf: t(p.uf),
      cep: t(p.cep),
      repNome: t(p.repNome),
      repDoc: t(p.repDoc),
    };
    if (!atual) {
      novo.origens = [origem];
      this.mapa.set(chave, novo);
      return;
    }
    // o que já veio fica; só preenche o que estava em branco
    for (const k of Object.keys(novo) as (keyof ClienteCadastrado)[]) {
      if (k === "chave" || k === "origens") continue;
      if (!atual[k] && novo[k]) (atual[k] as string) = novo[k] as string;
    }
    if (!atual.origens.includes(origem)) atual.origens.push(origem);
  }

  lista(): ClienteCadastrado[] {
    return Array.from(this.mapa.values()).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }
}

/** Quem já deveu — a dívida mais nova primeiro (é o cadastro mais em dia). */
export function clientesDasDividas(j: JuntarClientes, dividas: Loan[]) {
  const ordenadas = [...dividas].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  for (const l of ordenadas)
    j.add(`Dívida nº ${l.loan_number}`, {
      nome: l.borrower_name,
      documento: l.borrower_document ?? "",
      telefone: l.borrower_phone ?? "",
      rg: l.borrower_rg ?? "",
      nacionalidade: l.borrower_nationality ?? "",
      estadoCivil: l.borrower_marital_status ?? "",
      profissao: l.borrower_profession ?? "",
      rua: l.borrower_street ?? "",
      numero: l.borrower_number ?? "",
      complemento: l.borrower_complement ?? "",
      bairro: l.borrower_district ?? "",
      cidade: l.borrower_city ?? "",
      uf: l.borrower_state ?? "",
      cep: l.borrower_zip ?? "",
      repNome: l.borrower_rep_name ?? "",
      repDoc: l.borrower_rep_document ?? "",
    });
}

export function clientesDosCompradores(j: JuntarClientes, compradores: PropertyBuyer[]) {
  for (const b of compradores)
    j.add("Comprador de imóvel", {
      nome: b.name,
      documento: b.document ?? "",
      telefone: b.phone ?? "",
      rg: b.rg ?? "",
      nacionalidade: b.nationality ?? "",
      estadoCivil: b.marital_status ?? "",
      profissao: b.profession ?? "",
      rua: b.street ?? "",
      numero: b.number ?? "",
      complemento: b.complement ?? "",
      bairro: b.district ?? "",
      cidade: b.city ?? "",
      cep: b.zip ?? "",
      repNome: b.rep_name ?? "",
      repDoc: b.rep_document ?? "",
    });
}

/** Inquilinos (e os fiadores deles) dos contratos de aluguel. */
export function clientesDosAlugueis(j: JuntarClientes, contratos: RentalContract[]) {
  for (const c of contratos) {
    j.add("Inquilino", {
      nome: c.tenant_name,
      documento: c.tenant_document ?? "",
      telefone: c.tenant_phone ?? "",
      rg: c.tenant_rg ?? "",
      nacionalidade: c.tenant_nationality ?? "",
      estadoCivil: c.tenant_marital_status ?? "",
      profissao: c.tenant_profession ?? "",
      rua: c.tenant_street ?? "",
      numero: c.tenant_number ?? "",
      complemento: c.tenant_complement ?? "",
      bairro: c.tenant_district ?? "",
      cidade: c.tenant_city ?? "",
      cep: c.tenant_zip ?? "",
    });
    if (c.guarantor_name)
      j.add("Fiador", {
        nome: c.guarantor_name,
        documento: c.guarantor_document ?? "",
        telefone: c.guarantor_phone ?? "",
        rg: c.guarantor_rg ?? "",
        rua: c.guarantor_street ?? "",
        numero: c.guarantor_number ?? "",
        complemento: c.guarantor_complement ?? "",
        bairro: c.guarantor_district ?? "",
        cidade: c.guarantor_city ?? "",
        cep: c.guarantor_zip ?? "",
      });
  }
}

/** Os clientes de Finanças — só nome, documento e telefone. */
export function clientesDosContatos(j: JuntarClientes, contatos: Pick<Contact, "name" | "document" | "phone">[]) {
  for (const c of contatos)
    j.add("Cliente", { nome: c.name, documento: c.document ?? "", telefone: c.phone ?? "" });
}
