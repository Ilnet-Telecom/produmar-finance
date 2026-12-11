-- ============================================================================
-- PRODUMAR — SERVIÇO DA FAZENDA: o operador abre a OS da máquina pelo celular
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- Rodar DEPOIS das migrations 073, 075, 094 e 133.
-- ============================================================================
-- Por que:
--
--   Tem serviço que o operador faz sem OS aberta pelo escritório: é trabalho da
--   própria fazenda (limpar açude, gradear piquete). Agora ele mesmo escolhe a
--   máquina no painel, diz o que vai fazer e anota o horímetro inicial — a OS
--   nasce com a data do dia, já em andamento, e segue o caminho de sempre
--   (pausar, continuar, finalizar com o horímetro final).
--
--   A OS aberta assim chega no escritório PEDINDO CONFIRMAÇÃO: o dono confere,
--   corrige o que precisar e diz em qual OBRA aquelas horas entram. Só depois
--   de confirmada ela entra no custo da obra — pelas horas trabalhadas vezes o
--   valor da hora do cadastro da máquina, igual à máquina da diária (133).
--
-- O que muda:
--
--   machine_servicos ganha a obra (supply_obras) e o "pede confirmação" com
--   quem e quando confirmou. O operador ganha permissão de CRIAR a OS — só a
--   dele, já mandada para ele mesmo e marcada para confirmar. As duas views da
--   obra passam a somar também essas horas.
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

begin;

-- ── 1) As colunas novas ────────────────────────────────────────────────────
alter table public.machine_servicos
  add column if not exists obra_id uuid references public.supply_obras(id) on delete set null,
  add column if not exists pede_confirmacao boolean not null default false,
  add column if not exists confirmada_em timestamptz,
  add column if not exists confirmada_por uuid references auth.users(id) on delete set null;

create index if not exists idx_machine_servicos_obra
  on public.machine_servicos(obra_id);
create index if not exists idx_machine_servicos_a_confirmar
  on public.machine_servicos(service_date)
  where pede_confirmacao and confirmada_em is null;

comment on column public.machine_servicos.obra_id is
  'Obra em que as horas desta OS entram (migration 161). Vazio = não vai para obra nenhuma.';
comment on column public.machine_servicos.pede_confirmacao is
  'OS aberta pelo próprio operador (serviço da fazenda): o escritório confere e confirma.';

-- ── 2) O operador cria a OS dele ───────────────────────────────────────────
-- Só a que nasce dele, para ele, pedindo confirmação: não dá para abrir OS no
-- nome de outro nem fugir da conferência do escritório.
drop policy if exists "machine_servicos_operador_insert" on public.machine_servicos;

create policy "machine_servicos_operador_insert" on public.machine_servicos
  for insert
  with check (
    assigned_to = auth.uid()
    and created_by = auth.uid()
    and pede_confirmacao
    and confirmada_em is null
  );

-- ============================================================================
-- VIEW: v_supply_obra_usage — a máquina conta também as OS confirmadas
-- ============================================================================
-- Igual à 133, coluna por coluna; só o bloco "mq" soma as duas origens.
create or replace view public.v_supply_obra_usage
with (security_invoker = on) as
select
  o.*,
  l.name as local_name,

  r.name         as responsavel_name,
  r.profession   as responsavel_profession,
  r.payment_mode as responsavel_payment_mode,
  r.daily_rate   as responsavel_daily_rate,
  r.meter_rate   as responsavel_meter_rate,
  r.job_rate     as responsavel_job_rate,
  coalesce(rd.days_count, 0) as responsavel_days_count,
  coalesce(rd.days_value, 0) as responsavel_days_value,
  coalesce(ct.contract_value, 0) as contract_value,

  coalesce(u.items_count, 0)     as items_count,
  coalesce(u.movements_count, 0) as movements_count,
  coalesce(u.total_value, 0)     as total_value,
  u.last_usage_at,

  coalesce(d.days_count, 0)      as days_count,
  coalesce(d.workers_count, 0)   as workers_count,
  coalesce(d.labor_value, 0)     as labor_value,
  d.last_work_date,

  coalesce(e.expenses_count, 0)  as expenses_count,
  coalesce(e.expense_value, 0)   as expense_value,
  e.last_expense_date,

  coalesce(v.services_count, 0)  as services_count,
  coalesce(v.service_value, 0)   as service_value,
  v.last_service_date,

  coalesce(u.total_value, 0) + coalesce(d.labor_value, 0)
    + coalesce(e.expense_value, 0) + coalesce(v.service_value, 0)
    + coalesce(mq.machine_value, 0) as total_cost,

  coalesce(mq.machine_uses_count, 0) as machine_uses_count,
  coalesce(mq.machine_hours, 0)      as machine_hours,
  coalesce(mq.machine_value, 0)      as machine_value
from public.supply_obras o
left join public.supply_locais l on l.id = o.local_id
left join public.diaristas r on r.id = o.responsavel_id
left join lateral (
  select
    count(*)                       as days_count,
    coalesce(sum(z.daily_rate), 0) as days_value
  from public.diarista_dias z
  where z.obra_id = o.id and z.diarista_id = o.responsavel_id
) rd on true
left join lateral (
  select coalesce(sum(k.total_value), 0) as contract_value
  from public.supply_obra_servicos k
  where k.obra_id = o.id and k.is_obra_contract
) ct on true
left join lateral (
  select
    count(distinct m.item_id)                                                  as items_count,
    count(*)                                                                   as movements_count,
    -- o preço do lançamento manda; sem ele, o custo médio do item
    coalesce(sum(m.quantity * coalesce(m.unit_cost, s.avg_unit_cost, 0)), 0)   as total_value,
    max(m.created_at)                                                          as last_usage_at
  from public.supply_movements m
  join public.v_supply_stock s on s.id = m.item_id
  where m.obra_id = o.id and m.type = 'saida'
) u on true
left join lateral (
  select
    count(*)                       as days_count,
    count(distinct x.diarista_id)  as workers_count,
    coalesce(sum(x.daily_rate), 0) as labor_value,
    max(x.work_date)               as last_work_date
  from public.diarista_dias x
  where x.obra_id = o.id
) d on true
left join lateral (
  select
    count(*)                    as expenses_count,
    coalesce(sum(g.amount), 0)  as expense_value,
    max(g.expense_date)         as last_expense_date
  from public.supply_obra_despesas g
  where g.obra_id = o.id
) e on true
left join lateral (
  select
    count(*)                        as services_count,
    coalesce(sum(y.total_value), 0) as service_value,
    max(y.service_date)             as last_service_date
  from public.supply_obra_servicos y
  where y.obra_id = o.id
) v on true
left join lateral (
  -- A máquina da obra vem de dois lugares:
  --   · os serviços de máquina FECHADOS das diárias (133) — o valor gravado
  --     manda; sem ele, o valor da hora do cadastro da máquina;
  --   · as OS da ficha por HORA, concluídas, desta obra — a que o operador
  --     abriu sozinho só depois de o escritório confirmar (161).
  -- Dois serviços da mesma diária (ou duas OS da mesma máquina no mesmo dia)
  -- contam um uso só.
  select
    count(distinct x.uso)        as machine_uses_count,
    coalesce(sum(x.horas), 0)    as machine_hours,
    coalesce(sum(x.valor), 0)    as machine_value
  from (
    select
      s.dia_id::text as uso,
      s.machine_hours as horas,
      round(s.machine_hours * coalesce(s.machine_hourly_rate, mm.hourly_rate, 0), 2) as valor
    from public.diarista_dia_maquinas s
    left join public.machines mm on mm.id = s.machine_id
    where s.obra_id = o.id and s.machine_hours is not null

    union all

    select
      'os-' || f.machine_id::text || '-' || f.service_date::text,
      f.quantity,
      round(f.quantity * coalesce(mf.hourly_rate, 0), 2)
    from public.machine_servicos f
    left join public.machines mf on mf.id = f.machine_id
    where f.obra_id = o.id
      and f.kind = 'hora'
      and f.status = 'concluida'
      and (not f.pede_confirmacao or f.confirmada_em is not null)
  ) x
) mq on true;

-- ============================================================================
-- VIEW: v_supply_obra_extrato — a OS confirmada vira uma linha da obra
-- ============================================================================
-- Igual à 133, com um bloco a mais no fim.
create or replace view public.v_supply_obra_extrato
with (security_invoker = on) as
select
  m.id,
  m.obra_id,
  'material'::text                                                   as kind,
  m.movement_date                                                    as entry_date,
  i.name                                                             as description,
  i.unit                                                             as unit,
  m.quantity                                                         as quantity,
  -- o preço do lançamento manda; sem ele, o custo médio do item
  round(m.quantity * coalesce(m.unit_cost, s.avg_unit_cost, 0), 2)   as value,
  m.person                                                           as person,
  m.destination                                                      as detail,
  null::text                                                         as category,
  m.notes                                                            as notes,
  m.photo_path                                                       as photo_path,
  m.created_at
from public.supply_movements m
join public.supply_items i on i.id = m.item_id
left join public.v_supply_stock s on s.id = m.item_id
where m.type = 'saida' and m.obra_id is not null

union all

select
  d.id,
  d.obra_id,
  'diaria'::text,
  d.work_date,
  case when d.half_day then 'Meia diária' else 'Diária' end,
  'dia'::text,
  case when d.half_day then 0.5 else 1 end,
  d.daily_rate,
  di.name,
  d.description,
  null::text,
  null::text,
  null::text,
  d.created_at
from public.diarista_dias d
join public.diaristas di on di.id = d.diarista_id
where d.obra_id is not null

union all

select
  g.id,
  g.obra_id,
  'despesa'::text,
  g.expense_date,
  g.description,
  null::text,
  1::numeric,
  g.amount,
  g.person,
  null::text,
  g.category,
  g.notes,
  g.photo_path,
  g.created_at
from public.supply_obra_despesas g

union all

select
  y.id,
  y.obra_id,
  'servico'::text,
  y.service_date,
  case
    when y.is_obra_contract then 'Fechamento da obra · ' || y.service_type
    when y.contract_mode = 'metro' then y.service_type || ' (por metro)'
    else y.service_type || ' (empreita)'
  end,
  case when y.contract_mode = 'metro' then y.unit else null end,
  case when y.contract_mode = 'metro' then y.quantity else 1::numeric end,
  y.total_value,
  c.name,
  coalesce(sec.name, y.description),
  y.service_type,
  y.notes,
  null::text,
  y.created_at
from public.supply_obra_servicos y
left join public.diaristas c on c.id = y.diarista_id
left join public.supply_obra_sectors sec on sec.id = y.sector_id

union all

-- cada serviço de máquina FECHADO é uma linha, na obra do serviço (a linha se
-- acerta abrindo o dia em Colaboradores)
select
  s.id,
  s.obra_id,
  'maquina'::text,
  d.work_date,
  coalesce(mm.name, 'Máquina'),
  'h'::text,
  s.machine_hours,
  round(s.machine_hours * coalesce(s.machine_hourly_rate, mm.hourly_rate, 0), 2),
  di.name,
  coalesce(nullif(s.description, '') || ' · ', '')
    || 'Horímetro ' || replace(trim_scale(s.hourmeter_start)::text, '.', ',')
    || ' → ' || replace(trim_scale(s.hourmeter_end)::text, '.', ','),
  null::text,
  null::text,
  null::text,
  s.created_at
from public.diarista_dia_maquinas s
join public.diarista_dias d on d.id = s.dia_id
join public.diaristas di on di.id = d.diarista_id
left join public.machines mm on mm.id = s.machine_id
where s.obra_id is not null and s.machine_hours is not null

union all

-- a OS da ficha por hora que caiu nesta obra (a do operador, já confirmada);
-- a linha se acerta abrindo a OS em Máquinas e Veículos
select
  f.id,
  f.obra_id,
  'maquina'::text,
  f.service_date,
  coalesce(mf.name, 'Máquina'),
  'h'::text,
  f.quantity,
  round(f.quantity * coalesce(mf.hourly_rate, 0), 2),
  f.operator,
  coalesce(nullif(f.description, '') || ' · ', '')
    || case
         when f.hourmeter_start is not null and f.hourmeter_end is not null then
           'Horímetro ' || replace(trim_scale(f.hourmeter_start)::text, '.', ',')
           || ' → ' || replace(trim_scale(f.hourmeter_end)::text, '.', ',')
         else 'OS da máquina'
       end,
  null::text,
  f.notes,
  null::text,
  f.created_at
from public.machine_servicos f
left join public.machines mf on mf.id = f.machine_id
where f.obra_id is not null
  and f.kind = 'hora'
  and f.status = 'concluida'
  and (not f.pede_confirmacao or f.confirmada_em is not null);

commit;
