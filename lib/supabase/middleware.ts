import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  canAvisarMaterial,
  canLerImpressoras,
  hasHubModules,
  isAvisoMaterialPath,
  isLeituraImpressorasPath,
  isModuleBlocked,
  moduleSlugsForPath,
} from "@/lib/module-access";
import { USER_ID_HEADER } from "@/lib/auth-header";

export async function updateSession(request: NextRequest) {
  // Cookies que o Supabase pediu para gravar (renovação de sessão). Ficam
  // guardados e entram em TODA resposta — inclusive nos redirecionamentos.
  // Antes o redirect saía sem eles e a sessão renovada se perdia, obrigando
  // uma nova renovação no request seguinte.
  const pendingCookies: {
    name: string;
    value: string;
    options?: Record<string, unknown>;
  }[] = [];

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          pendingCookies.push(...cookiesToSet);
        }
      }
    }
  );

  // IMPORTANTE: getUser deve vir logo após criar o cliente.
  const {
    data: { user }
  } = await supabase.auth.getUser();

  // Headers repassados ao render. Montados DEPOIS do getUser para levarem os
  // cookies já renovados. Apagamos o nosso header antes de escrever: o que o
  // cliente mandar com esse nome é descartado, só o middleware preenche.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(USER_ID_HEADER);
  if (user) requestHeaders.set(USER_ID_HEADER, user.id);

  const withCookies = <T extends NextResponse>(response: T): T => {
    pendingCookies.forEach(({ name, value, options }) =>
      response.cookies.set(name, value, options)
    );
    return response;
  };

  const redirectTo = (pathname: string) => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    return withCookies(NextResponse.redirect(url));
  };

  const path = request.nextUrl.pathname;
  const isPublicRoute =
    path.startsWith("/login") ||
    path.startsWith("/auth") ||
    // O backup não entra com sessão: ele se identifica pela senha própria
    // (BACKUP_TOKEN), conferida dentro da própria rota. Sem esta linha o
    // middleware mandaria o PC do escritório para a tela de login, e o backup
    // guardaria uma página HTML no lugar das fotos.
    path.startsWith("/api/backup") ||
    // Webhook da Cora: quem chama é o servidor deles, sem sessão nossa. A
    // própria rota reconsulta o boleto na Cora antes de confiar em qualquer
    // coisa — não depende do middleware para segurança.
    path.startsWith("/api/webhooks/cora") ||
    // A carteira do participante da gincana (migration 164): abre pelo link
    // pessoal no celular de quem não tem login. A própria página confere a
    // chave do link no banco antes de mostrar ou pagar qualquer coisa.
    path.startsWith("/carteira/") ||
    // O telão do leilão (migration 170): só mostra, sem login, pelo link do
    // leilão; a página confere a chave no banco.
    path.startsWith("/telao/") ||
    // A presença pelo QR code (migration 179): o membro registra a chegada no
    // celular dele, sem login; a página confere a chave do QR no banco.
    path.startsWith("/presenca/") ||
    path === "/";

  // Usuário não autenticado → login
  if (!user && !isPublicRoute) return redirectTo("/login");

  // Usuário autenticado acessando login → hub de módulos
  if (user && path.startsWith("/login")) return redirectTo("/inicio");

  // Roles com acesso restrito
  if (user) {
    const role = user.user_metadata?.role as string | undefined;

    if (role === "visualizador" && !path.startsWith("/visualizador") && !isPublicRoute) {
      return redirectTo("/visualizador");
    }

    // Vaqueiro: só a tela de nascimento de bezerro. Nada de hub, módulos ou
    // configurações — perfil fechado, sem exceção.
    if (role === "vaqueiro" && !path.startsWith("/vaqueiro") && !isPublicRoute) {
      return redirectTo("/vaqueiro");
    }

    // Prefeitura: só o controle das notas da prefeitura. Fechado como o do
    // vaqueiro — nada de hub, módulos ou configurações (migration 104).
    if (role === "prefeitura" && !path.startsWith("/prefeitura") && !isPublicRoute) {
      return redirectTo("/prefeitura");
    }

    // Chácaras: só a agenda dos aluguéis das chácaras. Fechado como o da
    // prefeitura — nada de hub, módulos ou configurações (migration 143).
    if (role === "chacaras" && !path.startsWith("/chacaras") && !isPublicRoute) {
      return redirectTo("/chacaras");
    }

    // Vaqueiro nível 01: a tela de Animais (só bovinos — o RLS da migration
    // 146 garante) e a impressão da ficha e do relatório do rebanho. Fechado
    // como o da prefeitura: nada de hub, outros módulos ou configurações.
    // Técnico ABCZ (migration 153): o mesmo caminho, só que a tela abre no
    // grupo "Gado PO" — e o banco só manda gado PO para ele.
    if (
      (role === "vaqueiro_n1" || role === "tecnico_abcz") &&
      !(
        path === "/animais" ||
        path.startsWith("/animais/") ||
        path.startsWith("/imprimir/animal/") ||
        path === "/imprimir/animais" ||
        path.startsWith("/imprimir/animais/")
      ) &&
      !isPublicRoute
    ) {
      return redirectTo("/animais");
    }

    // Técnico: só a tela de "usei este material". Ele avisa o que gastou na
    // obra; o saldo só cai quando o chefe dá baixa. Nada de hub nem módulos.
    // O PDF da medição dele também abre (aba Medições, migration 162).
    if (
      role === "tecnico" &&
      !path.startsWith("/tecnico") &&
      !path.startsWith("/imprimir/medicao/") &&
      !isPublicRoute
    ) {
      return redirectTo("/tecnico");
    }

    /**
     * Os módulos liberados, conferidos no BANCO.
     *
     * O caminho normal lê do metadata do login, que não custa consulta. Só que
     * o metadata é atualizado pela tela de Configurações — quem liberar um
     * módulo direto no banco (um UPDATE em profiles) ficava com o card
     * aparecendo no hub e a rota barrando a entrada, sem explicação.
     *
     * Então, ANTES de barrar, o middleware confere na tabela. A consulta só
     * acontece no caminho que ia dar em bloqueio — quem já tem acesso não paga
     * nada por isso.
     */
    const modulosDoBanco = async (): Promise<string[]> => {
      if (!user) return [];
      const { data } = await supabase
        .from("profiles")
        .select("allowed_modules")
        .eq("id", user.id)
        .maybeSingle<{ allowed_modules: string[] | null }>();
      return data?.allowed_modules ?? [];
    };

    // Operador e encarregado: sempre acessam /operador e /imprimir
    // (comprovantes). Com módulos liberados, também o hub, as configurações e
    // esses módulos. O encarregado é o mesmo caminho — o que muda é que ele
    // costuma ter módulo liberado, e por isso trabalha nas duas telas.
    if ((role === "operador" || role === "encarregado") && !isPublicRoute) {
      const slugs = moduleSlugsForPath(path);
      // A aba de avisar material é o único pedaço do painel que pede permissão
      // marcada no cadastro: nem todo operador descarrega material na obra.
      const ehAvisoMaterial = isAvisoMaterialPath(path);
      // A aba das impressoras idem: só quem lê os contadores.
      const ehLeituraImpressoras = isLeituraImpressorasPath(path);
      const podeVer = (mods: string[]) =>
        (ehAvisoMaterial
          ? canAvisarMaterial(role, mods)
          : ehLeituraImpressoras
            ? canLerImpressoras(role, mods)
            : path.startsWith("/operador")) ||
        path.startsWith("/imprimir") ||
        (hasHubModules(mods) &&
          (path.startsWith("/inicio") ||
            path.startsWith("/configuracoes") ||
            slugs.some((s) => mods.includes(s))));

      let allowedModules = (user.user_metadata?.allowed_modules as string[] | undefined) ?? [];
      let canAccess = podeVer(allowedModules);

      if (!canAccess) {
        // pode ser metadata velho: confere na tabela antes de mandar embora
        allowedModules = await modulosDoBanco();
        canAccess = podeVer(allowedModules);
      }

      if (!canAccess)
        return redirectTo(hasHubModules(allowedModules) ? "/inicio" : "/operador");
    }

    // Módulos liberados por usuário — admin/operador/visualizador/vaqueiro/tecnico
    // não se aplicam (admin vê tudo; os outros já foram tratados acima).
    // Vazio = sem restrição.
    if (
      role !== "admin" &&
      role !== "operador" &&
      role !== "encarregado" &&
      role !== "visualizador" &&
      role !== "vaqueiro" &&
      role !== "tecnico" &&
      role !== "prefeitura" &&
      role !== "chacaras" &&
      role !== "vaqueiro_n1" &&
      role !== "tecnico_abcz" &&
      !isPublicRoute
    ) {
      const allowedModules = user.user_metadata?.allowed_modules as string[] | undefined;
      if (isModuleBlocked(path, allowedModules)) {
        // idem: metadata velho não pode barrar quem o banco já liberou
        if (isModuleBlocked(path, await modulosDoBanco())) return redirectTo("/inicio");
      }
    }
  }

  return withCookies(NextResponse.next({ request: { headers: requestHeaders } }));
}
