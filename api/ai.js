
import { createRemoteJWKSet, jwtVerify } from "jose";
import { adminDb } from "./firebase-admin.js";

const PROJECT_ID = "painel-anac-gb";
const GOOGLE_KEYS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

const GAMES = ["Tigre", "Touro", "Midas", "Aviator"];
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const LIMITE_FREE_DIARIO = 20;
const TIME_ZONE = "America/Sao_Paulo";

async function authenticate(req) {
  const authorization = req.headers.authorization || "";

  if (!authorization.startsWith("Bearer ")) {
    throw new Error("Faça login para utilizar a IA.");
  }

  const { payload } = await jwtVerify(
    authorization.slice(7),
    GOOGLE_KEYS,
    {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID
    }
  );

  if (!payload.sub) {
    throw new Error("Usuário inválido.");
  }

  return payload.sub;
}

function dataBrasilia() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function converterData(data) {
  if (!data) return null;

  if (typeof data.toDate === "function") {
    return data.toDate();
  }

  if (typeof data === "number") {
    return new Date(data);
  }

  if (data instanceof Date) {
    return data;
  }

  const resultado = new Date(data);
  return Number.isNaN(resultado.getTime()) ? null : resultado;
}

async function verificarPlano(uid) {
  const referencia = adminDb.collection("usuarios").doc(uid);
  const snapshot = await referencia.get();

  if (!snapshot.exists) {
    return { vip: false };
  }

  const perfil = snapshot.data() || {};
  const vencimento = converterData(perfil.vipExpiraEm);

  const vip =
    perfil.vipAtivo === true &&
    vencimento !== null &&
    vencimento.getTime() > Date.now();

  return { vip };
}

async function reservarConsultaFree(uid) {
  const hoje = dataBrasilia();

  const referencia = adminDb
    .collection("uso_ia")
    .doc(uid);

  return adminDb.runTransaction(async transaction => {
    const snapshot = await transaction.get(referencia);
    const dados = snapshot.exists ? snapshot.data() : {};

    let utilizadas = dados?.data === hoje
      ? Number(dados?.consultas || 0)
      : 0;

    if (utilizadas >= LIMITE_FREE_DIARIO) {
      return {
        permitida: false,
        utilizadas,
        restantes: 0,
        data: hoje
      };
    }

    utilizadas++;

    transaction.set(referencia, {
      data: hoje,
      consultas: utilizadas,
      atualizadoEm: new Date()
    });

    return {
      permitida: true,
      utilizadas,
      restantes: LIMITE_FREE_DIARIO - utilizadas,
      data: hoje
    };
  });
}

async function devolverConsultaFree(uid, data) {
  const referencia = adminDb
    .collection("uso_ia")
    .doc(uid);

  try {
    await adminDb.runTransaction(async transaction => {
      const snapshot = await transaction.get(referencia);

      if (!snapshot.exists) return;

      const dados = snapshot.data();

      if (dados.data !== data) return;

      const utilizadas = Math.max(
        0,
        Number(dados.consultas || 0) - 1
      );

      transaction.set(referencia, {
        ...dados,
        consultas: utilizadas,
        atualizadoEm: new Date()
      });
    });
  } catch (error) {
    console.error("Erro ao devolver consulta:", error);
  }
}

function extrairImagem(dataUrl) {
  if (typeof dataUrl !== "string") {
    throw new Error("Envie uma imagem do histórico.");
  }

  const match = dataUrl.match(
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/
  );

  if (!match) {
    throw new Error("Formato de imagem inválido. Use JPG, PNG ou WEBP.");
  }

  const base64 = match[2];
  const tamanho = Math.floor(base64.length * 3 / 4);

  if (tamanho <= 0 || tamanho > MAX_IMAGE_BYTES) {
    throw new Error("A imagem deve ter no máximo 3 MB.");
  }

  return {
    mimeType: `image/${match[1]}`,
    dataUrl
  };
}

async function chamarOpenRouter(
  apiKey,
  messages,
  maxTokens = 320,
  temperature = 0.2,
  precisaImagem = false,
  modeloVIP = null
) {
  const modelos = modeloVIP
    ? [modeloVIP]
    : precisaImagem
      ? [
          "google/gemma-4-26b-a4b-it:free",
          "nvidia/nemotron-3.5-super-vl:free",
          "openrouter/free"
        ]
      : [
          "google/gemma-4-26b-a4b-it:free",
          "nvidia/nemotron-3-ultra-550b-a55b:free",
          "openrouter/free"
        ];

  let ultimoErro = null;

  for (const model of modelos) {
    for (const tentativa of [0, 1]) {
      const mensagens = tentativa === 0
        ? messages
        : messages.map((m, i) => {
            if (
              i !== messages.length - 1 ||
              typeof m.content !== "string"
            ) return m;

            return {
              ...m,
              content:
                `${m.content}\nResponda diretamente e conclua a resposta.`
            };
          });

      const limite = tentativa === 0
        ? maxTokens
        : Math.min(1800, Math.max(900, maxTokens * 2));

      let response;
      let data;

      try {
        response = await fetch(
          "https://openrouter.ai/api/v1/chat/completions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              "X-Title": "NEXORA"
            },
            body: JSON.stringify({
              model,
              messages: mensagens,
              temperature,
              max_tokens: limite,
              reasoning: {
                enabled: false,
                effort: "none"
              },
              provider: {
                allow_fallbacks: true
              }
            })
          }
        );

        data = await response.json().catch(() => ({}));
      } catch (error) {
        ultimoErro = new Error(
          `Falha de conexão com a IA: ${error.message}`
        );
        continue;
      }

      if (!response.ok) {
        const code = Number(
          data?.error?.code || response.status
        );

        const message =
          data?.error?.message || `HTTP ${response.status}`;

        console.error("OpenRouter falhou:", {
          model,
          code,
          message
        });

        ultimoErro = new Error(
          code === 429
            ? "Limite temporário da IA atingido. Aguarde e tente novamente."
            : code === 402
              ? "Saldo insuficiente ou pagamento necessário na OpenRouter."
              : `Modelo indisponível (${code}): ${message}`
        );

        ultimoErro.statusCode =
          code === 429 ? 429 : code === 402 ? 503 : 502;

        if (code === 401 || code === 402) break;

        continue;
      }

      const choice = data?.choices?.[0];
      const content = choice?.message?.content;

      const text = Array.isArray(content)
        ? content.map(part =>
            typeof part === "string" ? part : part?.text || ""
          ).join("\n")
        : String(content || "");

      if (text.trim() && choice?.finish_reason !== "length") {
        console.info("NEXORA modelo utilizado:", data.model || model);
        return text.trim();
      }

      ultimoErro = new Error(
        "A IA não conseguiu concluir a resposta. Tente novamente."
      );

      ultimoErro.statusCode = 503;
      break;
    }
  }

  throw ultimoErro || Object.assign(
    new Error("A inteligência está temporariamente indisponível."),
    { statusCode: 503 }
  );
}

function normalizarMultiplicadores(conteudo) {
  const texto = Array.isArray(conteudo)
    ? conteudo.map(parte =>
        typeof parte === "string" ? parte : parte?.text || ""
      ).join("\n")
    : String(conteudo || "");

  const limpo = texto
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let valores = null;

  try {
    const json = JSON.parse(limpo);

    if (Array.isArray(json)) valores = json;
    else if (Array.isArray(json?.multiplicadores)) {
      valores = json.multiplicadores;
    } else if (Array.isArray(json?.results)) {
      valores = json.results;
    }
  } catch {}

  if (!valores) {
    const marcados = [
      ...limpo.matchAll(/(\d{1,5}(?:[.,]\d{1,3})?)\s*x\b/gi)
    ].map(match => match[1]);

    if (marcados.length) {
      valores = marcados;
    } else {
      const linhas = limpo.split(/\r?\n/).filter(linha =>
        /(?:^|[\s,:;•-])\d{1,5}[.,]\d{1,3}(?:\s|$)/.test(linha)
      );

      valores = linhas.flatMap(linha =>
        linha.match(/\d{1,5}[.,]\d{1,3}/g) || []
      );
    }
  }

  const resultado = [];

  for (const item of valores) {
    const bruto = typeof item === "number"
      ? String(item)
      : String(item ?? "").trim();

    const match = bruto.match(
      /^(\d{1,5})(?:[.,](\d{1,3}))?\s*x?$/i
    );

    if (!match) continue;

    const numero = Number(
      `${match[1]}.${(match[2] || "").padEnd(2, "0").slice(0, 2)}`
    );

    if (!Number.isFinite(numero) || numero < 1 || numero > 100000) {
      continue;
    }

    resultado.push(`${numero.toFixed(2)}x`);

    if (resultado.length >= 80) break;
  }

  return resultado;
}

async function lerHistoricoImagem(
  apiKey,
  imagem,
  modeloVIP = null
) {
  const conteudo = await chamarOpenRouter(
    apiKey,
    [
      {
        role: "system",
        content: `Você é um leitor visual de histórico do jogo Aviator.

Leia cuidadosamente os multiplicadores visíveis na imagem.

REGRAS:
- Leia todos os multiplicadores visíveis.
- Mantenha a ordem da tela.
- Não confunda saldo, horário ou outros números com multiplicadores.
- Não invente números borrados.
- Retorne SOMENTE JSON válido neste formato:
{"multiplicadores":["2.84x","1.14x"]}
- Se nenhum puder ser lido com segurança, retorne:
{"multiplicadores":[]}.`
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Leia todos os multiplicadores visíveis nesta captura."
          },
          {
            type: "image_url",
            image_url: {
              url: imagem.dataUrl
            }
          }
        ]
      }
    ],
    1200,
    0.1,
    true,
    modeloVIP
  );

  return normalizarMultiplicadores(conteudo);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Utilize POST."
    });
  }

  let uid;

  try {
    uid = await authenticate(req);
  } catch {
    return res.status(401).json({
      error: "Autenticação inválida. Faça login novamente."
    });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "Chave OpenRouter não configurada."
    });
  }

  let reserva = null;

  try {
    const {
      action,
      jogo,
      feedback,
      historicoReal,
      ultimosAlvos
    } = req.body || {};

    if (action !== "ler_historico" && !GAMES.includes(jogo)) {
      return res.status(400).json({
        error: "Jogo inválido."
      });
    }

    if (action === "ler_historico" && jogo !== "Aviator") {
      return res.status(400).json({
        error: "Leitura de imagem disponível apenas para Aviator."
      });
    }

    // Confere a assinatura diretamente no Firestore.
    const plano = await verificarPlano(uid);

    // VIP usa o modelo configurado no Vercel.
    const modeloVIP = plano.vip
      ? process.env.OPENROUTER_VIP_MODEL
      : null;

    if (plano.vip && !modeloVIP) {
      return res.status(503).json({
        error: "A IA VIP ainda não foi configurada. Tente novamente mais tarde."
      });
    }

    // FREE tem 20 consultas diárias.
    // VIP não consome o limite gratuito.
    if (!plano.vip) {
      reserva = await reservarConsultaFree(uid);

      if (!reserva.permitida) {
        return res.status(429).json({
          error: "Você utilizou suas 20 consultas gratuitas de hoje. Assine o NEXORA VIP para continuar.",
          limiteAtingido: true,
          plano: "FREE",
          consultasUtilizadas: 20,
          consultasRestantes: 0,
          renovacao: "Meia-noite, horário de Brasília."
        });
      }
    }

    if (action === "ler_historico") {
      const imagem = extrairImagem(req.body.imagem);

      const multiplicadores = await lerHistoricoImagem(
        apiKey,
        imagem,
        modeloVIP
      );

      return res.status(200).json({
        sucesso: true,
        jogo: "Aviator",
        multiplicadores,
        quantidade: multiplicadores.length,
        plano: plano.vip ? "VIP" : "FREE",
        consultasRestantes: plano.vip
          ? null
          : reserva.restantes,
        limiteDiario: plano.vip
          ? null
          : LIMITE_FREE_DIARIO
      });
    }

    const historicoFeedback = Array.isArray(feedback)
      ? feedback.slice(0, 20).map(item => ({
          resultado: item.outcome,
          multiplicador: item.multiplier || null
        }))
      : [];

    let prompt;
    let maxTokens = plano.vip ? 1800 : 850;
    let alvosRecentes = [];

    if (jogo === "Aviator") {
      const rodadasReais = Array.isArray(historicoReal)
        ? historicoReal
            .filter(valor =>
              typeof valor === "string" &&
              /^(?:\d{1,2})(?:[.,]\d{1,2})x$/i.test(valor)
            )
            .slice(0, 80)
        : [];

      alvosRecentes = Array.isArray(ultimosAlvos)
        ? ultimosAlvos
            .map(Number)
            .filter(valor =>
              Number.isFinite(valor) &&
              valor >= 1.70 &&
              valor <= 10
            )
            .slice(-8)
        : [];

      prompt = `
Você é a inteligência ${plano.vip ? "VIP" : "FREE"} do NEXORA.

Gere um alvo recreativo para o jogo Aviator.

Escolha um número decimal entre 1.70 e 10.00, com duas casas decimais.

HISTÓRICO REAL:
${JSON.stringify(rodadasReais)}

FEEDBACK:
${JSON.stringify(historicoFeedback)}

ÚLTIMOS ALVOS:
${JSON.stringify(alvosRecentes)}

Não repita os últimos alvos.
Varie o resultado.
Não afirme prever rodadas futuras.
Não prometa ganhos ou acertos.
Resultados passados não garantem resultados futuros.

Responda SOMENTE com um número, por exemplo: 2.45
`;

      maxTokens = 160;
    } else {
      prompt = `
Você é a inteligência ${plano.vip ? "VIP AVANÇADA" : "FREE"} do NEXORA.

JOGO: ${jogo}

HISTÓRICO DE FEEDBACK:
${JSON.stringify(historicoFeedback)}

${plano.vip ? `
MODO VIP:
- Faça uma análise mais detalhada.
- Examine cuidadosamente os dados fornecidos.
- Explique tendências descritivas sem inventar padrões.
- Apresente pontos de atenção.
- Ofereça uma orientação clara e personalizada.
- Organize a resposta em seções.
` : `
MODO FREE:
- Seja direto e objetivo.
- Responda em no máximo 80 palavras.
`}

Responda em português brasileiro.
Não invente resultados ou números.
Não afirme conhecer resultados futuros.
Não prometa ganhos ou acertos garantidos.
Considere o histórico apenas como contexto.
Não utilize multiplicadores do Aviator nos jogos PG.
`;
    }

    const conteudo = await chamarOpenRouter(
      apiKey,
      [
        {
          role: "system",
          content: prompt
        },
        {
          role: "user",
          content: jogo === "Aviator"
            ? "Gere o alvo recreativo do Aviator."
            : `Faça a análise do módulo ${jogo}.`
        }
      ],
      maxTokens,
      jogo === "Aviator" ? 0.85 : 0.2,
      false,
      modeloVIP
    );

    if (jogo === "Aviator") {
      const correspondencia = conteudo.match(
        /\b\d{1,2}(?:[.,]\d{1,2})?\b/
      );

      let numero = correspondencia
        ? Number(correspondencia[0].replace(",", "."))
        : NaN;

      if (
        !Number.isFinite(numero) ||
        numero < 1.70 ||
        numero > 10.00
      ) {
        throw Object.assign(
          new Error("A IA não gerou um multiplicador válido. Tente novamente."),
          { statusCode: 502 }
        );
      }

      if (alvosRecentes.includes(Number(numero.toFixed(2)))) {
        const bloqueados = new Set(
          alvosRecentes.map(valor => Number(valor.toFixed(2)))
        );

        bloqueados.add(Number(numero.toFixed(2)));

        const alternativas = [];

        for (let centavos = 170; centavos <= 1000; centavos++) {
          const candidato = centavos / 100;

          if (!bloqueados.has(candidato)) {
            alternativas.push(candidato);
          }
        }

        numero = alternativas[
          Math.floor(Math.random() * alternativas.length)
        ];
      }

      return res.status(200).json({
        sucesso: true,
        jogo,
        multiplicador: `${numero.toFixed(2)}x`,
        analise: "Alvo recreativo gerado pela inteligência NEXORA.",
        plano: plano.vip ? "VIP" : "FREE",
        consultasRestantes: plano.vip
          ? null
          : reserva.restantes,
        limiteDiario: plano.vip
          ? null
          : LIMITE_FREE_DIARIO
      });
    }

    return res.status(200).json({
      sucesso: true,
      jogo,
      analise: conteudo,
      plano: plano.vip ? "VIP" : "FREE",
      consultasRestantes: plano.vip
        ? null
        : reserva.restantes,
      limiteDiario: plano.vip
        ? null
        : LIMITE_FREE_DIARIO
    });

  } catch (error) {
    console.error("Erro interno NEXORA:", error);

    // Se a chamada falhou, devolve a consulta FREE reservada.
    if (reserva?.permitida) {
      await devolverConsultaFree(uid, reserva.data);
    }

    return res.status(error.statusCode || 500).json({
      error: error.message ||
        "Erro interno da inteligência artificial."
    });
  }
}
