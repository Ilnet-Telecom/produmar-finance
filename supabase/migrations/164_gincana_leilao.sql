-- ============================================================================
-- PRODUMAR — GINCANA: o leilão com dinheiro de brincadeira no celular
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- ============================================================================
-- Por que:
--
--   Na gincana tem um leilão. Cada participante começa com o mesmo dinheiro de
--   brincadeira (R$ 2.617,00 na primeira) e, quando arremata um item, paga ao
--   leiloeiro. Em vez de imprimir notas, cada um tem a CARTEIRA no celular:
--   abre um link pessoal (sem senha), vê o saldo e paga o que arrematou.
--
--   O leiloeiro, logado no sistema, tem o CAIXA: lança o item arrematado, quem
--   arrematou e o valor. A cobrança aparece no celular do participante, ele
--   toca em "Pagar" e o dinheiro sai da carteira e entra no caixa. Se o
--   celular do participante não estiver à mão, o leiloeiro recebe pelo caixa.
--
--   O PAGAMENTO é uma função do banco (gincana_baixar_cobranca): trava a
--   cobrança e a carteira, confere o saldo e dá a baixa numa transação só.
--   Dois toques ao mesmo tempo não pagam duas vezes, e o saldo nunca fica
--   negativo (a constraint garante).
--
-- Nada é apagado: entram três tabelas e uma função. Rodar de novo não quebra.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- A gincana
-- ----------------------------------------------------------------------------
create table if not exists public.gincanas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(trim(nome)) > 0),
  -- o dinheiro de brincadeira com que cada participante começa
  valor_inicial numeric(12, 2) not null default 2617 check (valor_inicial >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.gincanas is
  'Gincanas com leilão de dinheiro de brincadeira: cada participante começa com valor_inicial (migration 164).';

-- ----------------------------------------------------------------------------
-- Os participantes e a carteira de cada um
-- ----------------------------------------------------------------------------
create table if not exists public.gincana_participantes (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  -- a chave do link pessoal (/carteira/<token>): quem tem o link usa a carteira
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  saldo numeric(12, 2) not null check (saldo >= 0),
  ordem int not null default 0,
  created_at timestamptz not null default now(),
  unique (gincana_id, nome)
);

create index if not exists idx_gincana_participantes_gincana
  on public.gincana_participantes (gincana_id, ordem);

comment on table public.gincana_participantes is
  'Participantes da gincana: o saldo da carteira e a chave do link pessoal, aberto sem senha (migration 164).';

-- ----------------------------------------------------------------------------
-- As cobranças: o item arrematado, quem arrematou e o valor
-- ----------------------------------------------------------------------------
create table if not exists public.gincana_cobrancas (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  participante_id uuid not null references public.gincana_participantes(id) on delete cascade,
  item text not null check (length(trim(item)) > 0),
  valor numeric(12, 2) not null check (valor > 0),
  situacao text not null default 'pendente'
    check (situacao in ('pendente', 'paga', 'cancelada')),
  -- quem deu a baixa: o participante pelo celular ou o leiloeiro pelo caixa
  pago_pelo text check (pago_pelo in ('celular', 'caixa')),
  pago_em timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_gincana_cobrancas_gincana
  on public.gincana_cobrancas (gincana_id, created_at desc);
create index if not exists idx_gincana_cobrancas_participante
  on public.gincana_cobrancas (participante_id, created_at desc);

comment on table public.gincana_cobrancas is
  'Itens arrematados no leilão da gincana: pendente até o participante pagar pelo celular (ou o leiloeiro receber pelo caixa) (migration 164).';

-- ----------------------------------------------------------------------------
-- O pagamento: tira da carteira e põe no caixa, numa transação só
-- ----------------------------------------------------------------------------
-- Devolve 'ok' ou a frase do problema, para a tela mostrar como está.
-- Só o servidor do app chama (service role): o celular do participante passa
-- pela página dele, que confere o link antes; o leiloeiro passa pela tela do
-- caixa, que confere o módulo.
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

  select saldo into v_saldo
    from public.gincana_participantes
   where id = p_participante
   for update;

  if v_saldo < v_cobranca.valor then
    return 'Saldo insuficiente: a carteira tem R$ '
      || translate(to_char(v_saldo, 'FM999,999,990.00'), ',.', '.,')
      || ' e a cobrança é de R$ '
      || translate(to_char(v_cobranca.valor, 'FM999,999,990.00'), ',.', '.,') || '.';
  end if;

  update public.gincana_participantes
     set saldo = saldo - v_cobranca.valor
   where id = p_participante;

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
  'Paga uma cobrança da gincana: confere o saldo, tira da carteira e marca paga, numa transação. Devolve ok ou a frase do problema (migration 164).';

-- ============================================================================
-- ROW LEVEL SECURITY — só quem tem o módulo Gincana lê e grava pelo login.
-- O celular do participante não tem login: a página dele usa o servidor.
-- ============================================================================
alter table public.gincanas enable row level security;
alter table public.gincana_participantes enable row level security;
alter table public.gincana_cobrancas enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincanas' and policyname = 'gincanas_modulo') then
    create policy "gincanas_modulo" on public.gincanas
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'gincana_participantes' and policyname = 'gincana_participantes_modulo') then
    create policy "gincana_participantes_modulo" on public.gincana_participantes
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'gincana_cobrancas' and policyname = 'gincana_cobrancas_modulo') then
    create policy "gincana_cobrancas_modulo" on public.gincana_cobrancas
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;

-- ============================================================================
-- DEPOIS DE RODAR
-- ============================================================================
--   Admin e financeiro já usam. Operador e encarregado precisam do módulo
--   "Gincana" marcado em Configurações → Usuários.
-- ============================================================================
