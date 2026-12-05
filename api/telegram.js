
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;

const TELEGRAM_API = `https://api.telegram.org/bot${TOKEN}`;

const PAINEL_URL = "https://painel-nexora-free-vip.vercel.app/";

async function telegram(method, data) {
  const response = await fetch(`${TELEGRAM_API}/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(data)
  });

  return response.json();
}

async function menu(chatId) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text:
      "👑 <b>NEXORA ASSISTANT</b>\n\n" +
      "Tecnologia • Inteligência • Exclusividade.\n\n" +
      "Bem-vindo à plataforma NEXORA!\n\n" +
      "Selecione uma opção abaixo:",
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
            text: "💬 SUPORTE",
            callback_data: "suporte"
          }
        ]
      ]
    }
  });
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
      const chatId = update.message.chat.id;
      const message = update.message.text || "";

      if (message === "/start" || message === "/menu") {
        await menu(chatId);
      } else {
        await telegram("sendMessage", {
          chat_id: chatId,
          text:
            "🖤 Recebi sua mensagem!\n\n" +
            "Use /start para abrir o menu NEXORA."
        });
      }
    }

    if (update.callback_query) {
      const callback = update.callback_query;
      const chatId = callback.message.chat.id;

      await telegram("answerCallbackQuery", {
        callback_query_id: callback.id
      });

      if (callback.data === "free") {
        await telegram("sendMessage", {
          chat_id: chatId,
          text:
            "🆓 <b>NEXORA FREE</b>\n\n" +
            "Acesse gratuitamente nossa plataforma e conheça os recursos disponíveis.",
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [{ text: "🚀 ACESSAR FREE", url: PAINEL_URL }]
            ]
          }
        });
      }

      if (callback.data === "vip") {
        await telegram("sendMessage", {
          chat_id: chatId,
          text:
            "👑 <b>NEXORA VIP</b>\n\n" +
            "Acesso exclusivo por 30 dias após ativação.\n\n" +
            "A ativação e renovação são realizadas pelo administrador.",
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [{ text: "💎 CONHECER A PLATAFORMA", url: PAINEL_URL }]
            ]
          }
        });
      }

      if (callback.data === "suporte") {
        await telegram("sendMessage", {
          chat_id: chatId,
          text:
            "💬 <b>SUPORTE NEXORA</b>\n\n" +
            "Envie sua dúvida nesta conversa.\n" +
            "Nosso canal de atendimento humano será integrado na próxima etapa.",
          parse_mode: "HTML"
        });
      }
    }

    return res.status(200).json({ ok: true });

  } catch (error) {
    console.error("Erro no NEXORA Telegram:", error);

    return res.status(200).json({ ok: true });
  }
}
