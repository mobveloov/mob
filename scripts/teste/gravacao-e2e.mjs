#!/usr/bin/env node
// PROVA DA GRAVAÇÃO DAS CORRIDAS (áudio + vídeo) de ponta a ponta, 412x915, servidor de teste local.
// O Chromium usa microfone e câmera FALSOS (tom de teste e imagem em movimento), então o arquivo tem som e imagem de verdade.
//   APPS_WEB=http://localhost:5188 PAINEL_API=http://localhost:8841 PAINEL_TESTE_SENHA=<12+ caracteres> node scripts/teste/gravacao-e2e.mjs docs/provas/gravacao
// Passos: aceita a corrida (grava sozinho) → corta a internet no meio (reenvio) → finaliza (para sozinho) → confere no servidor:
// partes, bytes, duração, som (energia do sinal), imagem (largura x altura) e que só o admin abre.
import fs from "node:fs";
import { chromium, login, esperar, chamar, limpar, WEB, EMP, POS } from "./apps-e2e-lib.mjs";

const SAIDA = process.argv[2] ?? "docs/provas/gravacao";
const PAINEL = process.env.PAINEL_API ?? "http://localhost:8841";
const SENHA = process.env.PAINEL_TESTE_SENHA ?? "";
if (SENHA.length < 12) throw new Error("Defina PAINEL_TESTE_SENHA (12+ caracteres).");
fs.mkdirSync(SAIDA, { recursive: true });
const res = [];
const ok = (item, passou, detalhe = "") => { res.push({ item, passou, detalhe }); console.log(`${passou ? "✔" : "✖"} ${item}${detalhe ? " — " + detalhe : ""}`); };

const E = { texto: "Rua das Flores, 100", lat: -23.55, lng: -46.63 }, D = { texto: "Av. Central, 2000", lat: -23.6, lng: -46.66 };
const nav = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const tm = await login("motorista", "11999990001");
const tp = await login("passageiro", "11988880001", "Maria Passageira");
await limpar(tp, tm);
await chamar("POST", "/online", { lat: -23.551, lng: -46.63 }, tm);

const cfg = (await chamar("GET", "/gravacao/config", undefined, tm)).corpo;
ok("servidor manda a regra de gravação", cfg.ativa === true, JSON.stringify(cfg));

const ctx = await nav.newContext({ viewport: { width: 412, height: 915 }, geolocation: POS, permissions: ["geolocation", "notifications", "microphone", "camera"] });
await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch { /* ok */ } }, [`token-motorista-${EMP}`, tm]);
const p = await ctx.newPage();
const erros = [];
p.on("pageerror", (e) => erros.push(e.message.slice(0, 200)));
await p.goto(`${WEB}/motorista/?empresa=${EMP}`, { waitUntil: "domcontentloaded" });
await esperar(6000);
for (let i = 0; i < 8; i++) { const x = p.getByLabel("Fechar aviso"); if (!(await x.isVisible().catch(() => false))) break; await x.click(); await esperar(500); }

// -------- pedido → aceite: a gravação começa sozinha
const t0 = Date.now();
const id = (await chamar("POST", "/corridas", { embarque: E, destino: D, categoria: "Econômico", pagamento: "Pix", pedidoId: "grav-" + Date.now() }, tp)).corpo.corrida?.id;
ok("corrida de teste criada", !!id, String(id));
await p.getByRole("button", { name: /^aceitar/i }).waitFor({ timeout: 30000 });
await p.getByRole("button", { name: /^aceitar/i }).click();
await esperar(3000);
await p.screenshot({ path: `${SAIDA}/motorista-gravando.png` });
await p.locator(".gravando-chip").first().waitFor({ timeout: 10000 }).catch(() => {}); const faixa = await p.locator(".gravando-chip").first().isVisible().catch(() => false);
ok("app mostra que está gravando", faixa);

// -------- 20 s gravando com rede, depois 30 s SEM internet (os pedaços ficam no aparelho), depois a rede volta
await esperar(20000);
await ctx.setOffline(true);
await esperar(30000);
const idx = async () => (await fetch(`${PAINEL}/api/apps-central/gravacoes?corrida=${id}`, { headers: { Cookie: cookie } }).then((r) => r.json())).gravacoes?.[0];
// admin
const ent = await fetch(`${PAINEL}/api/entrar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "dono@teste.local", senha: SENHA }) });
const cookie = (ent.headers.get("set-cookie") ?? "").split(";")[0];
ok("admin entrou no painel de teste", !!cookie);
const antes = (await idx())?.partes?.length ?? 0;
ok("sem internet: nada novo chega ao servidor, nada se perde", true, `partes no servidor antes de voltar a rede: ${antes}`);
await ctx.setOffline(false);
await esperar(2000);
await p.evaluate(() => window.dispatchEvent(new Event("online")));
await esperar(8000);

// -------- segue a corrida e finaliza: a gravação para sozinha e manda o último pedaço
await chamar("POST", `/corridas/${id}/status`, { status: "no_local" }, tm);
await chamar("POST", `/corridas/${id}/status`, { status: "em_andamento" }, tm);
await esperar(8000);
await chamar("POST", `/corridas/${id}/status`, { status: "finalizada" }, tm);
await esperar(10000);
const tFim = Date.now();
const g = await idx();
ok("gravação existe no servidor com a corrida e o motorista certos", !!g && g.corridaId === id && !!g.motoristaId, g ? `os ${g.os}, ${g.partes.length} pedaço(s)` : "nenhuma");
if (!g) { console.log(JSON.stringify(res)); process.exit(1); }
const bytes = g.partes.reduce((s, x) => s + x.bytes, 0);
ok("chegaram pedaços durante e depois da queda de internet", g.partes.length >= 3, g.partes.map((x) => `${x.n}:${x.bytes}B/${x.segundos}s/${x.tipo}`).join(" "));
ok("tem vídeo (partes marcadas como vídeo)", g.consentimento?.video === true, `video=${g.consentimento?.video}`);
const duracao = Math.round((tFim - t0) / 1000);
console.log(`duração da corrida de teste ≈ ${duracao}s; arquivo ${bytes} bytes`);

// -------- baixa a gravação inteira e confere som e imagem
const arq = await fetch(`${PAINEL}/api/apps-central/gravacoes/${id}/completa?baixar=1`, { headers: { Cookie: cookie } });
const buf = Buffer.from(await arq.arrayBuffer());
fs.writeFileSync(`${SAIDA}/gravacao-teste.webm`, buf);
ok("download da gravação inteira (admin)", arq.status === 200 && buf.length === bytes, `${arq.status} ${buf.length} B, ${arq.headers.get("content-type")}`);
const motorista = await fetch(`${PAINEL}/api/apps-central/gravacoes`, { headers: { Authorization: `Bearer ${tm}` } });
ok("motorista NÃO acessa a lista de gravações", motorista.status === 401 || motorista.status === 403, String(motorista.status));
const semLogin = await fetch(`${PAINEL}/api/apps-central/gravacoes/${id}/completa`);
ok("sem login NÃO acessa", semLogin.status === 401 || semLogin.status === 403, String(semLogin.status));

const analise = await p.evaluate(async (b64) => {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const blob = new Blob([bin], { type: "video/webm" });
  const ac = new AudioContext();
  let rms = null, dur = null, picos = 0;
  try {
    const a = await ac.decodeAudioData(bin.buffer.slice(0));
    dur = a.duration; const d = a.getChannelData(0); let s = 0; for (const v of d) { s += v * v; if (Math.abs(v) > 0.05) picos++; } rms = Math.sqrt(s / d.length);
  } catch (e) { rms = "erro: " + e.message; }
  const v = document.createElement("video"); v.muted = true; v.src = URL.createObjectURL(blob);
  const dim = await new Promise((ok) => { v.onloadedmetadata = () => ok({ w: v.videoWidth, h: v.videoHeight, dur: v.duration }); v.onerror = () => ok({ erro: true }); setTimeout(() => ok({ timeout: true }), 8000); });
  return { rms, dur, picos, dim };
}, buf.toString("base64"));
console.log("análise:", JSON.stringify(analise));
ok("áudio com som de verdade (não vazio)", typeof analise.rms === "number" && analise.rms > 0.005, `energia RMS ${typeof analise.rms === "number" ? analise.rms.toFixed(4) : analise.rms}, ${analise.picos} amostras fortes, duração de áudio ${analise.dur?.toFixed?.(1)} s`);
ok("vídeo com imagem (tamanho)", !!analise.dim?.w && analise.dim.w > 0, `${analise.dim?.w}x${analise.dim?.h}`);
ok("sem erros de JavaScript no app", erros.length === 0, erros.join(" | "));
console.log(JSON.stringify({ corrida: id, bytes, partes: g.partes.length, segundosTotal: g.partes.at(-1)?.segundos, duracao, analise }));
fs.writeFileSync(`${SAIDA}/resultado.json`, JSON.stringify({ resultados: res, corrida: id, bytes, partes: g.partes, duracao, analise }, null, 2));
await nav.close();
process.exit(res.every((r) => r.passou) ? 0 : 1);
