/** @type {import('next').NextConfig} */
const nextConfig = {
  // Empacota só o que o site realmente usa para rodar. O container final deixa
  // de carregar o node_modules inteiro (incluindo as ferramentas de
  // desenvolvimento): imagem menor, menos memória e partida mais rápida.
  output: "standalone",

  // A checagem de tipos roda aqui antes de cada commit (npx tsc --noEmit,
  // regra do CLAUDE.md). Repetir no build do EasyPanel custava ~1min20 em
  // toda implantação (pedido do dono, 09/12/2026). O lint não tem config no
  // repositório e só ocupava tempo.
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },

  // Menos JavaScript no celular: em vez de puxar o pacote inteiro, o Next
  // importa só o que cada tela realmente usa dessas bibliotecas.
  experimental: {
    optimizePackageImports: ["recharts", "date-fns", "lucide-react"],
    serverActions: {
      bodySizeLimit: '10mb'
    }
  }
};

module.exports = nextConfig;
