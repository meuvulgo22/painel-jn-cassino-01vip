import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

let app;

function obterCredenciais() {
  const valor = process.env.FIREBASE_SERVICE_ACCOUNT;

  if (!valor) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT não configurada.");
  }

  const credenciais = JSON.parse(valor);

  if (credenciais.private_key) {
    credenciais.private_key =
      credenciais.private_key.replace(/\\n/g, "\n");
  }

  return credenciais;
}

if (getApps().length) {
  app = getApps()[0];
} else {
  app = initializeApp({
    credential: cert(obterCredenciais())
  });
}

export const adminDb = getFirestore(app);
export const adminAuth = getAuth(app);