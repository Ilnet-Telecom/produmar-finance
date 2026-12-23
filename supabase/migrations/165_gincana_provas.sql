-- ============================================================================
-- PRODUMAR — GINCANA COM VÁRIAS PROVAS: o leilão vira uma prova
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- Depende da migration 164.
-- ============================================================================
-- Por que:
--
--   A gincana tem várias PROVAS, e o leilão é só uma delas. Agora:
--
--   • gincana_provas — as provas da gincana, na ordem. Cada prova é de um
--     tipo: "pontos" (a prova comum: cada participante faz pontos) ou
--     "leilao" (o leilão com dinheiro de brincadeira, com o caixa do
--     leiloeiro e a carteira no celular). O leilão tem o seu valor inicial.
--
--   • gincana_pontos — os pontos de cada participante em cada prova (vale
--     também para o leilão, se ele der pontos). O placar soma tudo.
--
--   • gincana_cobrancas.prova_id — cada item arrematado é de um leilão.
--
--   O SALDO da carteira passa a ser de cada leilão: o valor inicial do leilão
--   menos o que o participante já pagou nele. É calculado na hora, então quem
--   entra depois na gincana já começa com a carteira cheia, e dois leilões não
--   misturam dinheiro. A função de pagamento confere esse saldo com a carteira
--   travada (dois toques ao mesmo tempo não pagam duas vezes).
--
--   As colunas antigas (gincanas.valor_inicial e gincana_participantes.saldo)
--   ficam no banco, sem uso. Uma gincana que já existia ganha a prova
--   "Leilão" com os itens dela.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- As provas
-- ----------------------------------------------------------------------------
create table if not exists public.gincana_provas (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  tipo text not null default 'pontos' check (tipo in ('pontos', 'leilao')),
  -- só no leilão: o dinheiro de brincadeira com que cada participante começa
  valor_inicial numeric(12, 2),
  ordem int not null default 0,
  created_at timestamptz not null default now(),
  constraint gincana_provas_leilao_tem_valor
    check (tipo <> 'leilao' or (valor_inicial is not null and valor_inicial > 0))
);

create index if not exists idx_gincana_provas_gincana
  on public.gincana_provas (gincana_id, ordem);

comment on table public.gincana_provas is
  'Provas da gincana: "pontos" (prova comum) ou "leilao" (dinheiro de brincadeira, valor_inicial por participante) (migration 165).';

-- ----------------------------------------------------------------------------
-- Os pontos de cada participante em cada prova
-- ----------------------------------------------------------------------------
create table if not exists public.gincana_pontos (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  participante_id uuid not null references public.gincana_participantes(id) on delete cascade,
  pontos numeric(10, 2) not null default 0,
  updated_at timestamptz not null default now(),
  unique (prova_id, participante_id)
);

create index if not exists idx_gincana_pontos_gincana
  on public.gincana_pontos (gincana_id);

comment on table public.gincana_pontos is
  'Pontos de cada participante em cada prova da gincana; o placar soma tudo (migration 165).';

-- ----------------------------------------------------------------------------
-- Cada item arrematado é de um leilão
-- ----------------------------------------------------------------------------
alter table public.gincana_cobrancas
  add column if not exists prova_id uuid references public.gincana_provas(id) on delete cascade;

create index if not exists idx_gincana_cobrancas_prova
  on public.gincana_cobrancas (prova_id, participante_id);

-- Gincana que já existia (da migration 164): ganha a prova "Leilão", com o
-- valor que ela tinha, e os itens arrematados passam a ser dessa prova.
insert into public.gincana_provas (gincana_id, nome, tipo, valor_inicial, ordem)
select g.id, 'Leilão', 'leilao', coalesce(nullif(g.valor_inicial, 0), 2617), 1
  from public.gincanas g
 where not exists (select 1 from public.gincana_provas p where p.gincana_id = g.id);

update public.gincana_cobrancas c
   set prova_id = (
     select p.id from public.gincana_provas p
      where p.gincana_id = c.gincana_id and p.tipo = 'leilao'
      order by p.ordem, p.created_at
      limit 1
   )
 where c.prova_id is null;

alter table public.gincana_cobrancas alter column prova_id set not null;

-- As colunas antigas ficam, sem uso: o app novo não grava mais nelas.
alter table public.gincana_participantes alter column saldo set default 0;

comment on column public.gincana_participantes.saldo is
  'Sem uso desde a migration 165: o saldo é de cada leilão (valor_inicial da prova menos o já pago).';
comment on column public.gincanas.valor_inicial is
  'Sem uso desde a migration 165: o valor inicial é de cada prova de leilão.';

-- ----------------------------------------------------------------------------
-- O pagamento: o saldo é do leilão da cobrança
-- ----------------------------------------------------------------------------
create or replace function public.gincana_baixar_cobranca(
  p_cobranca uuid,
  p_participante uuid,
  p_pelo text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cobranca public.gincana_cobrancas%rowtype;
  v_inicial numeric(12, 2);
  v_pago numeric(12, 2);
  v_saldo numeric(12, 2);
begin
  if p_pelo not in ('celular', 'caixa') then
    return 'Forma de pagamento inválida.';
  end if;

  select * into v_cobranca
    from public.gincana_cobrancas
   where id = p_cobranca
   for update;

  if not found or v_cobranca.participante_id <> p_participante then
    return 'Cobrança não encontrada.';
  end if;
  if v_cobranca.situacao = 'paga' then
    return 'Esta cobrança já foi paga.';
  end if;
  if v_cobranca.situacao = 'cancelada' then
    return 'O leiloeiro cancelou esta cobrança.';
  end if;

  -- trava a carteira: dois pagamentos do mesmo participante entram em fila
  perform 1 from public.gincana_participantes where id = p_participante for update;

  select valor_inicial into v_inicial
    from public.gincana_provas
   where id = v_cobranca.prova_id;

  select coalesce(sum(valor), 0) into v_pago
    from public.gincana_cobrancas
   where prova_id = v_cobranca.prova_id
     and participante_id = p_participante
     and situacao = 'paga';

  v_saldo := coalesce(v_inicial, 0) - v_pago;

  if v_saldo < v_cobranca.valor then
    return 'Saldo insuficiente: a carteira tem R$ '
      || translate(to_char(v_saldo, 'FM999,999,990.00'), ',.', '.,')
      || ' e a cobrança é de R$ '
      || translate(to_char(v_cobranca.valor, 'FM999,999,990.00'), ',.', '.,') || '.';
  end if;

  update public.gincana_cobrancas
     set situacao = 'paga', pago_pelo = p_pelo, pago_em = now()
   where id = p_cobranca;

  return 'ok';
end;
$$;

revoke all on function public.gincana_baixar_cobranca(uuid, uuid, text) from public;
revoke all on function public.gincana_baixar_cobranca(uuid, uuid, text) from anon, authenticated;
grant execute on function public.gincana_baixar_cobranca(uuid, uuid, text) to service_role;

comment on function public.gincana_baixar_cobranca(uuid, uuid, text) is
  'Paga uma cobrança da gincana: confere o saldo do leilão (valor inicial menos o já pago), com a carteira travada, e marca paga. Devolve ok ou a frase do problema (migration 165).';

-- ============================================================================
-- ROW LEVEL SECURITY — só quem tem o módulo Gincana lê e grava pelo login.
-- ============================================================================
alter table public.gincana_provas enable row level security;
alter table public.gincana_pontos enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_provas' and policyname = 'gincana_provas_modulo') then
    create policy "gincana_provas_modulo" on public.gincana_provas
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'gincana_pontos' and policyname = 'gincana_pontos_modulo') then
    create policy "gincana_pontos_modulo" on public.gincana_pontos
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;
