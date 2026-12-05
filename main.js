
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
  limit,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  Timestamp,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";


// CONFIGURAÇÃO FIREBASE

const firebaseConfig = {
  apiKey: "AIzaSyA8vhxyWyPosdtOa-diXmrl-5DDnkLb82Q",
  authDomain: "painel-anac-gb.firebaseapp.com",
  projectId: "painel-anac-gb",
  storageBucket: "painel-anac-gb.firebasestorage.app",
  messagingSenderId: "941890806312",
  appId: "1:941890806312:web:c4f861be9dc017d11a0b1d",
  measurementId: "G-1L4ESKJB2B"
};

const ADMIN_EMAIL = "gbx100k@gmail.com";
const VIP_DIAS = 30;
const VIP_MS = VIP_DIAS * 24 * 60 * 60 * 1000;

const LIMITE_FREE_DIARIO = 20;
let usoIAAtual = null;

// Tempo mínimo entre análises: 60 segundos.
const GENERATION_COOLDOWN_MS = 60 * 1000;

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
let perfilAtual = null;


// SERVICE WORKER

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


// PERFIL E ASSINATURA VIP

function usuarioEhAdmin(user = usuarioAtual) {
  return String(user?.email || "").toLowerCase() === ADMIN_EMAIL;
}

async function garantirPerfil(user) {
  if (!user) return null;

  const referencia = doc(db, "usuarios", user.uid);
  let resultado = await getDoc(referencia);

  if (!resultado.exists()) {
    const novoPerfil = {
      email: user.email || "",
      criadoEm: serverTimestamp()
    };

    try {
      await setDoc(referencia, novoPerfil);
    } catch (erroCriacao) {
      resultado = await getDoc(referencia);

      if (!resultado.exists()) {
        throw erroCriacao;
      }
    }

    resultado = await getDoc(referencia);

    if (!resultado.exists()) {
      throw new Error("Não foi possível criar o perfil do usuário.");
    }
  }

  const dados = resultado.data();
  const emailAtual = user.email || "";

  if ((dados.email || "") !== emailAtual) {
    await updateDoc(referencia, {
      email: emailAtual
    });

    dados.email = emailAtual;
  }

  return dados;
}

function converterData(valor) {
  if (!valor) return null;

  if (typeof valor.toDate === "function") {
    return valor.toDate();
  }

  if (typeof valor === "number") {
    return new Date(valor);
  }

  if (valor instanceof Date) {
    return valor;
  }

  return null;
}

function vipEstaAtivo(perfil) {
  if (!perfil?.vipAtivo) return false;

  const vencimento = converterData(perfil.vipExpiraEm);

  return Boolean(
    vencimento &&
    vencimento.getTime() > Date.now()
  );
}

function formatarData(valor) {
  const data = converterData(valor);

  if (!data || Number.isNaN(data.getTime())) {
    return "Não definido";
  }

  return data.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

function diasRestantes(valor) {
  const data = converterData(valor);

  if (!data) return 0;

  return Math.max(
    0,
    Math.ceil((data.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
  );
}

function prepararAreaConta() {
  if (!$("nexoraAccountStatus")) {
    const area = document.createElement("section");

    area.id = "nexoraAccountStatus";
    area.innerHTML = `
      <div class="nexora-account-top">
        <span class="nexora-account-label">SUA ASSINATURA</span>
        <span id="nexoraAccountBadge">FREE</span>
      </div>

      <strong id="nexoraAccountTitle">NEXORA FREE</strong>

      <p id="nexoraAccountDescription">
        Você está utilizando o acesso gratuito.
      </p>

      <div id="nexoraUsageStatus">
        Limite FREE: 20 consultas por dia.
      </div>

      <div class="nexora-telegram-area">
        <button id="btnVincularTelegram" type="button">
          🔗 VINCULAR TELEGRAM
        </button>

        <p id="telegramLinkStatus">
          Conecte seu Telegram à sua conta NEXORA.
        </p>
      </div>
    `;

    if (workspace?.parentElement) {
      workspace.parentElement.insertBefore(area, workspace);
    } else {
      painel.appendChild(area);
    }
  }

  const botaoTelegram = $("btnVincularTelegram");

  if (
    botaoTelegram &&
    !botaoTelegram.dataset.eventoConfigurado
  ) {
    botaoTelegram.dataset.eventoConfigurado = "true";

    botaoTelegram.addEventListener("click", gerarCodigoTelegram);
  }
}


// VINCULAÇÃO DO TELEGRAM

async function gerarCodigoTelegram() {
  const botao = $("btnVincularTelegram");
  const status = $("telegramLinkStatus");

  if (!usuarioAtual) {
    if (status) {
      status.textContent = "Entre na sua conta NEXORA primeiro.";
    }
    return;
  }

  if (botao) {
    botao.disabled = true;
    botao.textContent = "GERANDO CÓDIGO...";
  }

  if (status) {
    status.textContent = "Gerando seu código de vinculação...";
  }

  try {
    const token = await usuarioAtual.getIdToken();

    const resposta = await fetch("/api/telegram-link", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({})
    });

    let dados;

    try {
      dados = await resposta.json();
    } catch {
      throw new Error("Resposta inválida do servidor.");
    }

    if (!resposta.ok || !dados.ok) {
      throw new Error(
        dados.error || "Não foi possível gerar o código."
      );
    }

    if (status) {
      status.replaceChildren();

      const texto = document.createElement("span");
      texto.textContent = "SEU CÓDIGO DE VINCULAÇÃO:";

      const codigo = document.createElement("strong");
      codigo.textContent = dados.codigo;

      const instrucoes = document.createElement("p");
      instrucoes.textContent =
        `Abra o bot NEXORA e envie: /vincular ${dados.codigo}`;

      const validade = document.createElement("small");
      validade.textContent =
        "Este código expira em 10 minutos e só pode ser usado uma vez.";

      const link = document.createElement("a");
      link.href = dados.bot;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "ABRIR NEXORA ASSISTANT";

      status.append(
        texto,
        codigo,
        instrucoes,
        validade,
        link
      );
    }

    if (botao) {
      botao.textContent = "GERAR NOVO CÓDIGO";
    }

  } catch (error) {
    console.error("Erro na vinculação Telegram:", error);

    if (status) {
      status.textContent =
        error.message || "Erro ao gerar código.";
    }

    if (botao) {
      botao.textContent = "TENTAR NOVAMENTE";
    }

  } finally {
    if (botao) {
      botao.disabled = false;
    }
  }
}


// CONTADOR FREE E CONTROLE FREE/VIP

function atualizarUsoIA(dados = {}) {
  if (!dados || typeof dados !== "object") return;

  if (
    dados.plano !== undefined ||
    dados.consultasRestantes !== undefined ||
    dados.limiteDiario !== undefined ||
    dados.limiteAtingido !== undefined
  ) {
    usoIAAtual = {
      plano: String(dados.plano || usoIAAtual?.plano || "FREE").toUpperCase(),
      consultasRestantes:
        Number.isFinite(Number(dados.consultasRestantes))
          ? Number(dados.consultasRestantes)
          : usoIAAtual?.consultasRestantes,
      limiteDiario:
        Number.isFinite(Number(dados.limiteDiario))
          ? Number(dados.limiteDiario)
          : LIMITE_FREE_DIARIO,
      limiteAtingido: Boolean(dados.limiteAtingido)
    };
  }

  exibirUsoIA();
}

function exibirUsoIA() {
  const elemento = $("nexoraUsageStatus");

  if (!elemento) return;

  const vip = vipEstaAtivo(perfilAtual);

  if (vip || usoIAAtual?.plano === "VIP") {
    elemento.textContent =
      "NEXORA VIP: consultas ilimitadas, sem consumir o limite FREE.";

    elemento.dataset.plan = "vip";
    return;
  }

  const restante = usoIAAtual?.consultasRestantes;

  if (Number.isFinite(restante)) {
    const limite = usoIAAtual.limiteDiario || LIMITE_FREE_DIARIO;

    elemento.textContent = usoIAAtual.limiteAtingido || restante <= 0
      ? "Limite diário atingido: 0/20 consultas restantes. Tente novamente amanhã ou assine o VIP."
      : `Consultas FREE hoje: ${restante}/${limite} restantes.`;

    elemento.dataset.plan = "free";
    return;
  }

  elemento.textContent =
    "NEXORA FREE: 20 consultas por dia. O saldo será atualizado após sua primeira consulta.";

  elemento.dataset.plan = "free";
}

function atualizarVisibilidadeVIP(perfil) {
  const ativo = vipEstaAtivo(perfil);
  const admin = usuarioEhAdmin();

  const apresentacao = $("vipSection");
  const areaVip = $("vipActiveSection");
  const expiracao = $("vipExpirationInfo");

  if (admin) {
    if (apresentacao) apresentacao.hidden = true;
    if (areaVip) areaVip.hidden = true;
    return;
  }

  if (apresentacao) {
    apresentacao.hidden = ativo;
  }

  if (areaVip) {
    areaVip.hidden = !ativo;
  }

  if (ativo && expiracao) {
    const dias = diasRestantes(perfil.vipExpiraEm);

    expiracao.textContent =
      `Sua assinatura vence em ${formatarData(perfil.vipExpiraEm)}. Dias restantes: ${dias}.`;
  }

  const identificacao = document.querySelector(".topbar h1 span");

  if (identificacao) {
    identificacao.textContent = ativo ? "VIP" : "FREE";
  }
}

function atualizarAreaConta(perfil) {
  prepararAreaConta();

  const ativo = vipEstaAtivo(perfil);
  const badge = $("nexoraAccountBadge");
  const titulo = $("nexoraAccountTitle");
  const descricao = $("nexoraAccountDescription");

  atualizarVisibilidadeVIP(perfil);

  if (!badge || !titulo || !descricao) return;

  if (usuarioEhAdmin()) {
    badge.textContent = "ADMIN";
    titulo.textContent = "NEXORA ADMINISTRADOR";
    descricao.textContent = "Conta administrativa autorizada.";
    exibirUsoIA();
    return;
  }

  if (ativo) {
    const dias = diasRestantes(perfil.vipExpiraEm);

    badge.textContent = "VIP ATIVO";
    titulo.textContent = "NEXORA VIP";
    descricao.textContent =
      `Sua assinatura vence em ${formatarData(perfil.vipExpiraEm)}. Dias restantes: ${dias}.`;
  } else {
    badge.textContent = "FREE";
    titulo.textContent = "NEXORA FREE";

    if (perfil?.vipAtivo) {
      descricao.textContent =
        "Sua assinatura VIP expirou. Entre em contato para renovar.";
    } else {
      descricao.textContent =
        "Você está utilizando o acesso gratuito. Conheça o NEXORA VIP.";
    }
  }

  exibirUsoIA();
}


// PAINEL ADMINISTRATIVO

function prepararPainelAdmin() {
  if ($("adminPanel")) return;

  const section = document.createElement("section");

  section.id = "adminPanel";
  section.hidden = true;

  section.innerHTML = `
    <div class="nexora-admin-heading">
      <div>
        <span class="nexora-admin-kicker">ÁREA RESTRITA</span>
        <h2>PAINEL ADMINISTRATIVO</h2>
        <p>Gerenciamento de clientes e assinaturas NEXORA VIP.</p>
      </div>
      <span class="nexora-admin-badge">ADMIN</span>
    </div>

    <div class="nexora-admin-stats">
      <div>
        <small>CLIENTES</small>
        <strong id="adminTotalClientes">0</strong>
      </div>
      <div>
        <small>VIP ATIVOS</small>
        <strong id="adminTotalVip">0</strong>
      </div>
      <div>
        <small>VIP EXPIRADOS</small>
        <strong id="adminTotalExpirados">0</strong>
      </div>
    </div>

    <div class="nexora-admin-actions">
      <button id="adminAtualizar" type="button">ATUALIZAR CLIENTES</button>
    </div>

    <p id="adminStatus" role="status">
      Carregando painel administrativo...
    </p>

    <div id="adminClientes"></div>
  `;

  if (workspace?.parentElement) {
    workspace.parentElement.insertBefore(section, workspace);
  } else {
    painel.appendChild(section);
  }

  $("adminAtualizar").addEventListener("click", carregarClientesAdmin);
}

function mostrarStatusAdmin(mensagem) {
  const elemento = $("adminStatus");

  if (elemento) {
    elemento.textContent = mensagem;
  }
}

function criarCardCliente(cliente) {
  const ativo = vipEstaAtivo(cliente);
  const vencimento = converterData(cliente.vipExpiraEm);

  const expirado = Boolean(
    cliente.vipAtivo &&
    vencimento &&
    vencimento.getTime() <= Date.now()
  );

  const card = document.createElement("article");
  card.className = "nexora-client-card";

  const informacoes = document.createElement("div");
  informacoes.className = "nexora-client-info";

  const email = document.createElement("strong");
  email.textContent = cliente.email || "E-mail não disponível";

  const uid = document.createElement("small");
  uid.textContent = `UID: ${cliente.uid}`;

  const estado = document.createElement("span");
  estado.className = "nexora-client-status";
  estado.textContent = ativo
    ? "VIP ATIVO"
    : expirado
      ? "VIP EXPIRADO"
      : "FREE";

  const data = document.createElement("p");
  data.textContent =
    `Cadastro: ${formatarData(cliente.criadoEm)} | Vencimento: ${formatarData(cliente.vipExpiraEm)}`;

  informacoes.append(email, uid, estado, data);

  const botoes = document.createElement("div");
  botoes.className = "nexora-client-buttons";

  const ativar = document.createElement("button");
  ativar.type = "button";
  ativar.textContent = ativo ? "RENOVAR +30 DIAS" : "ATIVAR VIP 30 DIAS";
  ativar.addEventListener("click", () => ativarVipAdmin(cliente));

  const desativar = document.createElement("button");
  desativar.type = "button";
  desativar.textContent = "DESATIVAR VIP";
  desativar.disabled = !cliente.vipAtivo;
  desativar.addEventListener("click", () => desativarVipAdmin(cliente));

  botoes.append(ativar, desativar);
  card.append(informacoes, botoes);

  return card;
}

async function carregarClientesAdmin() {
  if (!usuarioEhAdmin()) {
    mostrarStatusAdmin("Acesso não autorizado.");
    return;
  }

  const lista = $("adminClientes");

  if (!lista) return;

  mostrarStatusAdmin("Consultando clientes...");
  lista.replaceChildren();

  try {
    const resultado = await getDocs(collection(db, "usuarios"));

    const clientes = resultado.docs.map(item => ({
      uid: item.id,
      ...item.data()
    }));

    clientes.sort((a, b) => {
      const dataA = converterData(a.criadoEm)?.getTime() || 0;
      const dataB = converterData(b.criadoEm)?.getTime() || 0;

      return dataB - dataA;
    });

    const ativos = clientes.filter(vipEstaAtivo).length;

    const expirados = clientes.filter(cliente => {
      const vencimento = converterData(cliente.vipExpiraEm);

      return Boolean(
        cliente.vipAtivo &&
        vencimento &&
        vencimento.getTime() <= Date.now()
      );
    }).length;

    $("adminTotalClientes").textContent = clientes.length;
    $("adminTotalVip").textContent = ativos;
    $("adminTotalExpirados").textContent = expirados;

    if (!clientes.length) {
      mostrarStatusAdmin("Nenhum cliente cadastrado ainda.");
      return;
    }

    clientes.forEach(cliente => {
      lista.appendChild(criarCardCliente(cliente));
    });

    mostrarStatusAdmin(`${clientes.length} cliente(s) encontrado(s).`);

  } catch (error) {
    console.error("Erro ao carregar clientes:", error);

    mostrarStatusAdmin(
      "Não foi possível consultar os clientes. Confira as regras do Firestore."
    );
  }
}


// ATIVAR VIP

async function ativarVipAdmin(cliente) {
  if (!usuarioEhAdmin()) {
    alert("Acesso não autorizado.");
    return;
  }

  const referencia = doc(db, "usuarios", cliente.uid);

  try {
    const atual = await getDoc(referencia);

    if (!atual.exists()) {
      throw new Error("Perfil do cliente não encontrado.");
    }

    const dados = atual.data();
    const vencimentoAtual = converterData(dados.vipExpiraEm);

    const inicio = Math.max(
      Date.now(),
      vencimentoAtual?.getTime() || 0
    );

    const novoVencimento = Timestamp.fromMillis(inicio + VIP_MS);

    await updateDoc(referencia, {
      vipAtivo: true,
      vipExpiraEm: novoVencimento,
      vipAtualizadoEm: serverTimestamp(),
      vipAtualizadoPor: usuarioAtual.email
    });

    alert(
      "NEXORA VIP ativado com sucesso!\n\n" +
      `Cliente: ${dados.email || cliente.uid}\n` +
      `Vencimento: ${formatarData(novoVencimento)}`
    );

    await carregarClientesAdmin();

    if (usuarioAtual.uid === cliente.uid) {
      perfilAtual = {
        ...dados,
        vipAtivo: true,
        vipExpiraEm: novoVencimento
      };

      atualizarAreaConta(perfilAtual);
    }

  } catch (error) {
    console.error("Erro ao ativar VIP:", error);

    alert(
      "Não foi possível ativar o VIP.\n" +
      "Confira as regras do Firestore.\n\n" +
      (error.message || "")
    );
  }
}


// DESATIVAR VIP

async function desativarVipAdmin(cliente) {
  if (!usuarioEhAdmin()) {
    alert("Acesso não autorizado.");
    return;
  }

  const confirmar = window.confirm(
    `Deseja realmente desativar o VIP de ${cliente.email || cliente.uid}?`
  );

  if (!confirmar) return;

  try {
    await updateDoc(doc(db, "usuarios", cliente.uid), {
      vipAtivo: false,
      vipAtualizadoEm: serverTimestamp(),
      vipAtualizadoPor: usuarioAtual.email
    });

    alert("Assinatura VIP desativada.");

    await carregarClientesAdmin();

    if (usuarioAtual.uid === cliente.uid) {
      perfilAtual = {
        ...perfilAtual,
        vipAtivo: false
      };

      atualizarAreaConta(perfilAtual);
    }

  } catch (error) {
    console.error("Erro ao desativar VIP:", error);

    alert(
      "Não foi possível desativar o VIP. Confira as regras do Firestore."
    );
  }
}


// ATUALIZAÇÃO DA CONTA

async function atualizarPainelConta(user) {
  prepararAreaConta();
  prepararPainelAdmin();

  const admin = usuarioEhAdmin(user);

  $("adminPanel").hidden = !admin;

  try {
    perfilAtual = await garantirPerfil(user);

    atualizarAreaConta(perfilAtual);

    if (admin) {
      await carregarClientesAdmin();
    }
  } catch (error) {
    console.error("Erro ao carregar perfil:", error);

    if ($("nexoraAccountDescription")) {
      $("nexoraAccountDescription").textContent =
        "Não foi possível carregar os dados da assinatura. Confira o Firestore.";
    }

    if (admin) {
      mostrarStatusAdmin(
        "Falha ao acessar os clientes. Verifique as regras do Firestore."
      );
    }
  }
}


// LOGIN E CADASTRO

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
    const credencial = await createUserWithEmailAndPassword(
      auth,
      email,
      senha
    );

    await garantirPerfil(credencial.user);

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

onAuthStateChanged(auth, async user => {
  usuarioAtual = user;
  processamentoAtual++;
  analiseAtual = null;
  perfilAtual = null;
  usoIAAtual = null;

  if (cooldownInterval) {
    window.clearInterval(cooldownInterval);
    cooldownInterval = null;
  }

  showScreen(user ? "painel" : "login");

  if (user) {
    await atualizarPainelConta(user);
  } else {
    const adminPanel = $("adminPanel");

    if (adminPanel) {
      adminPanel.hidden = true;
    }
  }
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

const PRINT_DB_NAME = "jn01vip-local-media";

function abrirBancoPrint() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      return reject(
        new Error("Armazenamento local indisponível neste navegador.")
      );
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
      request.error ||
      new Error("Não foi possível abrir o armazenamento local.")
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
      tx.error ||
      new Error("Falha ao guardar o print neste aparelho.")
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

      <input
        id="aviatorHistoryImage"
        type="file"
        accept="image/png,image/jpeg,image/webp"
      >

      <figure class="stored-image-frame">
        <img id="aviatorImagePreview" alt="Prévia do print armazenado" hidden>
        <figcaption id="aviatorImageCaption">
          A prévia do print aparecerá aqui
        </figcaption>
      </figure>

      <div class="history-file-actions">
        <button class="run-button" id="btnLerHistorico" type="button">
          LER PRINT
        </button>
        <button class="clear-image-button" id="btnRemoverPrint" type="button">
          REMOVER
        </button>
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
          "Prévia carregada, mas não foi possível guardar permanentemente: " +
          error.message;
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


// HISTÓRICO DE FEEDBACK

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

  atualizarUsoIA(dados);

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

    atualizarUsoIA(dados);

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
    #nexoraAccountStatus {
      margin:16px 0;
      padding:16px;
      border:1px solid rgba(212,175,55,.35);
      border-radius:14px;
      background:linear-gradient(145deg,#17140d,#080808);
      color:#eee8d8;
      box-shadow:0 10px 28px rgba(0,0,0,.25);
    }

    .nexora-account-top {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:10px;
      margin-bottom:10px;
    }

    .nexora-account-label,
    .nexora-admin-kicker {
      color:#b8ad91;
      font-size:9px;
      letter-spacing:2px;
      font-weight:800;
    }

    #nexoraAccountBadge {
      padding:6px 10px;
      border:1px solid rgba(212,175,55,.45);
      border-radius:30px;
      background:rgba(212,175,55,.1);
      color:#e8c75d;
      font-size:9px;
      font-weight:900;
      letter-spacing:1px;
    }

    #nexoraAccountTitle {
      display:block;
      color:#e8c75d;
      font-size:17px;
      font-weight:900;
      letter-spacing:.7px;
    }

    #nexoraAccountDescription {
      margin:7px 0 0;
      color:#b8b09c;
      font-size:11px;
      line-height:1.6;
    }

    #nexoraUsageStatus {
      margin-top:12px;
      padding:10px 11px;
      border:1px solid rgba(212,175,55,.25);
      border-radius:9px;
      background:rgba(0,0,0,.35);
      color:#e8c75d;
      font-size:10px;
      font-weight:700;
      line-height:1.6;
    }

    #nexoraUsageStatus[data-plan="vip"] {
      border-color:rgba(212,175,55,.5);
      background:rgba(212,175,55,.09);
      color:#f0d77d;
    }

    #nexoraUsageStatus[data-plan="free"] {
      color:#d6c99f;
    }

    .nexora-telegram-area {
      margin-top:14px;
      padding:13px;
      border:1px solid rgba(212,175,55,.25);
      border-radius:10px;
      background:rgba(0,0,0,.35);
    }

    #btnVincularTelegram {
      width:100%;
      min-height:43px;
      padding:10px;
      border:1px solid rgba(212,175,55,.55);
      border-radius:8px;
      background:linear-gradient(135deg,#30250d,#171108);
      color:#e8c75d;
      font-size:10px;
      font-weight:900;
      letter-spacing:1px;
      cursor:pointer;
    }

    #btnVincularTelegram:disabled {
      opacity:.6;
      cursor:wait;
    }

    #telegramLinkStatus {
      margin-top:10px;
      color:#c7bd9f;
      font-size:11px;
      line-height:1.7;
      overflow-wrap:anywhere;
    }

    #telegramLinkStatus strong {
      display:block;
      margin:8px 0;
      color:#e8c75d;
      font-size:23px;
      letter-spacing:4px;
    }

    #telegramLinkStatus a {
      display:inline-block;
      margin-top:10px;
      color:#e8c75d;
      font-weight:900;
      text-decoration:none;
    }

    #adminPanel {
      margin:18px 0;
      padding:16px;
      border:1px solid rgba(212,175,55,.42);
      border-radius:15px;
      background:
        radial-gradient(ellipse at top right,rgba(212,175,55,.09),transparent 60%),
        linear-gradient(145deg,#17140d,#080808);
      color:#eee8d8;
      box-shadow:0 12px 35px rgba(0,0,0,.3);
    }

    #adminPanel[hidden] {
      display:none!important;
    }

    .nexora-admin-heading {
      display:flex;
      justify-content:space-between;
      align-items:flex-start;
      gap:12px;
    }

    .nexora-admin-heading h2 {
      margin:7px 0;
      color:#e8c75d;
      font-size:17px;
    }

    .nexora-admin-heading p {
      color:#b8b09c;
      font-size:11px;
      line-height:1.5;
    }

    .nexora-admin-badge {
      padding:6px 9px;
      border:1px solid rgba(212,175,55,.5);
      border-radius:20px;
      color:#e8c75d;
      font-size:9px;
      font-weight:900;
    }

    .nexora-admin-stats {
      display:grid;
      grid-template-columns:repeat(3,minmax(0,1fr));
      gap:8px;
      margin:16px 0;
    }

    .nexora-admin-stats > div {
      padding:12px 8px;
      border:1px solid rgba(212,175,55,.2);
      border-radius:10px;
      background:rgba(0,0,0,.35);
      text-align:center;
    }

    .nexora-admin-stats small {
      display:block;
      color:#b8ad91;
      font-size:8px;
      letter-spacing:.7px;
    }

    .nexora-admin-stats strong {
      display:block;
      margin-top:7px;
      color:#e8c75d;
      font-size:22px;
    }

    .nexora-admin-actions {
      margin:12px 0;
    }

    .nexora-admin-actions button,
    .nexora-client-buttons button {
      min-height:39px;
      padding:9px 12px;
      border:1px solid rgba(212,175,55,.45);
      border-radius:8px;
      background:rgba(212,175,55,.1);
      color:#e8c75d;
      font-size:9px;
      font-weight:900;
      letter-spacing:.5px;
      cursor:pointer;
    }

    #adminStatus {
      margin:12px 0;
      color:#b8b09c;
      font-size:11px;
      line-height:1.5;
    }

    .nexora-client-card {
      margin-top:11px;
      padding:13px;
      border:1px solid rgba(212,175,55,.2);
      border-radius:11px;
      background:rgba(0,0,0,.4);
    }

    .nexora-client-info strong {
      display:block;
      color:#f1e8d0;
      font-size:12px;
      overflow-wrap:anywhere;
    }

    .nexora-client-info small {
      display:block;
      margin-top:5px;
      color:#817966;
      font-size:9px;
      overflow-wrap:anywhere;
    }

    .nexora-client-status {
      display:inline-block;
      margin-top:9px;
      padding:5px 8px;
      border:1px solid rgba(212,175,55,.35);
      border-radius:20px;
      color:#e8c75d;
      font-size:8px;
      font-weight:900;
    }

    .nexora-client-info p {
      margin-top:8px;
      color:#b8b09c;
      font-size:10px;
      line-height:1.5;
    }

    .nexora-client-buttons {
      display:grid;
      grid-template-columns:1fr 1fr;
      gap:8px;
      margin-top:12px;
    }

    .nexora-client-buttons button:disabled {
      opacity:.4;
      cursor:not-allowed;
    }

    .nexora-client-buttons button:last-child {
      border-color:rgba(180,130,90,.35);
      background:rgba(180,130,90,.08);
      color:#c7a58a;
    }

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
      .feedback-buttons,
      .nexora-client-buttons {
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

console.log("NEXORA: módulos, IA, painel administrativo e Telegram carregados.");
