import { redirect } from "next/navigation";

/** A gincana é uma só e abre direto em /gincana — link antigo cai lá. */
export default function GincanaDetalhePage() {
  redirect("/gincana");
}
