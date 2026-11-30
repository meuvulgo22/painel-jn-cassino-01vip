
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
  getFirestore,
  collection,
  addDoc,
  getDocs,
  query,
  where,
  limit
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";


const firebaseConfig = {
  apiKey: "AIzaSyA8vhxyWyPosdtOa-diXmrl-5DDnkLb82Q",
  authDomain: "painel-anac-gb.firebaseapp.com",
  projectId: "painel-anac-gb",
  storageBucket: "painel-anac-gb.firebasestorage.app",
  messagingSenderId: "941890806312",
  appId: "1:941890806312:web:c4f861be9dc017d11a0b1d",
  measurementId: "G-1L4ESKJB2B"
};


const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

setPersistence(auth, browserLocalPersistence).catch(error => {
  console.error("Erro ao configurar persistência:", error);
});

const $ = id => document.getElementById(id);

const loginScreen = $("login");
const cadastroScreen = $("cadastro");
const painel = $("painel");
const workspace = $("workspace");

let usuarioAtual = null;
let processamentoAtual = 0;
let analiseAtual = null;
let historicoRealAviator = [];
let imagemHistoricoAviator = null;
let urlPreviewAviator = null;
let cooldownInterval = null;

const GENERATION_COOLDOWN_MS = 60 * 1000;

// REGISTRO DO SERVICE WORKER

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(error => {
      console.error("Falha ao registrar o aplicativo NEXORA:", error);
    });
  });
}

// NAVEGAÇÃO

function showScreen(screen) {
  loginScreen.hidden = screen !== "login";
  cadastroScreen.hidden = screen !== "cadastro";
  painel.hidden = screen !== "painel";
}

// LOGIN

$("linkCadastro").addEventListener("click", event => {
  event.preventDefault();
  $("erroCadastro").textContent = "";
  showScreen("cadastro");
});

$("linkLogin").addEventListener("click", event => {
  event.preventDefault();
  $("erroLogin").textContent = "";
  showScreen("login");
});

$("formLogin").addEventListener("submit", async event => {
  event.preventDefault();
  $("erroLogin").textContent = "";

  const email = $("emailLogin").value.trim();
  const senha = $("senhaLogin").value;

  if (!email || !senha) {
    $("erroLogin").textContent = "Informe seu e-mail e sua senha.";
    return;
  }

  const botao = $("formLogin").querySelector(
    'button[type="submit"], button:not([type])'
  );

  if (botao) {
    botao.disabled = true;
    botao.textContent = "ENTRANDO...";
  }

  try {
    await signInWithEmailAndPassword(auth, email, senha);
  } catch (error) {
    console.error("ERRO REAL NO LOGIN:", {
      code: error?.code,
      message: error?.message
    });

    $("erroLogin").textContent = traduzirErro(error);
  } finally {
    if (botao) {
      botao.disabled = false;
      botao.textContent = "ENTRAR";
    }
  }
});

$("formCadastro").addEventListener("submit", async event => {
  event.preventDefault();
  $("erroCadastro").textContent = "";

  const email = $("emailCadastro").value.trim();
  const senha = $("senhaCadastro").value;

  if (!email || !senha) {
    $("erroCadastro").textContent = "Informe seu e-mail e sua senha.";
    return;
  }

  try {
    await createUserWithEmailAndPassword(auth, email, senha);
    showScreen("painel");
  } catch (error) {
    console.error("ERRO REAL NO CADASTRO:", error);
    $("erroCadastro").textContent = traduzirErro(error);
  }
});

$("btnSair").addEventListener("click", async () => {
  try {
    await signOut(auth);
  } catch (error) {
    alert("Não foi possível sair: " + traduzirErro(error));
  }
});

onAuthStateChanged(auth, user => {
  usuarioAtual = user;
  processamentoAtual++;
  analiseAtual = null;
  showScreen(user ? "painel" : "login");
});

// TRADUÇÃO DOS ERROS DO FIREBASE

function traduzirErro(error) {
  console.error("ERRO REAL DO FIREBASE:", {
    code: error?.code,
    message: error?.message
  });

  const mensagens = {
    "auth/invalid-email": "O e-mail informado não é válido.",
    "auth/user-not-found": "Conta não encontrada.",
    "auth/wrong-password": "Senha incorreta.",
    "auth/invalid-credential": "E-mail ou senha incorretos.",
    "auth/email-already-in-use": "Este e-mail já possui cadastro.",
    "auth/weak-password": "A senha precisa ter pelo menos 6 caracteres.",
    "auth/too-many-requests": "Muitas tentativas. Aguarde e tente novamente.",
    "auth/network-request-failed": "Falha de conexão com o Firebase. Verifique sua internet.",
    "auth/unauthorized-domain": "Este domínio não está autorizado no Firebase.",
    "auth/operation-not-allowed": "O login por e-mail e senha está desativado no Firebase.",
    "auth/user-disabled": "Esta conta foi desativada.",
    "auth/invalid-api-key": "A chave de configuração do Firebase é inválida.",
    "auth/internal-error": "O Firebase apresentou um erro interno.",
    "auth/app-not-authorized": "Este aplicativo não está autorizado no Firebase.",
    "auth/requests-to-this-api-identitytoolkit-are-blocked": "As solicitações de autenticação estão bloqueadas no Firebase."
  };

  return mensagens[error?.code] ||
    `Erro no login (${error?.code || "desconhecido"}). ${error?.message || "Verifique o Firebase."}`;
}

// PRINT DO AVIATOR: ARMAZENAMENTO LOCAL

// Mantido o nome antigo para preservar os prints já salvos.
const PRINT_DB_NAME = "jn01vip-local-media";

function abrirBancoPrint() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      return reject(new Error("Armazenamento local indisponível neste navegador."));
    }

    const request = indexedDB.open(PRINT_DB_NAME, 1);

    request.onupgradeneeded = () => {
      const dbLocal = request.result;

      if (!dbLocal.objectStoreNames.contains("prints")) {
        dbLocal.createObjectStore("prints");
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => reject(
      request.error || new Error("Não foi possível abrir o armazenamento local.")
    );
  });
}

async function guardarPrintLocal(file) {
  const dbLocal = await abrirBancoPrint();

  await new Promise((resolve, reject) => {
    const tx = dbLocal.transaction("prints", "readwrite");

    tx.objectStore("prints").put({
      blob: file,
      name: file.name,
      type: file.type,
      savedAt: Date.now()
    }, "aviator-history");

    tx.oncomplete = resolve;

    tx.onerror = () => reject(
      tx.error || new Error("Falha ao guardar o print neste aparelho.")
    );
  });

  dbLocal.close();
}

async function recuperarPrintLocal() {
  const dbLocal = await abrirBancoPrint();

  const registro = await new Promise((resolve, reject) => {
    const req = dbLocal
      .transaction("prints", "readonly")
      .objectStore("prints")
      .get("aviator-history");

    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });

  dbLocal.close();

  if (!registro?.blob) return null;

  return new File(
    [registro.blob],
    registro.name || "historico-aviator.jpg",
    { type: registro.type || "image/jpeg" }
  );
}

async function apagarPrintLocal() {
  const dbLocal = await abrirBancoPrint();

  await new Promise((resolve, reject) => {
    const tx = dbLocal.transaction("prints", "readwrite");

    tx.objectStore("prints").delete("aviator-history");

    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });

  dbLocal.close();

  imagemHistoricoAviator = null;
  historicoRealAviator = [];

  if (urlPreviewAviator) {
    URL.revokeObjectURL(urlPreviewAviator);
  }

  urlPreviewAviator = null;
}

function exibirPreviewPrint(file) {
  const preview = $("aviatorImagePreview");

  if (!preview || !file) return;

  if (urlPreviewAviator) {
    URL.revokeObjectURL(urlPreviewAviator);
  }

  urlPreviewAviator = URL.createObjectURL(file);
  preview.src = urlPreviewAviator;
  preview.hidden = false;
  imagemHistoricoAviator = file;
}

async function restaurarPrintAviator() {
  try {
    const file = await recuperarPrintLocal();

    if (!file || !$("aviatorImagePreview")) return;

    exibirPreviewPrint(file);

    $("aviatorHistoryStatus").textContent =
      "Último print restaurado do armazenamento deste aparelho. Você pode ler novamente ou escolher outro.";
  } catch (error) {
    console.warn("Não foi possível restaurar o print salvo:", error);
  }
}

// MÓDULOS

const jogos = ["Tigre", "Touro", "Midas", "Aviator"];

function abrirModulo(nome) {
  if (!jogos.includes(nome)) return;

  processamentoAtual++;
  analiseAtual = null;

  const aviator = nome === "Aviator";

  workspace.innerHTML = `
    <div class="module-head">
      <h3>${nome.toUpperCase()}</h3>
      <span class="module-badge">NEXORA • IA</span>
    </div>

    <div class="terminal-window" aria-live="polite">
      <div class="terminal-line current" id="terminal1">
        MÓDULO ${nome.toUpperCase()} INICIALIZADO
      </div>
      <div class="terminal-line" id="terminal2">
        AGUARDANDO SOLICITAÇÃO
      </div>
      <div class="terminal-line" id="terminal3">
        SISTEMA PRONTO
      </div>
    </div>

    ${aviator ? `
    <section class="aviator-history-reader">
      <div class="history-card-head">
        <span class="history-card-icon">▧</span>
        <div>
          <strong>ARQUIVO DO HISTÓRICO</strong>
          <small>PRINT SALVO NESTE APARELHO</small>
        </div>
        <span class="history-live-dot"></span>
      </div>

      <p id="aviatorHistoryStatus">
        Selecione uma captura. A imagem ficará guardada neste aparelho para você voltar a usar.
      </p>

      <label class="upload-zone" for="aviatorHistoryImage">
        <span class="upload-symbol">＋</span>
        <b>ESCOLHER PRINT</b>
        <small>JPG · PNG · WEBP</small>
      </label>

      <input id="aviatorHistoryImage" type="file" accept="image/png,image/jpeg,image/webp">

      <figure class="stored-image-frame">
        <img id="aviatorImagePreview" alt="Prévia do print armazenado" hidden>
        <figcaption id="aviatorImageCaption">
          A prévia do print aparecerá aqui
        </figcaption>
      </figure>

      <div class="history-file-actions">
        <button class="run-button" id="btnLerHistorico" type="button">LER PRINT</button>
        <button class="clear-image-button" id="btnRemoverPrint" type="button">REMOVER</button>
      </div>

      <div id="aviatorHistoryResults" hidden></div>
    </section>
    ` : ""}

    <section class="generated-combination" id="generatedCombination" hidden>
      ${aviator ? `
      <div class="combination-heading">
        <div>
          <span class="combination-kicker">ALVO RECREATIVO</span>
          <h4>Multiplicador gerado</h4>
        </div>
        <span class="combination-state">GERADO</span>
      </div>

      <div id="aiAnalysis" class="ai-analysis"></div>
      ` : `
      <section class="pg-plan" id="pgPlan" hidden aria-live="polite">
        <div class="pg-plan-head">
          <span class="pg-kicker">DISTRIBUIÇÃO VARIÁVEL</span>
          <span class="pg-live"><i></i> GERADO</span>
        </div>
        <div class="pg-stats" id="pgStats"></div>
      </section>
      `}

      <div id="aviatorTarget" class="aviator-target" hidden>
        <span>MULTIPLICADOR SUGERIDO</span>
        <strong id="aviatorMultiplier">--.--x</strong>
      </div>

      <div class="feedback-area" id="feedbackArea" hidden>
        <p>Como foi o resultado dessa análise?</p>

        <div class="feedback-buttons">
          <button type="button" class="feedback-success" id="feedbackSuccess">
            ✓ DEU CERTO
          </button>

          <button type="button" class="feedback-failure" id="feedbackFailure">
            ✕ NÃO DEU CERTO
          </button>
        </div>

        <p class="feedback-status" id="feedbackStatus"></p>
      </div>
    </section>

    <div class="module-actions">
      <button class="run-button" id="btnProcessar" type="button">
        SOLICITAR ANÁLISE DA IA
      </button>

      <p class="module-status" id="moduleStatus">
        Módulo selecionado. Aguardando solicitação.
      </p>
    </div>
  `;

  $("btnProcessar").addEventListener("click", () => {
    processarModulo(nome);
  });

  atualizarContagemCooldown(nome);

  if (aviator) {
    $("btnLerHistorico").addEventListener("click", () => {
      lerHistoricoPorImagem(
        $("aviatorHistoryImage").files?.[0] || imagemHistoricoAviator,
        false
      );
    });

    $("aviatorHistoryImage").addEventListener("change", async event => {
      const file = event.target.files?.[0];

      if (!file) return;

      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        $("aviatorHistoryStatus").textContent =
          "Selecione um arquivo JPG, PNG ou WEBP.";
        return;
      }

      if (file.size > 8 * 1024 * 1024) {
        $("aviatorHistoryStatus").textContent =
          "O print deve ter no máximo 8 MB.";
        return;
      }

      exibirPreviewPrint(file);
      $("aviatorImageCaption").textContent = file.name;
      $("aviatorHistoryStatus").textContent =
        "Salvando print neste aparelho...";

      try {
        await guardarPrintLocal(file);

        $("aviatorHistoryStatus").textContent =
          "Print armazenado neste aparelho. Confira a imagem e toque em LER PRINT.";
      } catch (error) {
        $("aviatorHistoryStatus").textContent =
          "Prévia carregada, mas não foi possível guardar permanentemente: " + error.message;
      }
    });

    $("btnRemoverPrint").addEventListener("click", async () => {
      try {
        await apagarPrintLocal();

        const preview = $("aviatorImagePreview");

        if (preview) {
          preview.hidden = true;
          preview.removeAttribute("src");
        }

        if ($("aviatorImageCaption")) {
          $("aviatorImageCaption").textContent =
            "A prévia do print aparecerá aqui";
        }

        if ($("aviatorHistoryResults")) {
          $("aviatorHistoryResults").hidden = true;
        }

        if ($("aviatorHistoryImage")) {
          $("aviatorHistoryImage").value = "";
        }

        $("aviatorHistoryStatus").textContent =
          "Print removido do armazenamento deste aparelho.";
      } catch (error) {
        $("aviatorHistoryStatus").textContent =
          "Não foi possível remover o print: " + error.message;
      }
    });

    restaurarPrintAviator();
  }

  $("feedbackSuccess").addEventListener("click", () => {
    registrarFeedback(nome, "Deu certo");
  });

  $("feedbackFailure").addEventListener("click", () => {
    registrarFeedback(nome, "Não deu certo");
  });
}

// HISTÓRICO DO JOGO SELECIONADO

async function carregarFeedback(nome) {
  if (!usuarioAtual) {
    throw new Error("Faça login novamente.");
  }

  const referencia = collection(
    db,
    "users",
    usuarioAtual.uid,
    "gameFeedback"
  );

  const consulta = query(
    referencia,
    where("game", "==", nome),
    limit(50)
  );

  const resultado = await getDocs(consulta);

  return resultado.docs
    .map(documento => documento.data())
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 20)
    .map(item => ({
      outcome: item.outcome,
      multiplier: item.multiplier || null
    }));
}

// CONSULTA À IA

async function consultarIA(nome, feedback, historicoReal = []) {
  if (!usuarioAtual) {
    throw new Error("Sua sessão expirou. Entre novamente.");
  }

  const token = await usuarioAtual.getIdToken();

  const resposta = await fetch("/api/ai", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify({
      jogo: nome,
      feedback,
      historicoReal: nome === "Aviator" ? historicoReal : []
    })
  });

  let dados;

  try {
    dados = await resposta.json();
  } catch {
    throw new Error("Resposta inválida do servidor.");
  }

  if (!resposta.ok) {
    throw new Error(
      dados.error || "Não foi possível consultar a IA."
    );
  }

  if (nome === "Aviator") {
    const valor = Number(
      String(dados.multiplicador || "")
        .replace(/x/gi, "")
        .replace(",", ".")
    );

    if (!Number.isFinite(valor) || valor < 1.70 || valor > 10) {
      throw new Error("A IA retornou um multiplicador inválido.");
    }

    return {
      multiplicador: `${valor.toFixed(2)}x`,
      analise: dados.analise || "Alvo recreativo gerado."
    };
  }

  if (!dados.analise) {
    throw new Error("A IA não retornou uma análise.");
  }

  return {
    analise: dados.analise
  };
}

// LEITURA DO PRINT DO AVIATOR

function prepararImagemHistorico(file) {
  return new Promise((resolve, reject) => {
    if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      reject(new Error("Envie um print JPG, PNG ou WEBP."));
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      reject(new Error("O print deve ter no máximo 8 MB."));
      return;
    }

    const reader = new FileReader();

    reader.onerror = () => reject(
      new Error("Não foi possível abrir o print.")
    );

    reader.onload = () => {
      const img = new Image();

      img.onerror = () => reject(
        new Error("A imagem não é válida.")
      );

      img.onload = () => {
        const scale = Math.min(
          1,
          1600 / Math.max(img.width, img.height)
        );

        const canvas = document.createElement("canvas");

        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));

        canvas.getContext("2d").drawImage(
          img,
          0,
          0,
          canvas.width,
          canvas.height
        );

        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);

        if (dataUrl.length > 4_000_000) {
          reject(new Error(
            "O print ficou grande demais. Tente uma captura menor."
          ));
          return;
        }

        resolve(dataUrl);
      };

      img.src = reader.result;
    };

    reader.readAsDataURL(file);
  });
}

async function lerHistoricoPorImagem(file, automatico = false) {
  const button = $("btnLerHistorico");
  const status = $("aviatorHistoryStatus");
  const results = $("aviatorHistoryResults");

  if (!file) {
    if (status) {
      status.textContent = "Escolha ou compartilhe um print do histórico.";
    }
    return;
  }

  if (!usuarioAtual) {
    if (status) {
      status.textContent = "Entre na sua conta para analisar o print.";
    }
    return;
  }

  if (button) {
    button.disabled = true;
    button.textContent = "LENDO PRINT...";
  }

  if (status) {
    status.textContent =
      "Enviando o print para a IA identificar os multiplicadores...";
  }

  if (results) results.hidden = true;

  try {
    const imagem = await prepararImagemHistorico(file);
    const token = await usuarioAtual.getIdToken();

    const resposta = await fetch("/api/ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        action: "ler_historico",
        jogo: "Aviator",
        imagem
      })
    });

    let dados;

    try {
      dados = await resposta.json();
    } catch {
      throw new Error("O servidor retornou uma resposta inválida.");
    }

    if (!resposta.ok) {
      throw new Error(dados.error || "Não foi possível ler o print.");
    }

    if (!Array.isArray(dados.multiplicadores) || !dados.multiplicadores.length) {
      throw new Error(
        "Não encontrei multiplicadores legíveis. Tente um print mais nítido."
      );
    }

    historicoRealAviator = dados.multiplicadores.slice(0, 80);

    if (results) {
      results.textContent =
        `Multiplicadores identificados (${historicoRealAviator.length}): ${historicoRealAviator.join(" · ")}`;

      results.hidden = false;
    }

    if (status) {
      status.textContent = automatico
        ? "Print recebido. Histórico lido; iniciando a análise automaticamente..."
        : "Histórico lido. Ele será usado na próxima análise do Aviator.";
    }

    if (automatico) {
      await processarModulo("Aviator");
    }
  } catch (error) {
    console.error("Erro ao ler print do Aviator:", error);

    if (status) {
      status.textContent = error.message || "Falha ao ler o print.";
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "LER PRINT";
    }
  }
}

// PLANO VISUAL DOS JOGOS PG

// Mantidas as chaves antigas para preservar os dados locais.
function chaveCooldown(nome) {
  return `jn01vip:cooldown:${usuarioAtual?.uid || "visitante"}`;
}

function tempoRestanteCooldown(nome) {
  try {
    return Math.max(
      0,
      Number(localStorage.getItem(chaveCooldown(nome)) || 0) - Date.now()
    );
  } catch {
    return 0;
  }
}

function atualizarContagemCooldown(nome) {
  if (cooldownInterval) {
    window.clearInterval(cooldownInterval);
  }

  const button = $("btnProcessar");
  const status = $("moduleStatus");

  if (!button) return;

  const atualizar = () => {
    const restante = tempoRestanteCooldown(nome);

    if (restante > 0) {
      const segundos = Math.ceil(restante / 1000);
      const mm = String(Math.floor(segundos / 60)).padStart(2, "0");
      const ss = String(segundos % 60).padStart(2, "0");

      button.disabled = true;
      button.textContent = `AGUARDE ${mm}:${ss}`;

      if (
        status &&
        !status.textContent.includes("CONSULTANDO") &&
        !status.textContent.includes("Preparando")
      ) {
        status.textContent = `Nova análise disponível em ${mm}:${ss}.`;
      }

      return true;
    }

    if (cooldownInterval) {
      window.clearInterval(cooldownInterval);
    }

    cooldownInterval = null;
    button.disabled = false;
    button.textContent = "GERAR NOVA ANÁLISE";

    if (status) {
      status.textContent = "Você já pode solicitar uma nova análise.";
    }

    return false;
  };

  if (atualizar()) {
    cooldownInterval = window.setInterval(atualizar, 1000);
  }
}

function limparTextoResultado(texto, nome = "") {
  let conteudo = String(texto || "").replace(/\r/g, "");

  if (nome !== "Aviator") {
    conteudo = conteudo.split(/\n\s*\n/u).filter(bloco => {
      const b = bloco.toLocaleLowerCase("pt-BR");

      return !/(orienta[cç][aã]o|jogue apenas|dinheiro que|fonte de renda|entretenimento|aleatoriedade|feedbacks? recentes?|dos tr[eê]s feedbacks|n[aã]o representa|probabilidade de ganho|n[aã]o [eé] previs[aã]o|n[aã]o garante|plano visual|distribui[cç][aã]o turbo|trate o jogo)/iu.test(b);
    }).join("\n\n");

    conteudo = conteudo
      .split(/(?<=[.!?])\s+|\n+/u)
      .filter(trecho =>
        !/(orienta[cç][aã]o|jogue apenas|dinheiro que|fonte de renda|entretenimento|aleatoriedade|feedbacks? recentes?|dos tr[eê]s feedbacks|n[aã]o representa|probabilidade de ganho|n[aã]o [eé] previs[aã]o|n[aã]o garante|plano visual|trate o jogo)/iu.test(trecho)
      )
      .join(" ");
  }

  return conteudo.replace(/\s{2,}/g, " ").trim();
}

function gerarPlanoPG() {
  const chavePlano =
    `jn01vip:ultimo-plano:${usuarioAtual?.uid || "visitante"}`;

  let anterior = null;

  try {
    anterior = JSON.parse(localStorage.getItem(chavePlano) || "null");
  } catch {}

  const opcoes = [2, 3, 4, 5, 6, 7, 8]
    .filter(n => n !== anterior?.turbo);

  const turbo = opcoes[Math.floor(Math.random() * opcoes.length)];
  const normal = 10 - turbo;

  const sequencia = Array(turbo)
    .fill("TURBO")
    .concat(Array(normal).fill("NORMAL"));

  for (let i = sequencia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [sequencia[i], sequencia[j]] = [sequencia[j], sequencia[i]];
  }

  const stats = $("pgStats");
  const plan = $("pgPlan");

  try {
    localStorage.setItem(chavePlano, JSON.stringify({ turbo }));
  } catch {}

  if (!stats || !plan) {
    return { turbo, normal };
  }

  plan.querySelectorAll(
    "p, .pg-disclaimer, .pg-note, .pg-footnote"
  ).forEach(el => el.remove());

  stats.innerHTML = `
    <div class="pg-stat turbo-stat">
      <span>TURBO</span>
      <strong>${turbo}</strong>
      <small>${turbo * 10}%</small>
      <div class="pg-meter">
        <i style="width:${turbo * 10}%"></i>
      </div>
    </div>

    <div class="pg-stat normal-stat">
      <span>NORMAL</span>
      <strong>${normal}</strong>
      <small>${normal * 10}%</small>
      <div class="pg-meter">
        <i style="width:${normal * 10}%"></i>
      </div>
    </div>
  `;

  plan.hidden = false;

  return { turbo, normal, sequencia };
}

// PROCESSAR MÓDULO

async function processarModulo(nome) {
  const button = $("btnProcessar");
  const status = $("moduleStatus");

  if (!button || button.disabled) return;

  if (tempoRestanteCooldown(nome) > 0) {
    atualizarContagemCooldown(nome);
    return;
  }

  const meuProcessamento = ++processamentoAtual;

  try {
    localStorage.setItem(
      chaveCooldown(nome),
      String(Date.now() + GENERATION_COOLDOWN_MS)
    );
  } catch {}

  if ($("feedbackSuccess")) {
    $("feedbackSuccess").disabled = false;
  }

  if ($("feedbackFailure")) {
    $("feedbackFailure").disabled = false;
  }

  if ($("feedbackStatus")) {
    $("feedbackStatus").textContent = "";
  }

  button.disabled = true;
  button.textContent = "CONSULTANDO IA...";

  if ($("generatedCombination")) {
    $("generatedCombination").hidden = true;
  }

  if ($("feedbackArea")) {
    $("feedbackArea").hidden = true;
  }

  if ($("aiAnalysis")) {
    $("aiAnalysis").textContent = "";
  }

  if ($("aviatorTarget")) {
    $("aviatorTarget").hidden = true;
  }

  if ($("pgPlan")) {
    $("pgPlan").hidden = true;
  }

  if (status) {
    status.textContent = "Preparando análise...";
  }

  const passos = [
    `INICIALIZANDO ${nome.toUpperCase()}...`,
    "CONSULTANDO HISTÓRICO DE FEEDBACK...",
    "SOLICITANDO RESPOSTA À INTELIGÊNCIA ARTIFICIAL..."
  ];

  const ids = ["terminal1", "terminal2", "terminal3"];

  try {
    for (let i = 0; i < passos.length; i++) {
      if (meuProcessamento !== processamentoAtual) return;

      $(ids[i]).textContent = passos[i];

      if (status) {
        status.textContent = passos[i];
      }

      await new Promise(resolve => window.setTimeout(resolve, 350));
    }

    const feedback = await carregarFeedback(nome);

    if (meuProcessamento !== processamentoAtual) return;

    const resultado = await consultarIA(
      nome,
      feedback,
      nome === "Aviator" ? historicoRealAviator : []
    );

    if (meuProcessamento !== processamentoAtual) return;

    analiseAtual = {
      jogo: nome,
      multiplicador: resultado.multiplicador || null,
      analise: resultado.analise
    };

    if (nome === "Aviator") {
      $("aviatorMultiplier").textContent = resultado.multiplicador;
      $("aviatorTarget").hidden = false;

      if ($("aiAnalysis")) {
        $("aiAnalysis").textContent =
          limparTextoResultado(resultado.analise, nome);
      }
    } else {
      const plano = gerarPlanoPG();
      analiseAtual.distribuicao = plano;
    }

    if ($("generatedCombination")) {
      $("generatedCombination").hidden = false;
    }

    if ($("feedbackArea")) {
      $("feedbackArea").hidden = false;
    }

    $("terminal3").textContent = "RESPOSTA RECEBIDA DO SERVIDOR";

    if (status) {
      status.textContent =
        `Análise de ${nome} recebida. Você pode avaliar o resultado.`;
    }

    button.textContent = "GERAR NOVA ANÁLISE";

  } catch (error) {
    if (meuProcessamento !== processamentoAtual) return;

    console.error("Erro na análise:", error);

    if (status) {
      status.textContent = error.message ||
        "Não foi possível concluir a análise.";
    }

    $("terminal3").textContent = "ERRO NA CONSULTA DA IA";
    button.textContent = "TENTAR NOVAMENTE";

  } finally {
    if (meuProcessamento === processamentoAtual && button.isConnected) {
      atualizarContagemCooldown(nome);
    }
  }
}

// SALVAR FEEDBACK

async function registrarFeedback(nome, resultado) {
  const sucesso = $("feedbackSuccess");
  const falha = $("feedbackFailure");
  const status = $("feedbackStatus");

  if (!usuarioAtual || !analiseAtual || analiseAtual.jogo !== nome) {
    if (status) {
      status.textContent = "Solicite uma análise antes de avaliar.";
    }
    return;
  }

  sucesso.disabled = true;
  falha.disabled = true;

  if (status) {
    status.textContent = "Salvando feedback...";
  }

  try {
    const referencia = collection(
      db,
      "users",
      usuarioAtual.uid,
      "gameFeedback"
    );

    const registro = {
      game: nome,
      outcome: resultado,
      createdAt: Date.now()
    };

    if (nome === "Aviator") {
      registro.multiplier = analiseAtual.multiplicador;
    }

    await addDoc(referencia, registro);

    if (status) {
      status.textContent =
        `Feedback salvo: ${resultado}. ${
          nome === "Aviator"
            ? "Multiplicador: " + analiseAtual.multiplicador
            : ""
        }`;
    }

  } catch (error) {
    console.error("Erro ao salvar feedback:", error);

    if (status) {
      status.textContent =
        "Erro ao salvar. Verifique as regras do Firestore.";
    }

    sucesso.disabled = false;
    falha.disabled = false;
  }
}

// CLIQUES DOS MÓDULOS

document.querySelectorAll("[data-game]").forEach(button => {
  button.addEventListener("click", () => {
    abrirModulo(button.dataset.game);
  });
});

// ESTILOS NEXORA — PRETO E DOURADO

if (!document.getElementById("nexoraCombinationStyles")) {
  const style = document.createElement("style");
  style.id = "nexoraCombinationStyles";

  style.textContent = `
    .generated-combination {
      margin-top:18px;
      padding:17px;
      border:1px solid rgba(212,175,55,.30);
      border-radius:14px;
      background:
        radial-gradient(ellipse at top right,rgba(212,175,55,.09),transparent 55%),
        linear-gradient(145deg,#15130e,#080808 75%);
      box-shadow:0 12px 35px rgba(0,0,0,.32);
      animation:nexoraReveal .4s ease both;
    }

    .generated-combination[hidden],
    .aviator-target[hidden] {
      display:none!important;
    }

    .combination-heading {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:10px;
      margin-bottom:14px;
    }

    .combination-kicker {
      color:#b6a77b;
      font-size:9px;
      letter-spacing:2px;
    }

    .combination-heading h4 {
      margin-top:5px;
      color:#f5f0e3;
      font-size:16px;
      font-weight:700;
    }

    .combination-state {
      padding:6px 10px;
      border:1px solid rgba(212,175,55,.45);
      border-radius:30px;
      background:rgba(212,175,55,.08);
      color:#e4c66b;
      font-size:8px;
      font-weight:800;
      letter-spacing:1px;
    }

    .ai-analysis {
      padding:14px;
      border:1px solid rgba(212,175,55,.22);
      border-radius:10px;
      background:rgba(0,0,0,.42);
      color:#eee8d8;
      font-size:13px;
      line-height:1.7;
      white-space:pre-wrap;
      overflow-wrap:anywhere;
    }

    .aviator-target {
      margin-top:12px;
      padding:22px 12px;
      border:1px solid rgba(212,175,55,.42);
      border-radius:14px;
      background:
        radial-gradient(ellipse at center,rgba(212,175,55,.13),transparent 72%),
        linear-gradient(145deg,#17140d,#080808);
      box-shadow:inset 0 0 25px rgba(212,175,55,.04);
      text-align:center;
    }

    .aviator-target span,
    .aviator-target small {
      display:block;
      color:#b8ad91;
      font-size:10px;
      letter-spacing:1.5px;
    }

    .aviator-target strong {
      display:block;
      margin:12px 0;
      color:#e8c75d;
      font-size:clamp(42px,12vw,62px);
      font-weight:900;
      line-height:1;
      text-shadow:0 0 24px rgba(212,175,55,.22);
    }

    .combination-footnote {
      margin-top:12px;
      color:#a9a18e;
      font-size:10px;
      line-height:1.6;
    }

    .feedback-area {
      margin-top:17px;
      padding-top:14px;
      border-top:1px solid rgba(212,175,55,.2);
    }

    .feedback-area > p:first-child {
      margin-bottom:10px;
      color:#eee8d8;
      font-size:12px;
      font-weight:700;
    }

    .feedback-buttons {
      display:grid;
      grid-template-columns:1fr 1fr;
      gap:9px;
    }

    .feedback-buttons button {
      min-height:42px;
      padding:9px 7px;
      border-radius:9px;
      font-size:10px;
      font-weight:800;
      cursor:pointer;
      transition:transform .2s ease,filter .2s ease;
    }

    .feedback-buttons button:active {
      transform:scale(.97);
    }

    .feedback-success {
      border:1px solid rgba(212,175,55,.5);
      background:rgba(212,175,55,.12);
      color:#e8c75d;
    }

    .feedback-failure {
      border:1px solid rgba(180,160,120,.3);
      background:rgba(255,255,255,.04);
      color:#d2c8b1;
    }

    .feedback-buttons button:disabled {
      opacity:.65;
      cursor:default;
    }

    .feedback-status {
      margin-top:10px;
      color:#b8ad91;
      font-size:10px;
      line-height:1.5;
    }

    .aviator-history-reader {
      margin:16px 0;
      padding:15px;
      border:1px solid rgba(212,175,55,.28);
      border-radius:14px;
      background:
        radial-gradient(ellipse at top right,rgba(212,175,55,.07),transparent 60%),
        linear-gradient(145deg,#14120d,#080808);
      box-shadow:0 10px 28px rgba(0,0,0,.25);
    }

    .aviator-history-reader strong {
      display:block;
      color:#e8c75d;
      font-size:13px;
      letter-spacing:.6px;
    }

    .aviator-history-reader p,
    #aviatorHistoryResults {
      margin-top:9px;
      color:#b8b09c;
      font-size:11px;
      line-height:1.6;
      overflow-wrap:anywhere;
    }

    #aviatorHistoryImage {
      display:block;
      width:100%;
      margin:12px 0;
      color:#e5dfd0;
      font-size:11px;
    }

    #btnLerHistorico {
      width:100%;
    }

    #aviatorHistoryResults {
      padding:11px;
      border:1px solid rgba(212,175,55,.2);
      border-radius:9px;
      background:rgba(0,0,0,.35);
      color:#e8c75d;
    }

    @keyframes nexoraReveal {
      from {
        opacity:0;
        transform:translateY(10px);
      }
      to {
        opacity:1;
        transform:translateY(0);
      }
    }

    @media(max-width:360px) {
      .feedback-buttons {
        grid-template-columns:1fr;
      }
    }

    @media(prefers-reduced-motion:reduce) {
      .generated-combination {
        animation:none;
      }

      .feedback-buttons button {
        transition:none;
      }
    }
  `;

  document.head.appendChild(style);
}

console.log("NEXORA: módulos e IA carregados.");
