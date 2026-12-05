import { createHash } from "node:crypto";
import { adminDb } from "./firebase-admin.js";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;

const TELEGRAM_API = TOKEN
  ? `https://api.telegram.org/bot${TOKEN}`
  : "";

const PAINEL_URL = "https://painel-nexora-free-vip.vercel.app/";
const BOT_USERNAME = "NexoraIA_OficialBot";

async function telegram(method, data) {
  if (!TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN não configurado.");
  }

  const response = await fetch(
    `${TELEGRAM_API}/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(data)
    }
  );

  const resultado = await response.json();

  if (!resultado.ok) {
    throw new Error(
      resultado.description || "Erro na API do Telegram."
    );
  }

  return resultado;
}

async function enviarMensagem(chatId, texto, extras = {}) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text: texto,
    ...extras
  });
}

async function menu(chatId) {
  return enviarMensagem(
    chatId,
    "👑 <b>NEXORA ASSISTANT</b>\n\n" +
    "Tecnologia • Inteligência • Exclusividade.\n\n" +
    "Bem-vindo à plataforma NEXORA!\n\n" +
    "Selecione uma opção abaixo:",
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "🚀 ACESSAR NEXORA",
              url: PAINEL_URL
            }
          ],
          [
            {
              text: "🆓 NEXORA FREE",
              callback_data: "free"
            },
            {
              text: "👑 NEXORA VIP",
              callback_data: "vip"
            }
          ],
          [
            {
              text: "🔗 VINCULAR MINHA CONTA",
              callback_data: "vincular"
            }
          ],
          [
            {
              text: "💬 SUPORTE",
              callback_data: "suporte"
            }
          ]
        ]
      }
    }
  );
}

function gerarHash(codigo) {
  return createHash("sha256")
    .update(codigo)
    .digest("hex");
}

async function vincularConta(message, codigoRecebido) {
  const chatId = String(message.chat.id);
  const username = message.from?.username || "";
  const nome = message.from?.first_name || "Usuário";

  const codigo = String(codigoRecebido || "")
    .trim()
    .toUpperCase();

  if (!/^[A-F0-9]{8}$/.test(codigo)) {
    return enviarMensagem(
      chatId,
      "⚠️ Código inválido.\n\n" +
      "Gere um novo código dentro da sua conta NEXORA e envie:\n\n" +
      "<code>/vincular SEU_CODIGO</code>",
      { parse_mode: "HTML" }
    );
  }

  const codigoHash = gerarHash(codigo);

  const codigoRef = adminDb
    .collection("telegramLinkCodes")
    .doc(codigoHash);

  const usuarioRef = adminDb
    .collection("telegramVinculos")
    .doc(chatId);

  await adminDb.runTransaction(async (transaction) => {
    const codigoDoc = await transaction.get(codigoRef);

    if (!codigoDoc.exists) {
      throw new Error("CODIGO_INVALIDO");
    }

    const dados = codigoDoc.data();

    if (dados.usado) {
      throw new Error("CODIGO_USADO");
    }

    if (
      !dados.expiraEm ||
      dados.expiraEm.toMillis() <= Date.now()
    ) {
      throw new Error("CODIGO_EXPIRADO");
    }

    const uid = dados.uid;

    if (!uid) {
      throw new Error("CODIGO_INVALIDO");
    }

    const vinculoDoc = await transaction.get(usuarioRef);

    if (
      vinculoDoc.exists &&
      vinculoDoc.data().uid !== uid
    ) {
      throw new Error("TELEGRAM_JA_VINCULADO");
    }

    const perfilRef = adminDb
      .collection("usuarios")
      .doc(uid);

    transaction.set(
      perfilRef,
      {
        telegramChatId: chatId,
        telegramUsername: username,
        telegramNome: nome,
        telegramLinkedAt: new Date()
      },
      { merge: true }
    );

    transaction.set(usuarioRef, {
      uid,
      username,
      nome,
      vinculadoEm: new Date()
    });

    transaction.update(codigoRef, {
      usado: true,
      usadoEm: new Date(),
      telegramChatId: chatId
    });
  });

  return enviarMensagem(
    chatId,
    "✅ <b>CONTA VINCULADA COM SUCESSO!</b>\n\n" +
    "Sua conta Telegram agora está conectada à NEXORA.\n\n" +
    "Use /status para consultar sua situação.",
    { parse_mode: "HTML" }
  );
}

async function consultarStatus(chatId) {
  const vinculo = await adminDb
    .collection("telegramVinculos")
    .doc(String(chatId))
    .get();

  if (!vinculo.exists) {
    return enviarMensagem(
      chatId,
      "🔗 Sua conta ainda não está vinculada.\n\n" +
      "Entre na NEXORA, gere seu código de vinculação e envie:\n\n" +
      "<code>/vincular SEU_CODIGO</code>",
      { parse_mode: "HTML" }
    );
  }

  const uid = vinculo.data().uid;

  const perfil = await adminDb
    .collection("usuarios")
    .doc(uid)
    .get();

  if (!perfil.exists) {
    return enviarMensagem(
      chatId,
      "Não encontrei seu perfil NEXORA. Entre em contato com o suporte."
    );
  }

  const dados = perfil.data();

  let status = "🆓 NEXORA FREE";

  if (dados.vipAtivo && dados.vipExpiraEm) {
    const vencimento = dados.vipExpiraEm.toDate
      ? dados.vipExpiraEm.toDate()
      : new Date(dados.vipExpiraEm);

    if (vencimento.getTime() > Date.now()) {
      status =
        "👑 NEXORA VIP ATIVO\n" +
        "Vencimento: " +
        vencimento.toLocaleDateString("pt-BR");
    } else {
      status = "⚠️ NEXORA VIP EXPIRADO";
    }
  }

  return enviarMensagem(
    chatId,
    "👑 <b>NEXORA — MINHA CONTA</b>\n\n" +
    `Situação: ${status}\n\n` +
    "Acesse sua plataforma:",
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "🚀 ABRIR NEXORA",
              url: PAINEL_URL
            }
          ]
        ]
      }
    }
  );
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).send("NEXORA ASSISTANT ONLINE");
  }

  if (!TOKEN) {
    return res.status(500).json({
      error: "Token do Telegram não configurado."
    });
  }

  try {
    const update = req.body || {};

    if (update.message) {
      const message = update.message;
      const chatId = message.chat.id;
      const texto = (message.text || "").trim();

      if (texto === "/start" || texto === "/menu") {
        await menu(chatId);
      } else if (texto.startsWith("/vincular")) {
        const codigo = texto.split(/\s+/)[1];

        await vincularConta(message, codigo);
      } else if (texto === "/status") {
        await consultarStatus(chatId);
      } else if (texto === "/ajuda") {
        await enviarMensagem(
          chatId,
          "📚 <b>COMANDOS NEXORA</b>\n\n" +
          "/start — Abrir menu\n" +
          "/vincular CODIGO — Vincular conta\n" +
          "/status — Consultar assinatura\n" +
          "/ajuda — Ver comandos",
          { parse_mode: "HTML" }
        );
      } else {
        await enviarMensagem(
          chatId,
          "🖤 Recebi sua mensagem!\n\n" +
          "Use /start para abrir o menu NEXORA ou /ajuda para ver os comandos."
        );
      }
    }

    if (update.callback_query) {
      const callback = update.callback_query;
      const chatId = callback.message.chat.id;

      await telegram("answerCallbackQuery", {
        callback_query_id: callback.id
      });

      if (callback.data === "free") {
        await enviarMensagem(
          chatId,
          "🆓 <b>NEXORA FREE</b>\n\n" +
          "Acesse gratuitamente nossa plataforma e conheça os recursos disponíveis.",
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: "🚀 ACESSAR FREE",
                    url: PAINEL_URL
                  }
                ]
              ]
            }
          }
        );
      }

      if (callback.data === "vip") {
        await enviarMensagem(
          chatId,
          "👑 <b>NEXORA VIP</b>\n\n" +
          "Acesso exclusivo por 30 dias após ativação.\n\n" +
          "A ativação e renovação são realizadas pelo administrador.",
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: "💎 CONHECER A PLATAFORMA",
                    url: PAINEL_URL
                  }
                ]
              ]
            }
          }
        );
      }

      if (callback.data === "vincular") {
        await enviarMensagem(
          chatId,
          "🔗 <b>VINCULAR CONTA NEXORA</b>\n\n" +
          "1. Abra sua conta na plataforma NEXORA.\n" +
          "2. Entre na área da sua conta.\n" +
          "3. Gere seu código de vinculação.\n" +
          "4. Envie aqui:\n\n" +
          "<code>/vincular SEU_CODIGO</code>\n\n" +
          "O código expira em 10 minutos e só pode ser usado uma vez.",
          { parse_mode: "HTML" }
        );
      }

      if (callback.data === "suporte") {
        await enviarMensagem(
          chatId,
          "💬 <b>SUPORTE NEXORA</b>\n\n" +
          "Envie sua dúvida nesta conversa.",
          { parse_mode: "HTML" }
        );
      }
    }

    return res.status(200).json({ ok: true });

  } catch (error) {
    console.error("Erro no NEXORA Telegram:", error);

    const mensagemErro = {
      CODIGO_INVALIDO: "❌ Código não encontrado. Gere outro código na NEXORA.",
      CODIGO_USADO: "⚠️ Esse código já foi utilizado. Gere um novo.",
      CODIGO_EXPIRADO: "⌛ Esse código expirou. Gere um novo na NEXORA.",
      TELEGRAM_JA_VINCULADO: "⚠️ Este Telegram já está vinculado a outra conta NEXORA."
    };

    const texto = mensagemErro[error.message];

    if (req.body?.message?.chat?.id) {
      try {
        await enviarMensagem(
          req.body.message.chat.id,
          texto || "Não foi possível concluir a operação. Tente novamente."
        );
      } catch (erroEnvio) {
        console.error("Erro ao responder Telegram:", erroEnvio);
      }
    }

    return res.status(200).json({ ok: true });
  }
}