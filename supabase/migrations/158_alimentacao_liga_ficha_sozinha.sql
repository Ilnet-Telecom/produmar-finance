-- ============================================================================
-- PRODUMAR — ALIMENTAÇÃO: a pessoa da comida se liga sozinha à ficha
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- Depende da 157.
-- ============================================================================
-- Por que:
--
--   A faixa azul "Diária a confirmar" só aparece para quem, na lista da comida,
--   está LIGADO à ficha do colaborador. A 157 fez essa ligação pelo nome UMA
--   VEZ, no dia em que rodou. Ficha criada depois (o RONALDO ganhou a ficha em
--   07/12, depois da 157) ficava solta: marcava a comida e nada de diária.
--
--   Agora:
--   1. Ficha nova (ou renomeada) com o mesmo nome de alguém da lista da comida
--      se liga sozinha — e vice-versa, pessoa nova na lista com o nome de uma
--      ficha. Mesma regra da 157: só quando o nome é único dos dois lados.
--   2. Ligou (sozinho ou no lápis) alguém que JÁ tinha a comida marcada numa
--      obra nos últimos 7 dias → a diária azul desses dias entra na hora.
--      Desligou ou trocou a ficha → a diária azul ainda não confirmada sai da
--      ficha antiga.
--   3. Roda a ligação pelo nome de novo para quem ficou solto.
--
-- Dia que já tinha diária lançada à mão não é mexido. Rodar de novo não quebra.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. A ficha que tem o mesmo nome (única dos dois lados e ainda sem ligação)
-- ----------------------------------------------------------------------------
create or replace function public.alimentacao_ficha_pelo_nome(p_nome text, p_pessoa uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select d.id
  from public.diaristas d
  where upper(trim(d.name)) = upper(trim(p_nome))
    and coalesce(d.active, true)
    -- uma ficha só com esse nome
    and (select count(*) from public.diaristas x
         where upper(trim(x.name)) = upper(trim(p_nome)) and coalesce(x.active, true)) = 1
    -- ninguém mais na lista com esse nome
    and not exists (select 1 from public.alimentacao_pessoas y
                    where upper(trim(y.nome)) = upper(trim(p_nome))
                      and y.id is distinct from p_pessoa)
    -- e a ficha ainda não está ligada a ninguém
    and not exists (select 1 from public.alimentacao_pessoas o where o.diarista_id = d.id)
  limit 1;
$$;

-- ----------------------------------------------------------------------------
-- 2. Pessoa nova (ou renomeada) na lista da comida → procura a ficha
-- ----------------------------------------------------------------------------
create or replace function public.alimentacao_pessoa_liga_ficha()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.diarista_id is not null then
    return new;
  end if;
  -- no lápis, quem DESLIGOU a ficha de propósito não é religado
  if tg_op = 'UPDATE' and (old.diarista_id is not null or old.nome is not distinct from new.nome) then
    return new;
  end if;
  new.diarista_id := public.alimentacao_ficha_pelo_nome(new.nome, new.id);
  return new;
end;
$$;

drop trigger if exists trg_alimentacao_pessoa_liga_ficha on public.alimentacao_pessoas;
create trigger trg_alimentacao_pessoa_liga_ficha
  before insert or update of nome on public.alimentacao_pessoas
  for each row execute function public.alimentacao_pessoa_liga_ficha();

-- ----------------------------------------------------------------------------
-- 3. Ficha nova (ou renomeada) em Colaboradores → procura a pessoa da comida
-- ----------------------------------------------------------------------------
create or replace function public.diarista_liga_alimentacao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pessoa uuid;
begin
  if tg_op = 'UPDATE' and old.name is not distinct from new.name then
    return new;
  end if;
  if not coalesce(new.active, true)
     or exists (select 1 from public.alimentacao_pessoas o where o.diarista_id = new.id) then
    return new;
  end if;
  -- uma ficha só com esse nome e uma pessoa só, ainda solta
  if (select count(*) from public.diaristas x
      where upper(trim(x.name)) = upper(trim(new.name)) and coalesce(x.active, true)) <> 1 then
    return new;
  end if;
  select p.id into v_pessoa
  from public.alimentacao_pessoas p
  where upper(trim(p.nome)) = upper(trim(new.name))
    and (select count(*) from public.alimentacao_pessoas y
         where upper(trim(y.nome)) = upper(trim(new.name))) = 1
    and p.diarista_id is null;
  if v_pessoa is not null then
    update public.alimentacao_pessoas set diarista_id = new.id where id = v_pessoa;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_diarista_liga_alimentacao on public.diaristas;
create trigger trg_diarista_liga_alimentacao
  after insert or update of name on public.diaristas
  for each row execute function public.diarista_liga_alimentacao();

-- ----------------------------------------------------------------------------
-- 4. Ligou / desligou / trocou a ficha → a diária azul acompanha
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
    on conflict (diarista_id, work_date) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_alimentacao_pessoa_ficha_sync on public.alimentacao_pessoas;
create trigger trg_alimentacao_pessoa_ficha_sync
  after insert or update of diarista_id on public.alimentacao_pessoas
  for each row execute function public.alimentacao_pessoa_ficha_sync();

-- ----------------------------------------------------------------------------
-- 5. Quem ficou solto depois da 157 se liga agora (mesma regra da 157)
-- ----------------------------------------------------------------------------
with nomes as (
  select p.id as pessoa_id, d.id as diarista_id
  from public.alimentacao_pessoas p
  join public.diaristas d
    on upper(trim(d.name)) = upper(trim(p.nome)) and coalesce(d.active, true)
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

-- ============================================================================
-- DEPOIS DE RODAR
-- ============================================================================
--   Quem tem ficha com o mesmo nome da lista da comida já aparece ligado, e a
--   comida de hoje numa obra já mostra a faixa azul "Diária a confirmar".
--   Nome diferente nos dois cadastros: ligar no lápis da pessoa (a diária
--   azul dos últimos 7 dias entra na hora).
-- ============================================================================
