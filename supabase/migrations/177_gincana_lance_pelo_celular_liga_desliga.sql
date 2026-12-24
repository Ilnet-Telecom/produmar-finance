-- ============================================================================
-- 177 — GINCANA: o leiloeiro liga e desliga o lance pelo celular
-- ============================================================================
-- Com o lance pelo celular desligado, a carteira continua mostrando o item no
-- telão e o maior lance, mas não aceita lance: o participante levanta a mão e
-- o leiloeiro registra. Começa ligado (como era até agora).
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

alter table public.gincana_provas
  add column if not exists lance_pelo_celular boolean not null default true;

comment on column public.gincana_provas.lance_pelo_celular is
  'No leilão: se o participante pode dar lance pelo celular (a carteira). Desligado, só o leiloeiro registra lances (migration 177).';
