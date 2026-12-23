-- ============================================================================
-- 168 — GINCANA: os nomes ficam em CAIXA ALTA
-- ============================================================================
-- Daqui em diante o sistema grava em caixa alta o nome das provas, dos
-- participantes, dos itens do leilão e do item de cada cobrança. Aqui passa
-- para caixa alta o que já estava gravado. Só dados — nada de estrutura.
-- ============================================================================

update public.gincanas              set nome = upper(nome) where nome <> upper(nome);
update public.gincana_provas        set nome = upper(nome) where nome <> upper(nome);
update public.gincana_participantes set nome = upper(nome) where nome <> upper(nome);
update public.gincana_itens         set nome = upper(nome) where nome <> upper(nome);
update public.gincana_cobrancas     set item = upper(item) where item <> upper(item);
