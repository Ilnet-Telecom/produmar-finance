-- ============================================================================
-- 167 — GINCANA: o leilão tem os seus próprios participantes
-- ============================================================================
-- O leilão é uma brincadeira à parte da gincana: quem participa dele é
-- cadastrado dentro da prova de leilão, não na gincana.
--
--   prova_id null      → participante da gincana (pontos e placar)
--   prova_id = leilão  → participante só daquele leilão (carteira e caixa)
--
-- O nome é único dentro de cada grupo: a mesma pessoa pode estar na gincana e
-- no leilão. Apagar o leilão apaga os participantes dele.
-- ============================================================================

alter table public.gincana_participantes
  add column if not exists prova_id uuid references public.gincana_provas(id) on delete cascade;

create index if not exists gincana_participantes_prova_idx
  on public.gincana_participantes (prova_id, ordem);

-- o nome repetido era barrado na gincana inteira; agora é por grupo
alter table public.gincana_participantes
  drop constraint if exists gincana_participantes_gincana_id_nome_key;

create unique index if not exists gincana_participantes_nome_no_grupo
  on public.gincana_participantes (
    gincana_id,
    coalesce(prova_id, '00000000-0000-0000-0000-000000000000'::uuid),
    nome
  );

comment on column public.gincana_participantes.prova_id is
  'Leilão do participante (migration 167). Null = participante da gincana.';
