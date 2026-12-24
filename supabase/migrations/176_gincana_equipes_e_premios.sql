-- ============================================================================
-- 176 — GINCANA: equipes com membros e o prêmio em IL$ das provas
-- ============================================================================
-- Os participantes da gincana (os de prova_id nulo, que pontuam no placar)
-- passam a ser as EQUIPES, e cada equipe tem os seus MEMBROS.
--
-- Cada prova pode dar um PRÊMIO em IL$ para a equipe (quem fez ou venceu a
-- prova). O prêmio é dividido igualmente entre os membros da equipe e, num
-- toque, lançado no caixa do leilão: cada membro recebe a parte dele como
-- dinheiro adicionado (gincana_creditos) na carteira do leilão. O membro que
-- ainda não está no leilão entra nele na hora, pelo nome.
--
--   * gincana_membros            — os membros de cada equipe
--   * gincana_premios            — o prêmio em IL$ de cada equipe em cada prova
--   * gincana_creditos.premio_id — de que prêmio veio o dinheiro
--   * gincana_lancar_premios()   — divide e lança no caixa do leilão
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

create table if not exists public.gincana_membros (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  equipe_id uuid not null references public.gincana_participantes(id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  ordem int not null default 0,
  created_at timestamptz not null default now(),
  unique (equipe_id, nome)
);

create index if not exists gincana_membros_gincana_idx
  on public.gincana_membros (gincana_id, equipe_id, ordem);

comment on table public.gincana_membros is
  'Os membros de cada equipe da gincana; o prêmio da equipe é dividido entre eles (migration 176).';

create table if not exists public.gincana_premios (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  equipe_id uuid not null references public.gincana_participantes(id) on delete cascade,
  valor numeric(12, 2) not null check (valor > 0),
  -- quando foi lançado no caixa do leilão (nulo = esperando) e em qual leilão
  lancado_em timestamptz,
  leilao_id uuid references public.gincana_provas(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (prova_id, equipe_id)
);

create index if not exists gincana_premios_gincana_idx
  on public.gincana_premios (gincana_id, lancado_em);

comment on table public.gincana_premios is
  'O prêmio em IL$ de cada equipe em cada prova; dividido entre os membros e lançado no caixa do leilão (migration 176).';

alter table public.gincana_creditos
  add column if not exists premio_id uuid references public.gincana_premios(id) on delete set null;

alter table public.gincana_membros enable row level security;
alter table public.gincana_premios enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_membros' and policyname = 'gincana_membros_modulo') then
    create policy "gincana_membros_modulo" on public.gincana_membros
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'gincana_premios' and policyname = 'gincana_premios_modulo') then
    create policy "gincana_premios_modulo" on public.gincana_premios
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Lança os prêmios que estão esperando no caixa do leilão escolhido.
-- Cada prêmio é dividido em partes iguais entre os membros da equipe (o
-- centavo que sobra vai para os primeiros da lista, para a soma bater). O
-- membro entra no leilão pelo nome, se ainda não estiver. Prêmio de equipe sem
-- membros fica esperando. Tudo numa transação: ou lança tudo, ou nada.
-- Roda com o login de quem lança (o RLS do módulo vale).
-- Devolve: lancados (quantos prêmios), total (IL$), creditos (quantos
-- lançamentos), sem_membros (nomes das equipes), novos (membros que entraram
-- no leilão agora).
-- ----------------------------------------------------------------------------
create or replace function public.gincana_lancar_premios(p_leilao uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_leilao public.gincana_provas%rowtype;
  v_premio record;
  v_membro record;
  v_n int;
  v_i int;
  v_centavos bigint;
  v_base bigint;
  v_resto bigint;
  v_parte numeric(12, 2);
  v_part uuid;
  v_ordem int;
  v_lancados int := 0;
  v_creditos int := 0;
  v_total numeric(12, 2) := 0;
  v_sem_membros text[] := '{}';
  v_novos text[] := '{}';
begin
  select * into v_leilao from public.gincana_provas where id = p_leilao for update;
  if not found or v_leilao.tipo <> 'leilao' then
    raise exception 'Escolha um leilão para lançar os prêmios.';
  end if;

  for v_premio in
    select pr.*, e.nome as equipe, p.nome as prova
      from public.gincana_premios pr
      join public.gincana_participantes e on e.id = pr.equipe_id
      join public.gincana_provas p on p.id = pr.prova_id
     where pr.gincana_id = v_leilao.gincana_id and pr.lancado_em is null
     order by pr.created_at
       for update of pr
  loop
    select count(*) into v_n from public.gincana_membros where equipe_id = v_premio.equipe_id;
    if v_n = 0 then
      if not (v_premio.equipe = any (v_sem_membros)) then
        v_sem_membros := v_sem_membros || v_premio.equipe;
      end if;
      continue;
    end if;

    v_centavos := round(v_premio.valor * 100);
    v_base := v_centavos / v_n;
    v_resto := v_centavos - v_base * v_n;
    v_i := 0;

    for v_membro in
      select * from public.gincana_membros where equipe_id = v_premio.equipe_id order by ordem, created_at
    loop
      v_i := v_i + 1;
      v_parte := (v_base + case when v_i <= v_resto then 1 else 0 end)::numeric / 100;
      continue when v_parte <= 0;

      -- o membro no leilão, pelo nome; se não está, entra agora
      select id into v_part
        from public.gincana_participantes
       where prova_id = p_leilao and nome = v_membro.nome;
      if v_part is null then
        select coalesce(max(ordem), 0) + 1 into v_ordem
          from public.gincana_participantes where prova_id = p_leilao;
        insert into public.gincana_participantes (gincana_id, prova_id, nome, ordem)
        values (v_leilao.gincana_id, p_leilao, v_membro.nome, v_ordem)
        returning id into v_part;
        v_novos := v_novos || v_membro.nome;
      end if;

      insert into public.gincana_creditos (gincana_id, prova_id, participante_id, valor, motivo, premio_id, created_by)
      values (
        v_leilao.gincana_id, p_leilao, v_part, v_parte,
        'Prêmio ' || v_premio.prova || ' — ' || v_premio.equipe,
        v_premio.id, auth.uid()
      );
      v_creditos := v_creditos + 1;
    end loop;

    update public.gincana_premios
       set lancado_em = now(), leilao_id = p_leilao
     where id = v_premio.id;
    v_lancados := v_lancados + 1;
    v_total := v_total + v_premio.valor;
  end loop;

  return jsonb_build_object(
    'lancados', v_lancados,
    'total', v_total,
    'creditos', v_creditos,
    'sem_membros', to_jsonb(v_sem_membros),
    'novos', to_jsonb(v_novos)
  );
end;
$$;

revoke all on function public.gincana_lancar_premios(uuid) from public;
revoke all on function public.gincana_lancar_premios(uuid) from anon;
grant execute on function public.gincana_lancar_premios(uuid) to authenticated, service_role;

comment on function public.gincana_lancar_premios(uuid) is
  'Lança no caixa do leilão os prêmios em IL$ que estão esperando: divide entre os membros da equipe e vira dinheiro adicionado na carteira de cada um (migration 176).';
