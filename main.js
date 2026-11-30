import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, setPersistence, browserLocalPersistence, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, addDoc, getDocs, query, where, limit } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCuPyJWr0aDNQ7vUiQ2JxzqNpBxZXozoQg",
  authDomain: "painel-anac-gb.firebaseapp.com",
  projectId: "painel-anac-gb",
  storageBucket: "painel-anac-gb.appspot.com",
  messagingSenderId: "941890806312",
  appId: "1:941890806312:web:323f01daf1f9ddcf1a0b1d",
  measurementId: "G-HG4KDJBP3G"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(console.error);
const $ = id => document.getElementById(id);
const workspace = $("workspace");
let usuarioAtual = null;
let processamentoAtual = 0;
let analiseAtual = null;
let historicoRealAviator = [];
let estatisticasAviator = null;

function showScreen(screen) {
  $("login").hidden = screen !== "login";
  $("cadastro").hidden = screen !== "cadastro";
  $("painel").hidden = screen !== "painel";
}
function traduzirErro(error) {
  const mensagens = {
    "auth/invalid-email":"E-mail inválido.", "auth/user-not-found":"Conta não encontrada.",
    "auth/wrong-password":"Senha incorreta.", "auth/invalid-credential":"E-mail ou senha incorretos.",
    "auth/email-already-in-use":"Este e-mail já possui cadastro.", "auth/weak-password":"A senha precisa ter pelo menos 6 caracteres.",
    "auth/too-many-requests":"Muitas tentativas. Aguarde e tente novamente."
  };
  return mensagens[error.code] || "Não foi possível concluir. Verifique a conexão.";
}
$("linkCadastro").addEventListener("click", e => { e.preventDefault(); $("erroCadastro").textContent=""; showScreen("cadastro"); });
$("linkLogin").addEventListener("click", e => { e.preventDefault(); $("erroLogin").textContent=""; showScreen("login"); });
$("formLogin").addEventListener("submit", async e => {
  e.preventDefault(); $("erroLogin").textContent="";
  const btn=e.submitter; if(btn) btn.disabled=true;
  try { await signInWithEmailAndPassword(auth,$("emailLogin").value.trim(),$("senhaLogin").value); }
  catch(err){ $("erroLogin").textContent=traduzirErro(err); }
  finally { if(btn) btn.disabled=false; }
});
$("formCadastro").addEventListener("submit", async e => {
  e.preventDefault(); $("erroCadastro").textContent="";
  const btn=e.submitter; if(btn) btn.disabled=true;
  try { await createUserWithEmailAndPassword(auth,$("emailCadastro").value.trim(),$("senhaCadastro").value); }
  catch(err){ $("erroCadastro").textContent=traduzirErro(err); }
  finally { if(btn) btn.disabled=false; }
});
$("btnSair").addEventListener("click", () => signOut(auth).catch(err=>alert("Não foi possível sair: "+traduzirErro(err))));
onAuthStateChanged(auth,user=>{ usuarioAtual=user; processamentoAtual++; analiseAtual=null; showScreen(user?"painel":"login"); });

const jogos=["Tigre","Touro","Midas","Aviator"];
function abrirModulo(nome) {
  if(!jogos.includes(nome)) return;
  processamentoAtual++; analiseAtual=null; historicoRealAviator=[]; estatisticasAviator=null;
  const aviator=nome==="Aviator";
  workspace.innerHTML=`
    <div class="module-head"><div><span class="eyebrow">ÁREA DE ANÁLISE</span><h3>${nome.toUpperCase()}</h3></div><span class="module-badge"><i></i> IA CONECTADA</span></div>
    <div class="terminal-window"><div class="terminal-top"><span></span><span></span><span></span><small>JN CORE / ${nome.toUpperCase()}</small></div>
      <div class="terminal-line current" id="terminal1">MÓDULO ${nome.toUpperCase()} INICIALIZADO</div><div class="terminal-line" id="terminal2">AGUARDANDO SOLICITAÇÃO</div><div class="terminal-line" id="terminal3">SISTEMA PRONTO</div></div>
    ${aviator?`<section class="aviator-history-reader"><div class="reader-title"><span class="reader-icon">◉</span><div><strong>LEITURA DO HISTÓRICO</strong><small>Envie uma captura nítida do histórico do Aviator</small></div></div>
      <label class="upload-zone" for="aviatorHistoryImage"><span class="upload-symbol">＋</span><strong>Selecionar print</strong><small>JPG, PNG ou WEBP • até 8 MB</small><input id="aviatorHistoryImage" type="file" accept="image/png,image/jpeg,image/webp"></label>
      <button class="run-button secondary-run" id="btnLerHistorico" type="button">LER PRINT E CALCULAR ESTATÍSTICAS</button><p id="aviatorHistoryStatus" class="module-status">Nenhum print analisado.</p><div id="aviatorHistoryResults" class="history-results" hidden></div></section>`:""}
    <section class="generated-combination" id="generatedCombination" hidden>
      <div class="combination-heading"><div><span class="combination-kicker">${aviator?"LEITURA ESTATÍSTICA":"DISTRIBUIÇÃO DA SUGESTÃO"}</span><h4>${aviator?"Resumo do histórico":"Sugestão do módulo "+nome}</h4></div><span class="combination-state">CONCLUÍDO</span></div>
      ${aviator?`<div id="aviatorStats" class="stats-grid"></div><div id="aviatorValues" class="ai-analysis compact-values"></div><div id="aviatorTarget" class="aviator-target" hidden><span>ALVO RECREATIVO GERADO</span><strong id="aviatorMultiplier">--.--x</strong><small>Não é previsão nem garantia de resultado.</small></div>`:`<div id="pgDistribution" class="pg-distribution"></div>`}
      <div id="aiAnalysis" class="ai-analysis"></div><p class="combination-footnote" id="combinationFootnote"></p>
      <div class="feedback-area" id="feedbackArea" hidden><p>Como foi o resultado dessa sugestão?</p><div class="feedback-buttons"><button class="feedback-success" id="feedbackSuccess">✓ DEU CERTO</button><button class="feedback-failure" id="feedbackFailure">✕ NÃO DEU CERTO</button></div><p class="feedback-status" id="feedbackStatus"></p></div>
    </section>
    <div class="module-actions"><button class="run-button" id="btnProcessar" type="button">${aviator?"ANALISAR HISTÓRICO":"GERAR SUGESTÃO"}</button><p class="module-status" id="moduleStatus">${aviator?"Envie um print para calcular os dados do histórico.":"Pronto para gerar uma distribuição variável."}</p></div>`;
  $("btnProcessar").addEventListener("click",()=>processarModulo(nome));
  if(aviator) $("btnLerHistorico").addEventListener("click",()=>lerHistoricoPorImagem($("aviatorHistoryImage").files?.[0]));
  $("feedbackSuccess").addEventListener("click",()=>registrarFeedback(nome,"Deu certo"));
  $("feedbackFailure").addEventListener("click",()=>registrarFeedback(nome,"Não deu certo"));
}

document.querySelectorAll("[data-game]").forEach(btn=>btn.addEventListener("click",()=>abrirModulo(btn.dataset.game)));

async function carregarFeedback(nome) {
  if(!usuarioAtual) throw new Error("Sua sessão expirou. Entre novamente.");
  const ref=collection(db,"users",usuarioAtual.uid,"gameFeedback");
  const snap=await getDocs(query(ref,where("game","==",nome),limit(100)));
  return snap.docs.map(d=>d.data()).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)).slice(0,50).map(x=>({outcome:x.outcome,turbo:x.turbo??null,normal:x.normal??null,multiplier:x.multiplier??null}));
}
async function apiPost(body) {
  if(!usuarioAtual) throw new Error("Entre na sua conta para continuar.");
  const token=await usuarioAtual.getIdToken();
  const response=await fetch("/api/ai",{method:"POST",headers:{"Content-Type":"application/json","Authorization":`Bearer ${token}`},body:JSON.stringify(body)});
  let data; try{data=await response.json();}catch{throw new Error("Resposta inválida do servidor.");}
  if(!response.ok) throw new Error(data.error||"Falha ao consultar o servidor.");
  return data;
}
function prepararImagem(file) {
  return new Promise((resolve,reject)=>{
    if(!file||!["image/jpeg","image/png","image/webp"].includes(file.type)) return reject(new Error("Escolha um print JPG, PNG ou WEBP."));
    if(file.size>8*1024*1024) return reject(new Error("O print deve ter no máximo 8 MB."));
    const reader=new FileReader(); reader.onerror=()=>reject(new Error("Não foi possível abrir a imagem."));
    reader.onload=()=>{const img=new Image(); img.onerror=()=>reject(new Error("Imagem inválida.")); img.onload=()=>{
      const scale=Math.min(1,1800/Math.max(img.width,img.height)); const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(img.width*scale)); canvas.height=Math.max(1,Math.round(img.height*scale));
      canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height); const url=canvas.toDataURL("image/jpeg",.82);
      if(url.length>4_000_000) return reject(new Error("Imagem muito grande após compressão. Tente outro print.")); resolve(url);
    }; img.src=reader.result;}; reader.readAsDataURL(file);
  });
}
async function lerHistoricoPorImagem(file) {
  const btn=$("btnLerHistorico"),status=$("aviatorHistoryStatus"),results=$("aviatorHistoryResults");
  if(!file){status.textContent="Selecione um print primeiro.";return;}
  btn.disabled=true;btn.textContent="LENDO IMAGEM...";status.textContent="A IA está identificando os multiplicadores visíveis...";results.hidden=true;
  try{
    const imagem=await prepararImagem(file); const data=await apiPost({action:"ler_historico",jogo:"Aviator",imagem});
    if(!Array.isArray(data.multiplicadores)||!data.multiplicadores.length) throw new Error("Não encontrei multiplicadores legíveis. Envie um print mais nítido e com o histórico inteiro visível.");
    historicoRealAviator=data.multiplicadores; estatisticasAviator=data.estatisticas||null;
    results.innerHTML=`<strong>${historicoRealAviator.length} multiplicadores identificados</strong><div class="multiplier-chips">${historicoRealAviator.map(v=>`<span>${escapeHtml(v)}</span>`).join("")}</div>${data.estatisticas?renderStats(data.estatisticas):""}`;
    results.hidden=false;status.textContent="Leitura concluída. Confira os valores identificados antes de solicitar a análise.";
  }catch(err){status.textContent=err.message||"Erro ao ler print.";}finally{btn.disabled=false;btn.textContent="LER PRINT E CALCULAR ESTATÍSTICAS";}
}
function escapeHtml(value){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function renderStats(s){
  const cards=[ ["ABAIXO DE 2x",`${Number(s.under2Pct||0).toFixed(1)}%`], ["2x A 5x",`${Number(s.from2to5Pct||0).toFixed(1)}%`], ["ACIMA DE 5x",`${Number(s.over5Pct||0).toFixed(1)}%`], ["MÉDIA",`${Number(s.mean||0).toFixed(2)}x`], ["MEDIANA",`${Number(s.median||0).toFixed(2)}x`], ["AMOSTRA",`${Number(s.count||0)} rodadas`] ];
  return `<div class="stats-grid">${cards.map(([label,value])=>`<div class="stat-card"><small>${label}</small><strong>${value}</strong></div>`).join("")}</div>`;
}
async function processarModulo(nome){
  const btn=$("btnProcessar"),status=$("moduleStatus"); if(!btn||btn.disabled)return;
  if(nome==="Aviator"&&!historicoRealAviator.length){status.textContent="Envie e leia um print do histórico antes de analisar.";return;}
  const id=++processamentoAtual;btn.disabled=true;btn.textContent="PROCESSANDO...";$("generatedCombination").hidden=true;$("feedbackArea").hidden=true;
  const steps=[`INICIALIZANDO ${nome.toUpperCase()}...`,"CALCULANDO DADOS E AVALIAÇÕES...","GERANDO RELATÓRIO..."];
  try{
    for(let i=0;i<steps.length;i++){if(id!==processamentoAtual)return;$("terminal"+(i+1)).textContent=steps[i];status.textContent=steps[i];await new Promise(r=>setTimeout(r,240));}
    const feedback=await carregarFeedback(nome);
    const body={jogo:nome,feedback,historicoReal:nome==="Aviator"?historicoRealAviator:[]};
    const result=await apiPost(body);if(id!==processamentoAtual)return;
    analiseAtual={jogo:nome,...result};
    if(nome==="Aviator"){
      $("aviatorStats").innerHTML=renderStats(result.estatisticas||estatisticasAviator||{});
      $("aviatorValues").textContent=`Amostra analisada: ${result.estatisticas?.count||historicoRealAviator.length} rodadas. A ordem recebida segue a leitura da tela; confira os números acima.`;
      $("aviatorTarget").hidden=false;$("aviatorMultiplier").textContent=result.multiplicador||"--.--x";
      $("aiAnalysis").textContent=result.analise||"Estatísticas calculadas a partir do print enviado.";
      $("combinationFootnote").textContent="Estatísticas históricas descritivas. Não indicam nem garantem o próximo multiplicador.";
    }else{
      const turbo=Number(result.turbo),normal=Number(result.normal),total=turbo+normal;
      $("pgDistribution").innerHTML=`<div class="pg-counts"><div class="pg-count turbo"><small>TURBO</small><strong>${turbo}</strong><span>${Math.round(turbo/total*100)}%</span></div><div class="pg-count normal"><small>NORMAL</small><strong>${normal}</strong><span>${Math.round(normal/total*100)}%</span></div></div><div class="distribution-bar"><i style="width:${turbo/total*100}%"></i></div><p class="distribution-caption">Distribuição desta sugestão: ${turbo} Turbo e ${normal} Normal, em 10 indicações.</p>`;
      $("aiAnalysis").textContent=result.analise;
      const valid=feedback.filter(x=>x.outcome==="Deu certo"||x.outcome==="Não deu certo");const wins=valid.filter(x=>x.outcome==="Deu certo").length;
      $("combinationFootnote").textContent=`Avaliações anteriores: ${valid.length} • ${valid.length?Math.round(wins/valid.length*100):0}% de avaliações “Deu certo”. Essa taxa descreve somente os feedbacks registrados, não é chance de acerto futura.`;
    }
    $("generatedCombination").hidden=false;$("feedbackArea").hidden=false;$("terminal3").textContent="RELATÓRIO CONCLUÍDO";status.textContent="Análise concluída. Registre sua avaliação para alimentar o histórico.";btn.textContent="GERAR NOVA ANÁLISE";
  }catch(err){if(id!==processamentoAtual)return;status.textContent=err.message||"Não foi possível concluir.";$("terminal3").textContent="ERRO NA CONSULTA";btn.textContent="TENTAR NOVAMENTE";}
  finally{if(id===processamentoAtual&&btn.isConnected)btn.disabled=false;}
}
async function registrarFeedback(nome,outcome){
  const success=$("feedbackSuccess"),failure=$("feedbackFailure"),status=$("feedbackStatus");
  if(!usuarioAtual||!analiseAtual||analiseAtual.jogo!==nome){status.textContent="Gere uma análise antes de avaliar.";return;}
  success.disabled=true;failure.disabled=true;status.textContent="Salvando avaliação...";
  try{
    const registro={game:nome,outcome,createdAt:Date.now()};
    if(nome==="Aviator")registro.multiplier=analiseAtual.multiplicador||null;
    else{registro.turbo=analiseAtual.turbo;registro.normal=analiseAtual.normal;}
    await addDoc(collection(db,"users",usuarioAtual.uid,"gameFeedback"),registro);
    status.textContent=`Avaliação salva: ${outcome}. Obrigado por contribuir com o histórico.`;
  }catch(err){console.error(err);status.textContent="Erro ao salvar. Confira as regras do Firestore.";success.disabled=false;failure.disabled=false;}
}

if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("/service-worker.js").catch(console.error));
console.log("JN 01 VIP carregado.");
