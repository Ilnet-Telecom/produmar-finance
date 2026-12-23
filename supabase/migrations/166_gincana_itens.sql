-- ============================================================================
-- 166 — GINCANA: os itens (lotes) do leilão, cada um com o seu lance inicial
-- ============================================================================
-- Antes do leilão o leiloeiro cadastra o que vai ser arrematado: o nome do
-- item e o lance inicial. Na hora do arremate ele toca no item, escolhe quem
-- arrematou e o valor (nunca abaixo do lance inicial). A cobrança guarda o
-- item (item_id) e o nome dele (item), como antes.
--
-- Um item tem no máximo uma cobrança valendo (pendente ou paga): cancelar a
-- cobrança devolve o item para "disponível".
-- ============================================================================

create table if not exists public.gincana_itens (
  id uuid primary key default gen_random_uuid(),
  gincana_id uuid not null references public.gincanas(id) on delete cascade,
  prova_id uuid not null references public.gincana_provas(id) on delete cascade,
  nome text not null check (length(btrim(nome)) > 0),
  lance_inicial numeric(12,2) not null default 0 check (lance_inicial >= 0),
  ordem int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists gincana_itens_prova_idx on public.gincana_itens (prova_id, ordem);

alter table public.gincana_cobrancas
  add column if not exists item_id uuid references public.gincana_itens(id) on delete set null;

-- o mesmo item não é arrematado duas vezes (a cobrança cancelada não conta)
create unique index if not exists gincana_cobrancas_item_valendo
  on public.gincana_cobrancas (item_id)
  where item_id is not null and situacao <> 'cancelada';

comment on table public.gincana_itens is
  'Itens (lotes) do leilão da gincana, com o lance inicial. Vendido = tem cobrança pendente ou paga.';

-- ============================================================================
-- ROW LEVEL SECURITY — só quem tem o módulo Gincana lê e grava pelo login.
-- ============================================================================
alter table public.gincana_itens enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'gincana_itens' and policyname = 'gincana_itens_modulo') then
    create policy "gincana_itens_modulo" on public.gincana_itens
      for all
      using (public.user_can_write_module('gincana'))
      with check (public.user_can_write_module('gincana'));
  end if;
end $$;
