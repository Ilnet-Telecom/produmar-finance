-- ============================================================================
-- PRODUMAR — ALIMENTAÇÃO: não mexer nas diárias que já foram acertadas
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- Depende da 157, 158 e 159.
-- ============================================================================
-- Por que:
--
--   Pondo a obra na comida dos dias antigos (159), o colaborador ganhava a
--   diária azul daquele dia — mesmo que a semana dele já tivesse sido acertada
--   (paga). Aí aparecia uma diária "nova" num período já fechado, e ela
--   entraria no próximo acerto como se faltasse pagar.
--
--   Agora: se o colaborador já teve um acerto no dia da comida ou depois dele,
--   esse dia está fechado — a comida continua virando custo da obra, mas NÃO
--   lança, não move e não apaga diária nenhuma dele.
--
--   Vale para os três caminhos que lançam a diária azul:
--     • marcar a comida (157),
--     • pôr a obra na comida antiga (159),
--     • ligar a pessoa da comida à ficha (158).
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

-- O dia já está fechado para o colaborador: teve acerto nesse dia ou depois.
create or replace function public.diarista_dia_ja_acertado(p_diarista uuid, p_data date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.diarista_acertos a
    where a.diarista_id = p_diarista
      and a.settled_on >= p_data
  );
$$;

comment on function public.diarista_dia_ja_acertado(uuid, date) is
  'true quando o colaborador já teve acerto no dia ou depois — a alimentação não lança nem mexe em diária desse dia (migration 160).';

-- ----------------------------------------------------------------------------
-- 1. Marcar / desmarcar / pôr obra na comida
-- ----------------------------------------------------------------------------
create or replace function public.alimentacao_refeicao_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_diarista uuid;
  v_valor    numeric(12, 2);
  v_quem     text;
begin
  -- a despesa da obra: refaz a de antes e a de agora
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.alimentacao_recalcular_despesa(old.obra_id, old.data);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.alimentacao_recalcular_despesa(new.obra_id, new.data);
  end if;

  -- desmarcou a comida: a diária azul (ainda não confirmada, não paga) sai junto
  if tg_op = 'DELETE' then
    select diarista_id into v_diarista
    from public.alimentacao_pessoas where id = old.pessoa_id;
    if v_diarista is not null
       and not public.diarista_dia_ja_acertado(v_diarista, old.data) then
      delete from public.diarista_dias
      where diarista_id = v_diarista
        and work_date = old.data
        and origem = 'alimentacao'
        and a_confirmar
        and acerto_id is null;
    end if;
    return old;
  end if;

  select diarista_id into v_diarista
  from public.alimentacao_pessoas where id = new.pessoa_id;
  if v_diarista is null or new.obra_id is null then
    return new;
  end if;

  -- semana já acertada: a comida vira custo da obra, a diária fica como está
  if public.diarista_dia_ja_acertado(v_diarista, new.data) then
    return new;
  end if;

  -- marcação nova, OU marcação antiga que estava sem obra e ganhou uma agora
  if tg_op = 'INSERT' or old.obra_id is null then
    select daily_rate into v_valor from public.diaristas where id = v_diarista;
    select full_name into v_quem from public.profiles where id = auth.uid();
    -- dia que já tinha diária (lançada à mão) fica como estava
    insert into public.diarista_dias
      (diarista_id, work_date, description, obra_id, sector_id, daily_rate,
       registered_by_name, created_by, origem, a_confirmar)
    values
      (v_diarista, new.data, 'MARCADO PELA ALIMENTAÇÃO — FALTA CONFIRMAR O DIA',
       new.obra_id, new.sector_id, coalesce(v_valor, 0),
       v_quem, auth.uid(), 'alimentacao', true)
    on conflict (diarista_id, work_date) do nothing;
  else
    -- trocou a obra/setor da comida: a diária ainda não confirmada vai junto
    update public.diarista_dias
    set obra_id = new.obra_id, sector_id = new.sector_id
    where diarista_id = v_diarista
      and work_date = new.data
      and origem = 'alimentacao'
      and a_confirmar
      and acerto_id is null;
  end if;

  return new;
end;
$$;

comment on function public.alimentacao_refeicao_sync() is
  'Marcou/desmarcou/trocou a obra da comida: refaz a despesa da obra e lança/move/tira a diária azul — menos em dia que o colaborador já acertou (migration 160).';

-- ----------------------------------------------------------------------------
-- 2. Ligou / desligou / trocou a ficha da pessoa da comida
-- ----------------------------------------------------------------------------
create or replace function public.alimentacao_pessoa_ficha_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_valor numeric(12, 2);
  v_quem  text;
  v_desde date := (now() at time zone 'America/Fortaleza')::date - 7;
begin
  if tg_op = 'UPDATE' and old.diarista_id is not distinct from new.diarista_id then
    return new;
  end if;

  -- a ficha antiga perde a diária azul (não confirmada, não paga) dos dias da comida
  if tg_op = 'UPDATE' and old.diarista_id is not null then
    delete from public.diarista_dias d
    where d.diarista_id = old.diarista_id
      and d.origem = 'alimentacao'
      and d.a_confirmar
      and d.acerto_id is null
      and not public.diarista_dia_ja_acertado(old.diarista_id, d.work_date)
      and d.work_date in (select r.data from public.alimentacao_refeicoes r where r.pessoa_id = new.id);
  end if;

  -- a ficha nova ganha a diária azul de cada comida já marcada numa obra
  if new.diarista_id is not null then
    select daily_rate into v_valor from public.diaristas where id = new.diarista_id;
    select full_name into v_quem from public.profiles where id = auth.uid();
    insert into public.diarista_dias
      (diarista_id, work_date, description, obra_id, sector_id, daily_rate,
       registered_by_name, created_by, origem, a_confirmar)
    select new.diarista_id, r.data, 'MARCADO PELA ALIMENTAÇÃO — FALTA CONFIRMAR O DIA',
           r.obra_id, r.sector_id, coalesce(v_valor, 0),
           v_quem, auth.uid(), 'alimentacao', true
    from public.alimentacao_refeicoes r
    where r.pessoa_id = new.id
      and r.obra_id is not null
      and r.data >= v_desde
      and not public.diarista_dia_ja_acertado(new.diarista_id, r.data)
    on conflict (diarista_id, work_date) do nothing;
  end if;

  return new;
end;
$$;
