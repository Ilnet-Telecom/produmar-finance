-- ============================================================================
-- 174 — GINCANA: o BINGO
-- ============================================================================
-- Prova nova do tipo "bingo". O sorteador escolhe quantos números o bingo tem
-- (ex: 75) e vai tocando em "Sortear a primeira bola" / "Sortear a próxima
-- bola". Cada bola sorteada fica gravada na ordem em que saiu; o telão do
-- bingo (/telao/<token>, o mesmo link da 170) mostra a bola da vez bem grande
-- e as já sorteadas embaixo, na ordem de chamada.
--
--   * gincana_provas.tipo         — passa a aceitar 'bingo'
--   * gincana_provas.bingo_total  — quantos números o bingo tem (1 até N)
--   * gincana_bingo_bolas         — as bolas sorteadas, na ordem
--   * gincana_sortear_bola(prova) — sorteia uma bola que ainda não saiu
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

alter table public.gincana_provas drop constraint if exists gincana_provas_tipo_check;
alter table public.gincana_provas
  add constraint gincana_provas_tipo_check check (tipo in ('pontos', 'leilao', 'bingo'));

alter table public.gincana_provas
  add column if not exists bingo_total int;

alter table public.gincana_provas drop constraint if exists gincana_provas_bingo_tem_total;
alter table public.gincana_provas
  add constraint gincana_provas_bingo_tem_total
  check (tipo <> 'bingo' or (bingo_total is not null and bingo_total between 2 and 999));

comment on column public.gincana_provas.bingo_total is
  'Só no bingo: quantos números o bingo tem — sorteia de 1 até este número (migration 174).';

create table if not exists public.gincana_bingo_bolas (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  numero int not null check (numero > 0),
  ordem int not null check (ordem > 0),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (prova_id, numero),
  unique (prova_id, ordem)
);

comment on table public.gincana_bingo_bolas is
  'As bolas sorteadas do bingo, na ordem em que saíram (migration 174).';

alter table public.gincana_bingo_bolas enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_bingo_bolas' and policyname = 'gincana_bingo_bolas_modulo') then
    create policy "gincana_bingo_bolas_modulo" on public.gincana_bingo_bolas
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- O sorteio: trava a prova (dois toques ao mesmo tempo viram um de cada vez),
-- escolhe ao acaso um número que ainda não saiu e grava na próxima ordem.
-- Roda com o login de quem sorteia (o RLS do módulo vale).
-- Devolve o número sorteado, ou null quando todas as bolas já saíram.
-- ----------------------------------------------------------------------------
create or replace function public.gincana_sortear_bola(p_prova uuid)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_prova public.gincana_provas%rowtype;
  v_numero int;
  v_ordem int;
begin
  select * into v_prova from public.gincana_provas where id = p_prova for update;
  if not found then
    raise exception 'Bingo não encontrado.';
  end if;
  if v_prova.tipo <> 'bingo' then
    raise exception 'Esta prova não é um bingo.';
  end if;

  select n into v_numero
    from generate_series(1, v_prova.bingo_total) as n
   where not exists (
     select 1 from public.gincana_bingo_bolas b where b.prova_id = p_prova and b.numero = n
   )
   order by random()
   limit 1;

  if v_numero is null then
    return null;
  end if;

  select coalesce(max(ordem), 0) + 1 into v_ordem
    from public.gincana_bingo_bolas where prova_id = p_prova;

  insert into public.gincana_bingo_bolas (gincana_id, prova_id, numero, ordem)
  values (v_prova.gincana_id, p_prova, v_numero, v_ordem);

  return v_numero;
end;
$$;

revoke all on function public.gincana_sortear_bola(uuid) from public;
revoke all on function public.gincana_sortear_bola(uuid) from anon;
grant execute on function public.gincana_sortear_bola(uuid) to authenticated, service_role;

comment on function public.gincana_sortear_bola(uuid) is
  'Sorteia uma bola do bingo que ainda não saiu e grava na ordem; null quando acabaram (migration 174).';

comment on table public.gincana_provas is
  'Provas da gincana: "pontos" (prova comum), "leilao" (dinheiro de brincadeira, valor_inicial por participante) ou "bingo" (bingo_total números, bolas em gincana_bingo_bolas) (migrations 165 e 174).';
