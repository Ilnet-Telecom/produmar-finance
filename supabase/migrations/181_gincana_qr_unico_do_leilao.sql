-- ============================================================================
-- 181 — GINCANA: um QR só para todos no leilão
-- ============================================================================
-- O QR do leilão abre a lista de participantes: a pessoa toca no nome dela e cai
-- na própria carteira. O nome fica preso àquele celular, para ninguém abrir (e
-- gastar) a carteira de outro.
--
--   * gincana_participantes.aparelho — o celular que escolheu o nome (nulo = livre)
--
-- Cada nome tem um celular, e cada celular um nome por leilão. O organizador
-- libera o nome pela tela do leilão (a chave da carteira troca, e o celular
-- antigo perde o acesso). O QR individual continua valendo.
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

alter table public.gincana_participantes
  add column if not exists aparelho text;

create unique index if not exists gincana_participantes_aparelho_idx
  on public.gincana_participantes (prova_id, aparelho)
  where aparelho is not null;

comment on column public.gincana_participantes.aparelho is
  'O celular que escolheu este nome no QR único do leilão; nulo = livre (migration 181).';
