import { createRemoteJWKSet, jwtVerify } from "jose";

const PROJECT_ID = "painel-anac-gb";
const GOOGLE_KEYS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

const GAMES = ["Tigre", "Touro", "Midas", "Aviator"];
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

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

  return payload.sub;
}

function extrairImagem(dataUrl) {
  if (typeof dataUrl !== "string") {
    throw new Error("Envie uma imagem do histórico.");
  }

  const match = dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);

  if (!match) {
    throw new Error("Formato de imagem inválido. Use JPG, PNG ou WEBP.");
  }

  const base64 = match[2];
  const tamanho = Math.floor(base64.length * 3 / 4);

  if (tamanho <= 0 || tamanho > MAX_IMAGE_BYTES) {
    throw new Error("A imagem deve ter no máximo 3 MB após a compressão.");
  }

  return {
    mimeType: `image/${match[1]}`,
    dataUrl
  };
}

async function chamarOpenRouter(apiKey, messages, maxTokens = 320, temperature = 0.2, precisaImagem = false) {
  // Ordem de tentativa: modelos gratuitos com visão/texto e, por último,
  // roteador automático da OpenRouter. O raciocínio é explicitamente desligado.
  const modelos = precisaImagem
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
      const mensagens = tentativa === 0 ? messages : messages.map((m, i) => {
        if (i !== messages.length - 1 || typeof m.content !== "string") return m;
        return { ...m, content: `${m.content}\nResponda diretamente, sem explicar o raciocínio. Seja breve e conclua a resposta.` };
      });
      const limite = tentativa === 0 ? maxTokens : Math.min(1400, Math.max(900, maxTokens * 2));
      let response, data;
      try {
        response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "X-Title": "JN 01 VIP"
          },
          body: JSON.stringify({
            model,
            messages: mensagens,
            temperature,
            max_tokens: limite,
            reasoning: { enabled: false, effort: "none" },
            provider: { allow_fallbacks: true }
          })
        });
        data = await response.json().catch(() => ({}));
      } catch (error) {
        ultimoErro = new Error(`Falha de conexão com ${model}: ${error.message}`);
        continue;
      }

      if (!response.ok) {
        const code = Number(data?.error?.code || response.status);
        const message = data?.error?.message || `HTTP ${response.status}`;
        console.error("OpenRouter falhou", { model, status: response.status, code, message });
        ultimoErro = new Error(code === 429
          ? "Limite temporário da IA gratuita atingido. Aguarde alguns minutos e tente novamente."
          : code === 402
            ? "A OpenRouter recusou a chamada gratuita para esta chave. Confira se a conta ainda tem acesso ao catálogo gratuito."
            : `Modelo gratuito indisponível (${code}): ${message}`);
        ultimoErro.statusCode = code === 429 ? 429 : (code === 402 ? 503 : 502);
        if (code === 402 || code === 401) break;
        continue;
      }

      const choice = data?.choices?.[0];
      const content = choice?.message?.content;
      const text = Array.isArray(content)
        ? content.map(part => typeof part === "string" ? part : (part?.text || "")).join("\n")
        : String(content || "");
      if (text.trim() && choice?.finish_reason !== "length") {
        console.info("JN01 resposta recebida", {
          model: data.model || model,
          finish_reason: choice?.finish_reason || null,
          reasoning_tokens: data?.usage?.completion_tokens_details?.reasoning_tokens ?? 0
        });
        return text.trim();
      }

      console.warn("Resposta gratuita incompleta/vazia", {
        model: data?.model || model,
        finish_reason: choice?.finish_reason || null,
        completion_tokens: data?.usage?.completion_tokens ?? null,
        reasoning_tokens: data?.usage?.completion_tokens_details?.reasoning_tokens ?? null
      });
      ultimoErro = new Error(choice?.finish_reason === "length"
        ? `O modelo ${data?.model || model} encerrou antes de concluir. Tentando outra opção gratuita.`
        : `O modelo ${data?.model || model} não retornou texto. Tentando outra opção gratuita.`);
      ultimoErro.statusCode = 503;
      // Não repetir o mesmo modelo após atingir o limite de saída.
      break;
    }
  }
  throw ultimoErro || Object.assign(
    new Error("Os modelos gratuitos estão temporariamente indisponíveis. Tente novamente mais tarde."),
    { statusCode: 503 }
  );
}

function normalizarMultiplicadores(conteudo) {
  // Alguns retornos vêm como texto puro ou bloco JSON cercado por markdown.
  const texto = Array.isArray(conteudo)
    ? conteudo.map(parte => typeof parte === "string" ? parte : (parte?.text || "")).join("\n")
    : String(conteudo || "");

  const limpo = texto
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let valores = null;
  try {
    const json = JSON.parse(limpo);
    if (Array.isArray(json)) valores = json;
    else if (Array.isArray(json?.multiplicadores)) valores = json.multiplicadores;
    else if (Array.isArray(json?.results)) valores = json.results;
  } catch {
    // Continua para a leitura tolerante do texto abaixo.
  }

  if (!valores) {
    // Primeiro tenta capturar valores explicitamente marcados como multiplicador.
    const marcados = [...limpo.matchAll(/(\d{1,5}(?:[.,]\d{1,3})?)\s*x\b/gi)]
      .map(match => match[1]);

    if (marcados.length) {
      valores = marcados;
    } else {
      // Fallback para listas simples como "2.34, 1.56, 8.90".
      const linhas = limpo.split(/\r?\n/).filter(linha => /(?:^|[\s,:;•-])\d{1,5}[.,]\d{1,3}(?:\s|$)/.test(linha));
      valores = linhas.flatMap(linha => linha.match(/\d{1,5}[.,]\d{1,3}/g) || []);
    }
  }

  const resultado = [];
  for (const item of valores) {
    const bruto = typeof item === "number" ? String(item) : String(item ?? "").trim();
    const match = bruto.match(/^(\d{1,5})(?:[.,](\d{1,3}))?\s*x?$/i);
    if (!match) continue;

    const numero = Number(`${match[1]}.${(match[2] || "").padEnd(2, "0").slice(0, 2)}`);
    if (!Number.isFinite(numero) || numero < 1 || numero > 100000) continue;

    const formatado = `${numero.toFixed(2)}x`;
    if (resultado.length < 80) resultado.push(formatado);
  }

  return resultado;
}

async function lerHistoricoImagem(apiKey, imagem) {
  const conteudo = await chamarOpenRouter(apiKey, [
    {
      role: "system",
      content: `Você é um leitor visual de histórico do jogo Aviator. Use leitura cuidadosa, sem inventar dígitos. Analise a imagem inteira, inclusive as áreas pequenas do histórico. Identifique apenas os multiplicadores das rodadas (normalmente números coloridos seguidos de x).

REGRAS OBRIGATÓRIAS:
- Leia todos os multiplicadores visíveis, sem parar nos primeiros.
- Mantenha a ordem em que aparecem na tela: da esquerda para a direita e de cima para baixo.
- Preserve os dígitos e casas decimais que conseguir ler. Se aparecer vírgula decimal, converta para ponto.
- Não confunda saldo, aposta, horário, número de jogadores ou outros elementos com multiplicadores.
- Não invente nem complete números borrados ou cortados.
- Retorne SOMENTE JSON válido, sem markdown, neste formato exato: {"multiplicadores":["2.84x","1.14x"]}
- Se nenhum multiplicador puder ser lido com segurança, retorne {"multiplicadores":[]}.`
    },
    {
      role: "user",
      content: [
        { type: "text", text: "Leia os multiplicadores de rodada que estão visíveis nesta captura. Amplie visualmente as regiões do histórico se necessário. Retorne a lista completa na ordem da tela." },
        { type: "image_url", image_url: { url: imagem.dataUrl } }
      ]
    }
  ], 1200, 0.1, true);

  const validos = normalizarMultiplicadores(conteudo);
  return validos;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Utilize POST." });
  }

  try {
    await authenticate(req);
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

  try {
    const { action, jogo, feedback, historicoReal, ultimosAlvos } = req.body || {};

    if (action === "ler_historico") {
      if (jogo !== "Aviator") {
        return res.status(400).json({ error: "Leitura de imagem disponível apenas para Aviator." });
      }

      let imagem;
      try {
        imagem = extrairImagem(req.body.imagem);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }

      const multiplicadores = await lerHistoricoImagem(apiKey, imagem);

      return res.status(200).json({
        sucesso: true,
        jogo: "Aviator",
        multiplicadores,
        quantidade: multiplicadores.length
      });
    }

    if (!GAMES.includes(jogo)) {
      return res.status(400).json({ error: "Jogo inválido." });
    }

    const historicoFeedback = Array.isArray(feedback)
      ? feedback.slice(0, 20).map(item => ({
          resultado: item.outcome,
          multiplicador: item.multiplier || null
        }))
      : [];

    let prompt;
    let maxTokens = 850;
    let alvosRecentes = [];

    if (jogo === "Aviator") {
      const rodadasReais = Array.isArray(historicoReal)
        ? historicoReal
            .filter(valor => typeof valor === "string" && /^(?:\d{1,2})(?:[.,]\d{1,2})x$/i.test(valor))
            .slice(0, 80)
        : [];
      alvosRecentes = Array.isArray(ultimosAlvos)
        ? ultimosAlvos.map(Number).filter(valor => Number.isFinite(valor) && valor >= 1.70 && valor <= 10).slice(-8)
        : [];

      prompt = `
Você gera um alvo recreativo para o jogo Aviator.

Escolha um número decimal entre 1.70 e 10.00, com duas casas decimais.
Considere os dados abaixo apenas como contexto descritivo. Resultados passados não permitem prever rodadas futuras.

HISTÓRICO REAL EXTRAÍDO DE PRINT ENVIADO PELO USUÁRIO (pode conter erros de leitura):
${JSON.stringify(rodadasReais)}

HISTÓRICO DE FEEDBACK DO PAINEL:
${JSON.stringify(historicoFeedback)}

ÚLTIMOS ALVOS JÁ MOSTRADOS (NÃO REPITA NENHUM):
${JSON.stringify(alvosRecentes)}

Escolha um valor diferente dos últimos alvos. Varie o resultado entre as solicitações. Não copie um número do histórico como se fosse o próximo resultado.
Não afirme que o número é uma previsão nem que será atingido.
Não invente padrões ou prometa ganhos.
Responda SOMENTE com um número, por exemplo: 2.45
`;
      maxTokens = 160;
    } else {
      prompt = `
Você é a IA gratuita de análise do painel JN 01 VIP. Responda de forma curta para economizar tokens.

JOGO: ${jogo}

HISTÓRICO DE FEEDBACK:
${JSON.stringify(historicoFeedback)}

Responda em português brasileiro, com no máximo 80 palavras.
Não invente resultados, números ou padrões.
Não afirme conhecer resultados futuros.
Não prometa ganhos ou acertos garantidos.
Considere o histórico apenas como contexto.

Use este formato:

ANÁLISE:
Uma explicação curta.

HISTÓRICO:
Uma frase sobre os feedbacks anteriores.

ORIENTAÇÃO:
Uma orientação recreativa e responsável.

Não utilize multiplicadores do Aviator nos jogos PG.
`;
    }

    const conteudo = await chamarOpenRouter(apiKey, [
      { role: "system", content: prompt },
      {
        role: "user",
        content: jogo === "Aviator"
          ? "Gere o alvo recreativo do Aviator."
          : `Faça a análise do módulo ${jogo}.`
      }
    ], maxTokens, jogo === "Aviator" ? 0.85 : 0.2);

    if (jogo === "Aviator") {
      const correspondencia = conteudo.match(/\b\d{1,2}(?:[.,]\d{1,2})?\b/);
      let numero = correspondencia
        ? Number(correspondencia[0].replace(",", "."))
        : NaN;

      if (!Number.isFinite(numero) || numero < 1.70 || numero > 10.00) {
        return res.status(502).json({
          error: "A IA não gerou um multiplicador válido. Tente novamente."
        });
      }

      // Proteção contra respostas repetidas do modelo.
      if (alvosRecentes.includes(Number(numero.toFixed(2)))) {
        const bloqueados = new Set(alvosRecentes.map(valor => Number(valor.toFixed(2))));
        bloqueados.add(Number(numero.toFixed(2)));
        const alternativas = [];
        for (let centavos = 170; centavos <= 1000; centavos++) {
          const candidato = centavos / 100;
          if (!bloqueados.has(candidato)) alternativas.push(candidato);
        }
        numero = alternativas[Math.floor(Math.random() * alternativas.length)];
      }

      return res.status(200).json({
        sucesso: true,
        jogo,
        multiplicador: `${numero.toFixed(2)}x`,
        analise: "Alvo recreativo gerado pela IA com o histórico enviado como contexto."
      });
    }

    return res.status(200).json({
      sucesso: true,
      jogo,
      analise: conteudo
    });

  } catch (error) {
    console.error("Erro interno:", error);
    return res.status(error.statusCode || 500).json({
      error: error.message || "Erro interno da inteligência artificial."
    });
  }
}
