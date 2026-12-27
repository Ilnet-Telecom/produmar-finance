/** As perguntas do quiz da gincana. `certa` é a posição da opção correta (0 = A). */
export interface PerguntaDoQuiz {
  tema: string;
  pergunta: string;
  opcoes: string[];
  certa: number;
  explicacao: string;
}

export const LETRAS = ["A", "B", "C", "D"] as const;
export const PONTOS_POR_ACERTO = 3;
export const SEGUNDOS_POR_PERGUNTA = 30;

/** pergunta → equipe → opção escolhida */
export type RespostasDoQuiz = Record<number, Record<string, number>>;

/** Os pontos de uma equipe: só contam as perguntas cuja resposta já foi mostrada. */
export function pontosNoQuiz(equipeId: string, respostas: RespostasDoQuiz, reveladas: number[]): number {
  return reveladas.filter((i) => respostas[i]?.[equipeId] === PERGUNTAS_DO_QUIZ[i]?.certa).length * PONTOS_POR_ACERTO;
}

// As da ILNET saíram do site da empresa (dez/2026): horário, planos, missão e valores.
export const PERGUNTAS_DO_QUIZ: PerguntaDoQuiz[] = [
  { tema: "Internet e redes", pergunta: "Para que serve o roteador?", opcoes: ["Guardar as fotos do celular","Distribuir a internet para os aparelhos da casa","Gerar energia para o modem","Aumentar a memória do computador"], certa: 1, explicacao: "O roteador recebe a conexão e a divide entre os aparelhos, por cabo ou Wi-Fi." },
  { tema: "Internet e redes", pergunta: "Dentro do cabo de fibra óptica, os dados viajam em forma de quê?", opcoes: ["Água","Som","Luz","Vapor"], certa: 2, explicacao: "São pulsos de luz passando por um fio de vidro muito fino." },
  { tema: "Nossa ILNET", pergunta: "Qual destas é a cidade de atendimento que aparece no site da ILNET?", opcoes: ["São Mateus","São Paulo","São Vicente","São Carlos"], certa: 0, explicacao: "O site atende São Mateus." },
  { tema: "Internet e redes", pergunta: "O que quer dizer “Mbps”?", opcoes: ["Mensagens por segundo","Metros por segundo","Modems por sala","Megabits por segundo"], certa: 3, explicacao: "É a medida da velocidade: quantos megabits passam por segundo." },
  { tema: "Internet e redes", pergunta: "Qual é o melhor lugar da casa para o roteador?", opcoes: ["Dentro do armário","Num ponto central e alto, sem obstáculos","Atrás da geladeira","No chão, atrás do sofá"], certa: 1, explicacao: "Paredes, metal e eletrodomésticos enfraquecem o sinal." },
  { tema: "Nossa ILNET", pergunta: "Segundo o site, qual é a velocidade do maior plano residencial da ILNET?", opcoes: ["300 Mb","500 Mb","1000 Mb","2000 Mb"], certa: 2, explicacao: "O maior plano do site é o de 1000 Mb." },
  { tema: "Internet e redes", pergunta: "Qual rede Wi-Fi costuma alcançar mais longe?", opcoes: ["A de 2,4 GHz","A de 5 GHz","As duas alcançam igual","Nenhuma passa de um metro"], certa: 0, explicacao: "A de 2,4 GHz vai mais longe; a de 5 GHz é mais rápida de perto." },
  { tema: "Internet e redes", pergunta: "O que é o “ping” num jogo online?", opcoes: ["O volume do som","O tamanho da tela","O número de jogadores","O tempo de resposta da conexão"], certa: 3, explicacao: "Quanto menor o ping, mais rápida é a resposta." },
  { tema: "Nossa ILNET", pergunta: "No sábado, até que horas a ILNET atende, segundo o site?", opcoes: ["Até as 10h","Até o meio-dia","Até as 15h","Até as 18h"], certa: 1, explicacao: "No sábado o atendimento é das 8h às 12h." },
  { tema: "Internet e redes", pergunta: "O que é um endereço IP?", opcoes: ["A senha do Wi-Fi","O endereço da loja","O número que identifica um aparelho na rede","O nome do técnico"], certa: 2, explicacao: "É por ele que os dados sabem para onde ir." },
  { tema: "Internet e redes", pergunta: "O que o DNS faz?", opcoes: ["Transforma o nome do site no endereço IP","Apaga vírus","Carrega a bateria","Imprime o boleto"], certa: 0, explicacao: "Você digita o nome, e o DNS descobre o número do servidor." },
  { tema: "Nossa ILNET", pergunta: "No site da ILNET, o que é a “análise de viabilidade técnica”?", opcoes: ["Uma prova para contratar técnicos","A leitura do contador de energia","A cobrança do boleto","A visita do técnico para avaliar o local"], certa: 3, explicacao: "O técnico vai ao local antes da instalação e verifica o que o cliente precisa." },
  { tema: "Internet e redes", pergunta: "Qual senha de Wi-Fi é a mais segura?", opcoes: ["12345678","A data de nascimento","Uma longa, com letras, números e símbolos","O nome da rua"], certa: 2, explicacao: "Senha longa e misturada é muito mais difícil de adivinhar." },
  { tema: "Internet e redes", pergunta: "Para a conexão mais estável no computador, o melhor é usar:", opcoes: ["Wi-Fi do vizinho","Cabo de rede","Bluetooth","Pendrive"], certa: 1, explicacao: "O cabo não sofre com paredes nem com interferência." },
  { tema: "Nossa ILNET", pergunta: "Complete a missão da ILNET: “Promover aos clientes acesso à internet com…”", opcoes: ["Qualidade","Emoção","Desconto","Sorte"], certa: 0, explicacao: "Está na missão publicada no site da empresa." },
  { tema: "Internet e redes", pergunta: "Uma internet de 100 megabits por segundo baixa, no máximo, quantos megabytes por segundo?", opcoes: ["1000","100","50","12,5"], certa: 3, explicacao: "Um byte tem 8 bits: 100 ÷ 8 = 12,5." },
  { tema: "Nossa ILNET", pergunta: "De segunda a sexta, qual é o horário de atendimento da ILNET, segundo o site?", opcoes: ["Das 6h às 12h","Das 8h às 18h","Das 10h às 22h","24 horas"], certa: 1, explicacao: "De segunda a sexta, das 8h às 18h." },
  { tema: "Internet e redes", pergunta: "O que muda entre “download” e “upload”?", opcoes: ["Nada, são iguais","Download é só para jogos","Download recebe dados; upload envia","Upload é só para músicas"], certa: 2, explicacao: "Assistir a um vídeo é download; mandar uma foto é upload." },
  { tema: "Nossa ILNET", pergunta: "O que o cliente ganha, segundo o site, ao pagar o plano até o vencimento?", opcoes: ["Desconto na mensalidade","Um celular","Uma viagem","Nada"], certa: 0, explicacao: "Pagar no dia do vencimento ou antes garante desconto." },
  { tema: "Nossa ILNET", pergunta: "Qual destes é um dos valores da ILNET publicados no site?", opcoes: ["Velocidade a qualquer custo","Silêncio","Competição","Qualidade e agilidade nos serviços"], certa: 3, explicacao: "Os valores incluem também segurança, integridade, credibilidade e comprometimento." },
];
