import { randomBytes, createHash } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { adminDb, adminAuth } from "./firebase-admin.js";

const BOT_USERNAME = "NexoraIA_OficialBot";
const TEMPO_EXPIRACAO_MS = 10 * 60 * 1000;

function gerarHash(codigo) {
  return createHash("sha256")
    .update(codigo)
    .digest("hex");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Método não permitido."
    });
  }

  try {
    const authorization = req.headers.authorization || "";
    const token = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!token) {
      return res.status(401).json({
        error: "Faça login na NEXORA novamente."
      });
    }

    const decoded = await adminAuth.verifyIdToken(token);
    const uid = decoded.uid;

    const codigo = randomBytes(4)
      .toString("hex")
      .toUpperCase();

    const codigoHash = gerarHash(codigo);

    const expiracao = Timestamp.fromMillis(
      Date.now() + TEMPO_EXPIRACAO_MS
    );

    await adminDb
      .collection("telegramLinkCodes")
      .doc(codigoHash)
      .set({
        uid,
        usado: false,
        criadoEm: Timestamp.now(),
        expiraEm: expiracao
      });

    return res.status(200).json({
      ok: true,
      codigo,
      bot: `https://t.me/${BOT_USERNAME}`,
      expiraEm: expiracao.toMillis()
    });

  } catch (error) {
    console.error("Erro ao gerar código Telegram:", error);

    return res.status(401).json({
      error: "Não foi possível gerar o código. Entre novamente na sua conta."
    });
  }
}