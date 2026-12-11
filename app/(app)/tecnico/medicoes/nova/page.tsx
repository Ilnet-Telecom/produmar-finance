import { EditorDeMedicao } from "@/components/medicoes/editor-de-medicao";

/** Medição nova do encarregado de obra: o nome do lote e os cantos pelo GPS. */
export default function TecnicoNovaMedicaoPage() {
  return <EditorDeMedicao medicao={null} rota="/tecnico/medicoes" />;
}
