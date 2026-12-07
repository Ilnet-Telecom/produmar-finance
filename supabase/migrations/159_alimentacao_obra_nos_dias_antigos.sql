-- ============================================================================
-- PRODUMAR — ALIMENTAÇÃO: pôr a obra na comida dos dias antigos
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- Depende da 157.
-- ============================================================================
-- Por que:
--
--   A comida marcada ANTES da 157 ficou sem obra: não virou despesa da obra e
--   não lançou a diária azul do colaborador. A tela agora deixa escolher a
--   obra desses dias sem desmarcar ninguém (a marcação ganha a obra e o setor).
--
--   O gatilho da 157 já refaz a despesa da obra quando a marcação muda. Mas a
--   diária azul ele só lançava na marcação NOVA — na troca de obra só movia a
--   que já existia. Aqui a troca passa a lançar a diária quando a marcação
--   estava SEM obra: é como se ela tivesse sido marcada agora, naquele dia.
--
--   O resto fica igual à 157: dia que já tinha diária lançada à mão não é
--   mexido; trocar de uma obra para outra só move a diária ainda azul.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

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
    if v_diarista is not null then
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
  'Marcou/desmarcou/trocou a obra da comida: refaz a despesa da obra e lança/move/tira a diária azul. A comida antiga sem obra que ganha obra lança a diária como marcação nova (migration 159).';
