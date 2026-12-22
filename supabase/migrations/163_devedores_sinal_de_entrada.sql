-- ============================================================================
-- PRODUMAR — DEVEDORES: SINAL DE ENTRADA COM DATA PRÓPRIA
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- Rodar DEPOIS das migrations 006 e 139.
-- ============================================================================
-- Por que:
--
--   Como o caução nos aluguéis: o cliente escolhe o dia de vencimento das
--   parcelas, mas dá um sinal de entrada numa data diferente. A dívida passa
--   a guardar o valor e o dia desse sinal; o resto do total é dividido nas
--   parcelas (ou fica para pagar de uma vez) a partir do vencimento escolhido.
--
--   O sinal vira a parcela de número 0 em loan_installments — assim ele tem
--   boleto próprio, aparece no carnê, entra na confissão de dívida e é dado
--   como pago do mesmo jeito das outras parcelas.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

begin;

alter table public.loans
  add column if not exists down_payment_amount numeric(14, 2)
    check (down_payment_amount is null or down_payment_amount > 0),
  add column if not exists down_payment_date date;

comment on column public.loans.down_payment_amount is
  'Sinal de entrada (R$), pago numa data própria — a parcela 0 de loan_installments. Null = sem sinal.';
comment on column public.loans.down_payment_date is
  'Dia em que o sinal de entrada vence.';

commit;
