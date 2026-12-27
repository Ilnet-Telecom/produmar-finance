-- ============================================================================
-- 182 — GINCANA: prova de presença por chamada
-- ============================================================================
-- Toda vez que o organizador chama as equipes, a que chegou e se reuniu no
-- local ganha 1 ponto, que já entra no placar.
--
--   * gincana_chamadas           — cada ponto dado: a equipe e a hora
--   * gincana_marcar_chamada()   — grava a chamada e soma o ponto
--   * gincana_desfazer_chamada() — apaga a chamada e tira o ponto
--
-- As funções mexem na chamada e nos pontos juntos: ou os dois, ou nada. Rodam
-- com o login de quem marca (o RLS do módulo vale). Rodar de novo não quebra.
-- ============================================================================

create table if not exists public.gincana_chamadas (
  id uuid primary key default gen_random_uuid(),
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  equipe_id uuid not null references public.gincana_participantes(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists gincana_chamadas_prova_idx
  on public.gincana_chamadas (prova_id, created_at);

comment on table public.gincana_chamadas is
  'Os pontos da prova de presença: a equipe que se reuniu primeiro em cada chamada (migration 182).';

alter table public.gincana_chamadas enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_chamadas' and policyname = 'gincana_chamadas_modulo') then
    create policy "gincana_chamadas_modulo" on public.gincana_chamadas
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;

create or replace function public.gincana_marcar_chamada(p_prova uuid, p_equipe uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_gincana uuid;
begin
  select p.gincana_id into v_gincana
    from public.gincana_provas p
    join public.gincana_participantes e on e.gincana_id = p.gincana_id and e.prova_id is null
   where p.id = p_prova and p.tipo = 'pontos' and e.id = p_equipe;
  if v_gincana is null then
    raise exception 'Equipe ou prova não encontrada.';
  end if;
  insert into public.gincana_chamadas (prova_id, equipe_id) values (p_prova, p_equipe);
  insert into public.gincana_pontos (gincana_id, prova_id, participante_id, pontos)
  values (v_gincana, p_prova, p_equipe, 1)
  on conflict (prova_id, participante_id)
  do update set pontos = gincana_pontos.pontos + 1, updated_at = now();
end;
$$;

create or replace function public.gincana_desfazer_chamada(p_chamada uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_c public.gincana_chamadas%rowtype;
begin
  delete from public.gincana_chamadas where id = p_chamada returning * into v_c;
  -- já desfeita em outra tela: nada a tirar
  if v_c.id is null then
    return;
  end if;
  update public.gincana_pontos
     set pontos = greatest(pontos - 1, 0), updated_at = now()
   where prova_id = v_c.prova_id and participante_id = v_c.equipe_id;
end;
$$;

revoke all on function public.gincana_marcar_chamada(uuid, uuid) from public, anon;
revoke all on function public.gincana_desfazer_chamada(uuid) from public, anon;
grant execute on function public.gincana_marcar_chamada(uuid, uuid) to authenticated;
grant execute on function public.gincana_desfazer_chamada(uuid) to authenticated;
