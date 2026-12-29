// Layout mínimo para páginas de impressão — sem nav, sem shell
// Depende da sessão de quem abre: nunca é gerada no build.
export const dynamic = "force-dynamic";

export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
