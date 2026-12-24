-- ============================================================================
-- 178 — GINCANA: observação da prova (as instruções)
-- ============================================================================
-- Um texto livre em cada prova, para escrever as instruções: como se joga, as
-- regras, o material, quem ganha. Aparece na tela da prova.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

alter table public.gincana_provas
  add column if not exists observacao text;

alter table public.gincana_provas
  drop constraint if exists gincana_provas_observacao_tamanho;
alter table public.gincana_provas
  add constraint gincana_provas_observacao_tamanho check (observacao is null or length(observacao) <= 4000);

comment on column public.gincana_provas.observacao is
  'As instruções da prova (texto livre, até 4000 letras) (migration 178).';
