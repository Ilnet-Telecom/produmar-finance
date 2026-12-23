-- ============================================================================
-- 171 — GINCANA: o símbolo da moeda do leilão é IL$
-- ============================================================================
-- A moeda se chama ILNET e o símbolo é IL$ (como o R$ do real). A frase de
-- saldo insuficiente do pagamento passa a escrever IL$ 100,00. O resto da
-- função é igual ao da 170.
-- ============================================================================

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
    return 'Saldo insuficiente: a carteira tem IL$ '
      || translate(to_char(v_saldo, 'FM999,999,990.00'), ',.', '.,')
      || ' e a cobrança é de IL$ '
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
  'Paga uma cobrança da gincana: confere o saldo do leilão (valor inicial + dinheiro adicionado − já pago), com a carteira travada, e marca paga. Devolve ok ou a frase do problema (migrations 169 a 171).';
