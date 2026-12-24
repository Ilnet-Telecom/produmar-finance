-- ============================================================================
-- 179 — GINCANA: presença pelo QR code (prova de pontualidade)
-- ============================================================================
-- A prova com pontos pode ter um QR code no local. O membro aponta a câmera do
-- celular, toca na equipe e no nome dele, e fica gravada a hora da chegada (a
-- hora do banco, não a do celular).
--
--   * gincana_provas.presenca_token  — a chave do link do QR (nulo = sem QR)
--   * gincana_provas.presenca_inicio — o dia e a hora em que a prova começa
--   * gincana_presencas              — a chegada de cada membro
--
-- Cada membro registra uma vez, e cada celular registra uma pessoa só.
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

alter table public.gincana_provas
  add column if not exists presenca_token text,
  add column if not exists presenca_inicio timestamptz;

create unique index if not exists gincana_provas_presenca_token_idx
  on public.gincana_provas (presenca_token);

comment on column public.gincana_provas.presenca_token is
  'A chave do link do QR de presença; nulo = a prova não tem QR (migration 179).';
comment on column public.gincana_provas.presenca_inicio is
  'Quando a prova começa, para contar a pontualidade (migration 179).';

create table if not exists public.gincana_presencas (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  equipe_id uuid not null references public.gincana_participantes(id) on delete cascade,
  membro_id uuid not null references public.gincana_membros(id) on delete cascade,
  -- o celular que registrou; nulo = o organizador marcou pela tela da prova
  aparelho text,
  chegou_em timestamptz not null default now(),
  unique (prova_id, membro_id),
  unique (prova_id, aparelho)
);

create index if not exists gincana_presencas_prova_idx
  on public.gincana_presencas (prova_id, chegou_em);

comment on table public.gincana_presencas is
  'A hora em que cada membro chegou à prova, pelo QR code ou marcado pelo organizador (migration 179).';

alter table public.gincana_presencas enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_presencas' and policyname = 'gincana_presencas_modulo') then
    create policy "gincana_presencas_modulo" on public.gincana_presencas
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;
