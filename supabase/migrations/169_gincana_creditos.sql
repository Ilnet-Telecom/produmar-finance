-- ============================================================================
-- 169 — GINCANA: o leiloeiro adiciona dinheiro na carteira de um participante
-- ============================================================================
-- Durante o leilão o participante pode ganhar mais dinheiro de brincadeira (um
-- prêmio, uma prova, uma compra de fichas...). O leiloeiro lança o valor e ele
-- entra na carteira na hora: o celular do participante e o caixa mostram.
--
-- O saldo de cada um no leilão passa a ser:
--   valor inicial do leilão + dinheiro adicionado − o que já pagou
-- ============================================================================

create table if not exists public.gincana_creditos (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  participante_id uuid not null references public.gincana_participantes(id) on delete cascade,
  valor numeric(12,2) not null check (valor > 0),
  motivo text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists gincana_creditos_prova_idx
  on public.gincana_creditos (prova_id, participante_id);

comment on table public.gincana_creditos is
  'Dinheiro de brincadeira que o leiloeiro adicionou à carteira de um participante do leilão (migration 169).';

-- ----------------------------------------------------------------------------
-- O pagamento: o saldo agora soma o dinheiro adicionado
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
  v_creditos numeric(12, 2);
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

  select coalesce(sum(valor), 0) into v_creditos
    from public.gincana_creditos
   where prova_id = v_cobranca.prova_id
     and participante_id = p_participante;

  select coalesce(sum(valor), 0) into v_pago
    from public.gincana_cobrancas
   where prova_id = v_cobranca.prova_id
     and participante_id = p_participante
     and situacao = 'paga';

  v_saldo := coalesce(v_inicial, 0) + v_creditos - v_pago;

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
  'Paga uma cobrança da gincana: confere o saldo do leilão (valor inicial + dinheiro adicionado − já pago), com a carteira travada, e marca paga. Devolve ok ou a frase do problema (migration 169).';

-- ============================================================================
-- ROW LEVEL SECURITY — só quem tem o módulo Gincana lê e grava pelo login.
-- ============================================================================
alter table public.gincana_creditos enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_creditos' and policyname = 'gincana_creditos_modulo') then
    create policy "gincana_creditos_modulo" on public.gincana_creditos
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;
