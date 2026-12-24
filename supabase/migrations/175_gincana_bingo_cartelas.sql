-- ============================================================================
-- 175 — GINCANA: as cartelas do bingo
-- ============================================================================
-- O sorteador cadastra cada cartela do bingo: o número ou o nome que a
-- identifica e os números dela. A cada bola sorteada a tela conta quantos
-- números faltam em cada cartela e mostra as que estão perto de ganhar
-- (5 bolas ou menos), das mais perto para as mais longe.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

create table if not exists public.gincana_bingo_cartelas (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  identificacao text not null check (length(trim(identificacao)) > 0),
  numeros int[] not null check (cardinality(numeros) > 0),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (prova_id, identificacao)
);

create index if not exists gincana_bingo_cartelas_prova_idx
  on public.gincana_bingo_cartelas (prova_id);

comment on table public.gincana_bingo_cartelas is
  'As cartelas do bingo: quem/qual é e os números dela, para conferir quem está perto de ganhar (migration 175).';

alter table public.gincana_bingo_cartelas enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_bingo_cartelas' and policyname = 'gincana_bingo_cartelas_modulo') then
    create policy "gincana_bingo_cartelas_modulo" on public.gincana_bingo_cartelas
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;
