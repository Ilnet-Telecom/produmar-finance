-- ============================================================================
-- PRODUMAR — MEDIÇÕES DO ENCARREGADO DE OBRA
-- ============================================================================
-- Execute no SQL Editor do Supabase (Dashboard → SQL Editor → New Query → Run)
-- Rodar DEPOIS das migrations 131 e 148.
-- ============================================================================
-- Por que:
--
--   O encarregado de obra (papel 'tecnico' — o Magayver) ganhou a aba
--   Medições na tela dele: mede o lote e a cerca pelo GPS no terreno. Mas a
--   escrita da tabela medicoes era só de quem tem o módulo Medições, e o
--   perfil dele é fechado nas telas dele (não tem módulo).
--
--   Esta policy deixa ele CRIAR, corrigir e apagar só o que ELE mediu. O que
--   ele mede aparece no escritório numa aba com o nome dele, separado do que
--   o dono mediu (a separação é pelo created_by, na tela).
--
-- Nada é apagado. Rodar de novo não quebra.
-- ============================================================================

begin;

drop policy if exists "medicoes_encarregado_de_obra" on public.medicoes;

create policy "medicoes_encarregado_de_obra" on public.medicoes
  for all
  using (
    created_by = auth.uid()
    and public.current_user_role()::text = 'tecnico'
  )
  with check (
    created_by = auth.uid()
    and public.current_user_role()::text = 'tecnico'
  );

commit;
