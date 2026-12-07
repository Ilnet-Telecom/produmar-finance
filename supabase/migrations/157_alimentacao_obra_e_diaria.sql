-- ============================================================================
-- PRODUMAR — ALIMENTAÇÃO: a quentinha vai para a obra e marca a diária
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- ============================================================================
-- Por que:
--
--   Marcar que alguém comeu agora diz TAMBÉM onde ele trabalhou: a obra (só
--   as em andamento) e o setor dela. Com isso:
--
--   1. A COMIDA VIRA CUSTO DA OBRA. Cada obra ganha, por dia, uma despesa
--      "ALIMENTAÇÃO — N QUENTINHAS" com a soma das refeições daquele dia
--      (categoria ALIMENTAÇÃO, a mesma da despesa avulsa). É o banco que
--      mantém essa linha: marcou, desmarcou ou trocou de obra, ela é refeita.
--      Quem marca a comida tem o módulo Colaboradores, não o Estoque — por
--      isso é uma função do banco (security definer) que grava a despesa.
--
--   2. A DIÁRIA DO COLABORADOR JÁ ENTRA. Quem está na lista da comida pode
--      estar ligado à ficha de um colaborador (alimentacao_pessoas.diarista_id).
--      Marcou a comida dele numa obra → a diária daquele dia entra na ficha,
--      na mesma obra e setor, AZUL: veio da alimentação e ainda falta dizer,
--      no fim do expediente, se ele trabalhou o dia todo ou meia diária.
--      Confirmado (função confirmar_diaria_alimentacao), o dia fica verde
--      (dia todo) ou amarelo (meia, valendo metade), como qualquer diária.
--      Se a comida for desmarcada antes da confirmação, a diária azul sai
--      junto. Dia que já tinha diária lançada à mão não é mexido.
--
--   A ligação com a ficha é feita aqui para quem tem o MESMO nome nos dois
--   cadastros; o resto se liga na tela, no lápis de cada pessoa.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Quem come ↔ a ficha do colaborador
-- ----------------------------------------------------------------------------
alter table public.alimentacao_pessoas
  add column if not exists diarista_id uuid references public.diaristas(id) on delete set null;

-- um colaborador aparece uma vez só na lista da comida
create unique index if not exists uq_alimentacao_pessoas_diarista
  on public.alimentacao_pessoas (diarista_id)
  where diarista_id is not null;

comment on column public.alimentacao_pessoas.diarista_id is
  'A ficha do colaborador desta pessoa: marcar a comida dele numa obra lança a diária a confirmar (migration 157).';

-- liga quem tem o mesmo nome nos dois cadastros (só quando o nome é único
-- dos dois lados — na dúvida, fica para ligar na tela)
with nomes as (
  select p.id as pessoa_id, d.id as diarista_id
  from public.alimentacao_pessoas p
  join public.diaristas d on upper(trim(d.name)) = upper(trim(p.nome))
  where p.diarista_id is null
),
unicos as (
  select n.*
  from nomes n
  where (select count(*) from nomes x where x.pessoa_id = n.pessoa_id) = 1
    and (select count(*) from nomes x where x.diarista_id = n.diarista_id) = 1
    and not exists (
      select 1 from public.alimentacao_pessoas o where o.diarista_id = n.diarista_id
    )
)
update public.alimentacao_pessoas p
set diarista_id = u.diarista_id
from unicos u
where p.id = u.pessoa_id;

-- ----------------------------------------------------------------------------
-- 2. Onde a pessoa trabalhou no dia em que comeu
-- ----------------------------------------------------------------------------
alter table public.alimentacao_refeicoes
  add column if not exists obra_id uuid references public.supply_obras(id) on delete set null,
  add column if not exists sector_id uuid references public.supply_obra_sectors(id) on delete set null;

create index if not exists idx_alimentacao_refeicoes_obra_data
  on public.alimentacao_refeicoes (obra_id, data)
  where obra_id is not null;

comment on column public.alimentacao_refeicoes.obra_id is
  'A obra que paga esta refeição — entra na despesa ALIMENTAÇÃO da obra naquele dia (migration 157).';

-- ----------------------------------------------------------------------------
-- 3. A diária que veio da alimentação
-- ----------------------------------------------------------------------------
alter table public.diarista_dias
  add column if not exists origem text,
  add column if not exists a_confirmar boolean not null default false;

comment on column public.diarista_dias.origem is
  'De onde veio a diária: nulo = lançada no calendário; ''alimentacao'' = marcada junto com a comida (migration 157).';
comment on column public.diarista_dias.a_confirmar is
  'Diária da alimentação que ainda espera o "dia todo" ou "meia diária" do fim do expediente: fica AZUL no calendário (migration 157).';

-- ----------------------------------------------------------------------------
-- 4. A despesa ALIMENTAÇÃO de cada obra em cada dia
-- ----------------------------------------------------------------------------
alter table public.supply_obra_despesas
  add column if not exists alimentacao_dia date;

create unique index if not exists uq_supply_obra_despesas_alimentacao
  on public.supply_obra_despesas (obra_id, alimentacao_dia)
  where alimentacao_dia is not null;

comment on column public.supply_obra_despesas.alimentacao_dia is
  'Preenchido = despesa mantida pela Alimentação (as quentinhas da obra neste dia). Não se edita na mão: é refeita a cada marcação (migration 157).';

create or replace function public.alimentacao_recalcular_despesa(p_obra uuid, p_data date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_qtd    int;
  v_total  numeric(12, 2);
  v_setores text;
begin
  if p_obra is null or p_data is null then
    return;
  end if;

  select count(*), coalesce(sum(valor), 0)
    into v_qtd, v_total
  from public.alimentacao_refeicoes
  where obra_id = p_obra and data = p_data;

  if v_qtd = 0 then
    delete from public.supply_obra_despesas
    where obra_id = p_obra and alimentacao_dia = p_data;
    return;
  end if;

  -- quantas foram para cada setor: "CURRAL: 3 · SEM SETOR: 2"
  select string_agg(x.nome || ': ' || x.qtd, ' · ' order by x.nome)
    into v_setores
  from (
    select coalesce(s.name, 'SEM SETOR') as nome, count(*) as qtd
    from public.alimentacao_refeicoes r
    left join public.supply_obra_sectors s on s.id = r.sector_id
    where r.obra_id = p_obra and r.data = p_data
    group by 1
  ) x;

  insert into public.supply_obra_despesas
    (obra_id, expense_date, category, description, amount, notes, alimentacao_dia, created_by)
  values (
    p_obra,
    p_data,
    'ALIMENTAÇÃO',
    'ALIMENTAÇÃO — ' || v_qtd || case when v_qtd = 1 then ' QUENTINHA' else ' QUENTINHAS' end,
    v_total,
    'Vem da Alimentação (Colaboradores) e se refaz sozinha a cada marcação. ' || v_setores,
    p_data,
    auth.uid()
  )
  on conflict (obra_id, alimentacao_dia) where alimentacao_dia is not null
  do update set
    amount       = excluded.amount,
    description  = excluded.description,
    notes        = excluded.notes,
    expense_date = excluded.expense_date;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Marcou / desmarcou / trocou a obra da comida → despesa e diária juntas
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

  if tg_op = 'INSERT' then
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

drop trigger if exists trg_alimentacao_refeicao_sync on public.alimentacao_refeicoes;
create trigger trg_alimentacao_refeicao_sync
  after insert or update or delete on public.alimentacao_refeicoes
  for each row execute function public.alimentacao_refeicao_sync();

-- ----------------------------------------------------------------------------
-- 6. Fim do expediente: dia todo ou meia diária
-- ----------------------------------------------------------------------------
create or replace function public.confirmar_diaria_alimentacao(p_dia uuid, p_meia boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.diarista_dias%rowtype;
  v_cheia numeric(12, 2);
begin
  if not (
    public.current_user_role()::text = 'admin'
    or public.user_can_write_module('diaristas')
    or public.user_can_write_module('estoque')
  ) then
    raise exception 'Seu usuário não pode confirmar diárias' using errcode = '42501';
  end if;

  select * into d from public.diarista_dias where id = p_dia for update;
  if not found then
    raise exception 'Esta diária não existe mais';
  end if;
  if not d.a_confirmar then
    return; -- já confirmada: tocar de novo não muda nada
  end if;
  if d.acerto_id is not null and coalesce(d.half_day, false) <> p_meia then
    raise exception 'Esta diária já entrou num acerto: só o chefe corrige o valor';
  end if;

  -- o valor do dia cheio (se alguém já tinha marcado meia, volta ao dobro)
  v_cheia := case when coalesce(d.half_day, false) then d.daily_rate * 2 else d.daily_rate end;

  update public.diarista_dias
  set a_confirmar = false,
      half_day    = p_meia,
      daily_rate  = case when p_meia then round(v_cheia / 2, 2) else v_cheia end
  where id = p_dia;
end;
$$;

grant execute on function public.confirmar_diaria_alimentacao(uuid, boolean) to authenticated;

-- ============================================================================
-- DEPOIS DE RODAR
-- ============================================================================
--   Em Colaboradores → Alimentação, tocar no nome pergunta a obra e o setor.
--   A obra ganha a despesa ALIMENTAÇÃO do dia; o colaborador ligado ganha a
--   diária azul, que se confirma no fim do expediente (dia todo / meia).
-- ============================================================================
