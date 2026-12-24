"use server";

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { createClient } from "@/lib/supabase/server";

// ─────────────────────────────────────────────────────────────────────────────
// A CARTELA DO BINGO PELA FOTO
// ─────────────────────────────────────────────────────────────────────────────
// O celular fotografa a cartela e a IA (Claude) lê os números dela e o número
// impresso da cartela, se tiver. NÃO grava nada: a tela mostra o que foi lido
// para quem está com a cartela na mão conferir e corrigir antes de salvar.
// ─────────────────────────────────────────────────────────────────────────────

const MODELO = "claude-opus-5-5";

/** A API aceita imagem de até 5 MB; a foto chega encolhida bem antes disso. */
const MAX_FOTO = 5 * 1024 * 1024;

const TIPOS_ACEITOS = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type TipoAceito = (typeof TIPOS_ACEITOS)[number];

const SISTEMA = `Você lê cartelas de bingo a partir de uma foto tirada com o celular, numa gincana no Brasil. Quem usa é o organizador do bingo, que quer cadastrar a cartela no sistema sem digitar os números.

O que devolver:
- numeros: TODOS os números impressos na grade da cartela, um por casa, na ordem de leitura (linha por linha, da esquerda para a direita). Não invente números: só os que dá para ler na foto.
- Ignore as letras do cabeçalho (B I N G O), a casa livre do meio ("LIVRE", "FREE", estrela, logotipo) e qualquer texto fora da grade (preço, data, nome do evento, propaganda).
- identificacao: o número de série ou o número da cartela, se estiver impresso fora da grade (ex.: "Nº 0153", "Cartela 27", "Série A 12" → "0153", "27", "A 12"). Se não tiver, deixe vazio.
- duvidas: os números que ficaram difíceis de ler (borrados, dobrados, cortados), para o organizador conferir. Vazio se leu tudo com segurança.

Se a foto não serve (não é uma cartela de bingo, está escura, tremida ou cortada a ponto de não dar para ler a grade, ou tem várias cartelas na foto e não dá para saber qual é), marque foto_serve como false, deixe numeros vazio e explique em motivo, em português do Brasil e numa frase curta, o que fazer na próxima foto (ex.: "Tem duas cartelas na foto: fotografe uma de cada vez.").`;

const Leitura = z.object({
  foto_serve: z.boolean(),
  motivo: z.string(),
  identificacao: z.string(),
  numeros: z.array(z.number().int()),
  duvidas: z.array(z.number().int()),
});

export interface CartelaLida {
  identificacao: string;
  numeros: number[];
  /** Os números que a IA leu com dificuldade: conferir. */
  duvidas: number[];
  /** Os números lidos fora de 1..total, deixados de fora. */
  descartados: number[];
}

/**
 * Manda a foto da cartela para a IA e devolve os números lidos. Não grava:
 * quem confere e salva é a tela.
 */
export async function lerCartelaPelaFoto(
  formData: FormData
): Promise<{ cartela: CartelaLida } | { recusada: string } | { error: string }> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  if (!process.env.ANTHROPIC_API_KEY) {
    return { error: "Falta configurar a chave da IA (ANTHROPIC_API_KEY) no servidor" };
  }

  const provaId = String(formData.get("prova_id") ?? "");
  const foto = formData.get("foto");
  if (!provaId) return { error: "Bingo não informado" };
  if (!(foto instanceof File) || foto.size === 0) return { error: "Tire a foto da cartela" };
  if (foto.size > MAX_FOTO) return { error: "Foto grande demais — tire de novo" };
  if (!TIPOS_ACEITOS.includes(foto.type as TipoAceito)) {
    return { error: "Formato de foto não aceito — use a câmera do celular" };
  }

  const { data: prova, error: errP } = await supabase
    .from("gincana_provas")
    .select("tipo, bingo_total")
    .eq("id", provaId)
    .maybeSingle();
  if (errP || !prova) return { error: "Bingo não encontrado" };
  if (prova.tipo !== "bingo") return { error: "Esta prova não é um bingo." };
  const total = Number(prova.bingo_total ?? 75);

  const dados = Buffer.from(await foto.arrayBuffer()).toString("base64");
  const client = new Anthropic({ timeout: 90_000, maxRetries: 1 });

  try {
    const resposta = await client.beta.messages.parse({
      model: MODELO,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(Leitura) },
      system: SISTEMA,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: foto.type as TipoAceito, data: dados },
            },
            {
              type: "text",
              text: `Este bingo vai de 1 a ${total}${total === 75 ? " (cartela comum B-I-N-G-O, 24 números e a casa livre no meio)" : ""}. Leia os números desta cartela.`,
            },
          ],
        },
      ],
    });

    if (resposta.stop_reason === "refusal") {
      return { recusada: "A IA não quis ler esta foto. Tire outra, só da cartela." };
    }
    const r = resposta.parsed_output;
    if (!r) return { error: "A IA não devolveu os números — tente de novo" };

    const lidos = Array.from(new Set(r.numeros.map((n) => Math.round(Number(n)))));
    const numeros = lidos.filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
    const descartados = lidos.filter((n) => n < 1 || n > total);
    if (!r.foto_serve || numeros.length === 0) {
      return { recusada: r.motivo || "Não deu para ler a cartela nesta foto. Tire outra, de perto e com luz." };
    }
    return {
      cartela: {
        identificacao: r.identificacao.trim().toLocaleUpperCase("pt-BR").slice(0, 60),
        numeros,
        duvidas: Array.from(new Set(r.duvidas.map(Number))).filter((n) => numeros.includes(n)),
        descartados,
      },
    };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) {
      return { error: "A chave da IA (ANTHROPIC_API_KEY) não foi aceita" };
    }
    if (e instanceof Anthropic.RateLimitError) {
      return { error: "A IA está ocupada agora — tente de novo em instantes" };
    }
    if (e instanceof Anthropic.APIConnectionError) {
      return { error: "Sem conexão com a IA — confira a internet e tente de novo" };
    }
    if (e instanceof Anthropic.APIError) {
      return { error: `Erro da IA (${e.status ?? "?"}): ${e.message}` };
    }
    return { error: e instanceof Error ? e.message : "Erro ao ler a cartela" };
  }
}
