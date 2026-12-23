-- ============================================================================
-- 172 — GINCANA: o participante dá o lance pelo celular
-- ============================================================================
-- Na carteira do celular aparece o item que está no telão. O participante
-- oferta um valor; o lance vai na hora para o telão, com o nome dele, e outro
-- participante pode cobrir, e assim por diante, até o leiloeiro arrematar.
--
-- Vários celulares podem dar lance no mesmo segundo: esta função trava o item
-- e confere tudo de uma vez, então dois lances nunca passam com base no mesmo
-- "maior lance". Só o servidor chama (a carteira confere o link antes).
-- ============================================================================

create or replace function public.gincana_dar_lance(
  p_participante uuid,
  p_item uuid,
  p_valor numeric
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_part public.gincana_participantes%rowtype;
  v_item public.gincana_itens%rowtype;
  v_prova public.gincana_provas%rowtype;
  v_maior numeric(12, 2);
  v_maior_de uuid;
  v_creditos numeric(12, 2);
  v_comprometido numeric(12, 2);
  v_livre numeric(12, 2);
  v_valor numeric(12, 2) := round(p_valor, 2);
begin
  if v_valor is null or v_valor <= 0 then
    return 'Informe o valor do lance.';
  end if;

  select * into v_part from public.gincana_participantes where id = p_participante;
  if not found then
    return 'Participante não encontrado.';
  end if;

  -- trava o item: os lances dele entram em fila
  select * into v_item from public.gincana_itens where id = p_item for update;
  if not found or v_item.prova_id is distinct from v_part.prova_id then
    return 'Este item não está no seu leilão.';
  end if;

  select * into v_prova from public.gincana_provas where id = v_item.prova_id;
  if v_prova.item_no_telao is distinct from v_item.id then
    return 'O leiloeiro já encerrou os lances deste item.';
  end if;

  if exists (
    select 1 from public.gincana_cobrancas
     where item_id = v_item.id and situacao <> 'cancelada'
  ) then
    return 'Este item já foi arrematado.';
  end if;

  select valor, participante_id into v_maior, v_maior_de
    from public.gincana_lances
   where item_id = v_item.id
   order by valor desc, created_at
   limit 1;

  if v_maior is not null and v_maior_de = p_participante then
    return 'Você já tem o maior lance.';
  end if;
  if v_maior is not null and v_valor <= v_maior then
    return 'Alguém já ofertou IL$ '
      || translate(to_char(v_maior, 'FM999,999,990.00'), ',.', '.,')
      || '. Seu lance tem de passar desse valor.';
  end if;
  if v_valor < v_item.lance_inicial then
    return 'O lance inicial deste item é IL$ '
      || translate(to_char(v_item.lance_inicial, 'FM999,999,990.00'), ',.', '.,') || '.';
  end if;

  -- o que a carteira pode gastar: inicial + adicionado − o já cobrado (pago ou esperando)
  select coalesce(sum(valor), 0) into v_creditos
    from public.gincana_creditos
   where prova_id = v_prova.id and participante_id = p_participante;
  select coalesce(sum(valor), 0) into v_comprometido
    from public.gincana_cobrancas
   where prova_id = v_prova.id and participante_id = p_participante and situacao <> 'cancelada';
  v_livre := coalesce(v_prova.valor_inicial, 0) + v_creditos - v_comprometido;

  if v_valor > v_livre then
    return 'Sua carteira só tem IL$ '
      || translate(to_char(v_livre, 'FM999,999,990.00'), ',.', '.,') || ' para gastar.';
  end if;

  insert into public.gincana_lances (gincana_id, prova_id, item_id, participante_id, valor)
  values (v_prova.gincana_id, v_prova.id, v_item.id, p_participante, v_valor);

  return 'ok';
end;
$$;

revoke all on function public.gincana_dar_lance(uuid, uuid, numeric) from public;
revoke all on function public.gincana_dar_lance(uuid, uuid, numeric) from anon, authenticated;
grant execute on function public.gincana_dar_lance(uuid, uuid, numeric) to service_role;

comment on function public.gincana_dar_lance(uuid, uuid, numeric) is
  'Lance dado pelo celular do participante: só no item que está no telão, acima do maior lance e do lance inicial, dentro do que a carteira pode gastar; trava o item. Devolve ok ou a frase do problema (migration 172).';
