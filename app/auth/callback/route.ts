import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");

  if (code) {
    const supabase = createClient();
    await supabase.auth.exchangeCodeForSession(code);
  }

  // Endereço RELATIVO, de propósito. No servidor do EasyPanel o request.url
  // chega com o endereço de dentro do contêiner (https://0.0.0.0:3000/...), e
  // montar o destino com ele mandava o celular para um lugar que não existe —
  // tela branca logo depois de entrar pelo link do e-mail. Com "/inicio" o
  // navegador completa com o endereço que ele mesmo está usando. Os cookies da
  // sessão gravados acima seguem junto nesta resposta.
  return new NextResponse(null, { status: 307, headers: { Location: "/inicio" } });
}
