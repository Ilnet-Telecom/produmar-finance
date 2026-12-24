-- ============================================================================
-- 180 — GINCANA: o comprador da cartela do bingo
-- ============================================================================
-- Só concorre a cartela que tem o nome do comprador. A cartela sem comprador
-- (não vendida) fica cadastrada, mas não aparece em "Perto de ganhar" nem dá
-- BINGO no telão.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

alter table public.gincana_bingo_cartelas
  add column if not exists comprador text;

comment on column public.gincana_bingo_cartelas.comprador is
  'Quem comprou a cartela. Vazio = não vendida: não concorre (migration 180).';
