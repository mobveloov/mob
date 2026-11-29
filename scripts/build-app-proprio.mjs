#!/usr/bin/env node
// Gera o APP PRÓPRIO do passageiro ou do motorista de UMA empresa (React + Capacitor, código em painel/src/apps/web/).
//
//   node scripts/build-app-empresa.mjs <empresa> --app=passageiro [--apk|--aab]
//   node scripts/build-app-empresa.mjs <empresa> --app=motorista  [--apk|--aab]
//
// Sai em build/apps/<empresa>-<app>/ (APK: <empresa>-<app>-teste.apk).
// Marca: tenants/<empresa>/brand.json + assets/ (ícone, abertura, cores), igual ao casco do painel.
//   app.passageiro / app.motorista: { "nome", "pacote" } (opcional). Sem eles: o nome do app (+ " Motorista") e
//   o pacote com ".passageiro" / ".motorista" no lugar de ".painel" ou ".central".
//   app.empresaId: id da empresa no painel (padrão: o nome da pasta em tenants/).
// API: APP_URL_API (ex.: http://10.0.2.2:8787 no emulador) ou app.urlApi ou app.urlPainel.
// ENDEREÇO FIXO: com APP_URL_DESCOBERTA (https, fixo) o app acha sozinho o servidor quando o túnel de teste troca de endereço. Veja docs/ENDERECO_FIXO.md.
// APP_TESTE=1: APK de teste, com o campo "Servidor" na entrada (para o endereço temporário do túnel). Nunca para a loja.
// Push (opcional): google-services.json do Firebase DA EMPRESA, fora do Git, em FIREBASE_GOOGLE_SERVICES_PASSAGEIRO /
//   FIREBASE_GOOGLE_SERVICES_MOTORISTA (caminho) ou em tenants/<empresa>/firebase/google-services-<app>.json.
//   Sem o arquivo, o app sai sem push e segue pelo tempo real com o app aberto.
// Assinatura do AAB: APP_KEYSTORE, APP_KEYSTORE_SENHA, APP_KEY_ALIAS, APP_KEY_SENHA (só no ambiente).
// Precisa: Node 20+, npm install em painel/ e scripts/, JDK 21 (JAVA_HOME) e Android SDK (ANDROID_HOME).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..");
const args = process.argv.slice(2);
const empresa = args.find((a) => !a.startsWith("--"));
const quer = (f) => args.includes(`--${f}`);
const papel = args.find((a) => a.startsWith("--app="))?.slice(6);

function falhar(msg) { console.error(`\n✖ ${msg}\n`); process.exit(1); }
function passo(msg) { console.log(`• ${msg}`); }

if (!empresa || !/^[a-z0-9][a-z0-9-]{1,40}$/.test(empresa)) falhar("Uso: node scripts/build-app-empresa.mjs <empresa> --app=passageiro|motorista [--apk|--aab]");
if (!["passageiro", "motorista"].includes(papel)) falhar("--app precisa ser passageiro ou motorista.");
const pastaEmpresa = path.join(RAIZ, "tenants", empresa);
const arqBrand = path.join(pastaEmpresa, "brand.json");
if (!fs.existsSync(arqBrand)) falhar(`Não achei ${path.relative(RAIZ, arqBrand)}.`);

const marca = JSON.parse(fs.readFileSync(arqBrand, "utf8"));
const base = marca.app ?? {};
const nome = base[papel]?.nome ?? (papel === "motorista" ? `${base.nome ?? ""} Motorista`.trim() : base.nome);
const pacote = base[papel]?.pacote ?? (base.pacote ? `${base.pacote.replace(/\.(painel|central)$/, "")}.${papel}` : "");
const urlApi = String(process.env.APP_URL_API ?? base.urlApi ?? base.urlPainel ?? "").replace(/\/+$/, "");
// Endereço fixo sem APK novo: URL FIXA que devolve {"api": "https://..."} com onde o servidor está agora (APP_URL_DESCOBERTA ou app.urlDescoberta).
const urlDescoberta = String(process.env.APP_URL_DESCOBERTA ?? base.urlDescoberta ?? "").trim();
const empresaId = base.empresaId ?? empresa;
const erros = [];
if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pacote)) erros.push(`app.${papel}.pacote ou app.pacote`);
if (!nome) erros.push("app.nome");
if (!/^https?:\/\/[^\s"'<>]+$/.test(urlApi)) erros.push("app.urlApi ou app.urlPainel (ou a variável APP_URL_API)");
if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(empresaId)) erros.push("app.empresaId");
if (urlDescoberta && !/^https:\/\/[^\s"'<>]+$/.test(urlDescoberta)) erros.push("app.urlDescoberta (precisa ser https) ou APP_URL_DESCOBERTA");
if (erros.length) falhar(`Falta no brand.json: ${erros.join("; ")}.`);
const cleartext = urlApi.startsWith("http://");
if (cleartext && quer("aab")) falhar("A loja não aceita API sem https. Use https no AAB.");
if (process.env.APP_TESTE === "1" && quer("aab")) falhar("APP_TESTE é só para APK de teste, nunca para a loja.");
const cor = (c, p) => (/^#[0-9a-fA-F]{6}$/.test(c ?? "") ? c : p);
const primaria = cor(marca.cores?.primaria, "#2563eb"), fundo = cor(marca.cores?.fundo, "#ffffff");

const asset = (tipo) => {
  const n = marca.arquivos?.[tipo];
  const p = n ? path.join(pastaEmpresa, "assets", path.basename(n)) : null;
  return p && fs.existsSync(p) ? p : null;
};
// Ícone próprio de cada app (arquivos.iconeMotorista / iconePassageiro); sem ele, o ícone da empresa (iconeApp) vale para os dois (white-label).
const iconeDoPapel = asset(papel === "motorista" ? "iconeMotorista" : "iconePassageiro");
// Arte ORIGINAL do dono (inteira, com a margem dela): vale para o ícone do launcher e para a bolha. Sem ela, o ícone do app/empresa.
const arteDoDono = path.join(pastaEmpresa, "assets", `icone-bolha-${papel}.png`);
const arteInteira = fs.existsSync(arteDoDono) ? arteDoDono : null;
const arteSangrada = !!iconeDoPapel;
const icone = arteInteira ?? iconeDoPapel ?? asset("iconeApp") ?? asset("favicon");
if (!icone) falhar("Falta o ícone do app (arquivos.iconeApp em assets/, de preferência PNG 1024×1024).");

const saida = path.join(RAIZ, "build", "apps", `${empresa}-${papel}`);
fs.mkdirSync(path.join(saida, "assets"), { recursive: true });
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const rodar = (cmd, a, cwd = saida, env = process.env) => execFileSync(cmd, a, { cwd, stdio: "inherit", env, shell: process.platform === "win32" });
const versao = (p) => JSON.parse(fs.readFileSync(path.join(AQUI, "node_modules", p, "package.json"), "utf8")).version;

// ---------------------------------------------------------------- telas (React) compiladas para dentro do APK
passo(`Compilando o app do ${papel} (${nome})`);
const painel = path.join(RAIZ, "painel");
if (!fs.existsSync(path.join(painel, "node_modules"))) falhar("Rode npm install na pasta painel antes.");
rodar(npx, ["vite", "build", "--config", "vite.apps.config.ts", "--logLevel", "warn"], painel, { ...process.env, APP: papel, SAIDA: path.join(saida, "www") });
fs.writeFileSync(path.join(saida, "www", "config.json"), JSON.stringify({ empresaId, api: urlApi, ...(urlDescoberta ? { descoberta: urlDescoberta } : {}), ...(process.env.APP_TESTE === "1" ? { teste: true } : {}) }, null, 2));

// ---------------------------------------------------------------- ícone e abertura
const sharp = (await import("sharp")).default;
passo("Preparando ícone e tela de abertura");
// Fundo do ícone = cor do canto da própria imagem (ícone com fundo preto fica preto); transparente → cor primária.
const canto = await sharp(icone, { density: 384 }).resize(64, 64).ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
const fundoIcone = canto[3] > 200 ? `#${[canto[0], canto[1], canto[2]].map((n) => n.toString(16).padStart(2, "0")).join("")}` : primaria;
await sharp(icone, { density: 384 }).resize(1024, 1024, { fit: "contain", background: fundoIcone }).png().toFile(path.join(saida, "assets", "icon-only.png"));
// Ícone adaptativo do Android: o capacitor-assets já põe o primeiro plano num inset de 16,7% (zona segura). Arte de ícone própria do app (sangrada até a borda,
// como a do motorista/passageiro) ocupa 92% desse quadro e preenche o ícone; logo comum de empresa (white-label) fica em 66% para não ser cortado pela máscara.
const desenho = await sharp(icone, { density: 384 }).resize(arteInteira ? 860 : arteSangrada ? 940 : 660, arteInteira ? 860 : arteSangrada ? 940 : 660, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: desenho, gravity: "center" }]).png().toFile(path.join(saida, "assets", "icon-foreground.png"));
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: fundoIcone } }).png().toFile(path.join(saida, "assets", "icon-background.png"));
// Imagem de abertura do PAINEL (Personalização do app): baixada na hora do build para a tela nativa de abertura (sem piscar). Sem ela, vale a arte da pasta da empresa, ou o ícone.
let aberturaPainel = null;
try {
  const r = await fetch(`${urlApi}/api/apps/${empresaId}/abertura/${papel}`, { signal: AbortSignal.timeout(15000) });
  const j = r.ok ? await r.json() : null;
  if (j?.url) {
    const img = await fetch(new URL(j.url, urlApi + "/"), { signal: AbortSignal.timeout(30000) });
    if (img.ok) {
      const bytes = Buffer.from(await img.arrayBuffer());
      if (bytes.length > 8_000_000) throw new Error("imagem grande demais");
      await sharp(bytes).metadata(); // confere que é imagem de verdade (senão cai na arte da empresa)
      aberturaPainel = path.join(saida, "assets", "abertura-painel.webp"); fs.writeFileSync(aberturaPainel, bytes); passo(`Imagem de abertura do painel baixada (versão ${j.versao})`); }
  }
} catch { passo("Sem imagem de abertura no painel (ou painel fora do ar): usando a arte da pasta da empresa."); }
const abertura = aberturaPainel ?? asset("abertura") ?? icone;
const meio = await sharp(abertura, { density: 384 }).resize(aberturaPainel || asset("abertura") ? 2732 : 900, aberturaPainel || asset("abertura") ? 2732 : 900, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
await sharp({ create: { width: 2732, height: 2732, channels: 4, background: fundo } }).composite([{ input: meio, gravity: "center" }]).png().toFile(path.join(saida, "assets", "splash.png"));
fs.copyFileSync(path.join(saida, "assets", "splash.png"), path.join(saida, "assets", "splash-dark.png"));

// ---------------------------------------------------------------- projeto Capacitor
const googleServices = [process.env[`FIREBASE_GOOGLE_SERVICES_${papel.toUpperCase()}`], path.join(pastaEmpresa, "firebase", `google-services-${papel}.json`)].find((p) => p && fs.existsSync(p));
passo("Gerando projeto Capacitor");
fs.writeFileSync(path.join(saida, "capacitor.config.json"), JSON.stringify({
  appId: pacote, appName: nome, webDir: "www",
  server: { androidScheme: "https", cleartext },
  android: { backgroundColor: fundo, allowMixedContent: cleartext },
  plugins: { SplashScreen: { backgroundColor: fundo, launchShowDuration: 1200 }, ...(googleServices ? { PushNotifications: { presentationOptions: ["badge", "sound", "alert"] } } : {}) },
}, null, 2));
const deps = { "@capacitor/android": versao("@capacitor/android"), "@capacitor/core": versao("@capacitor/core") };
if (papel === "motorista") deps["@capacitor-community/background-geolocation"] = "1.3.1";
if (googleServices) deps["@capacitor/push-notifications"] = "8.1.3";
fs.writeFileSync(path.join(saida, "package.json"), JSON.stringify({
  name: `app-${empresa}-${papel}`, private: true, version: "1.0.0", dependencies: deps,
  devDependencies: { "@capacitor/cli": versao("@capacitor/cli"), "@capacitor/assets": versao("@capacitor/assets") },
}, null, 2));

if (!quer("apk") && !quer("aab")) {
  console.log(`\n✔ Projeto pronto em ${path.relative(RAIZ, saida)}. Para o APK: node scripts/build-app-empresa.mjs ${empresa} --app=${papel} --apk\n`);
  process.exit(0);
}

passo("Instalando o Capacitor no projeto do app");
rodar(npm, ["install", "--no-audit", "--no-fund"]);
if (!fs.existsSync(path.join(saida, "android"))) { passo("Criando projeto Android"); rodar(npx, ["cap", "add", "android"]); }
passo("Gerando ícones e telas de abertura do Android");
rodar(npx, ["capacitor-assets", "generate", "--android", "--iconBackgroundColor", fundoIcone, "--splashBackgroundColor", fundo]);
// Abertura nativa em TELA CHEIA com a imagem do painel: cada splash.png gerado (retrato/paisagem, claro/escuro) é refeito em "cobrir" no tamanho dele.
let fundoAbertura = fundo;
if (aberturaPainel) {
  const res = path.join(saida, "android", "app", "src", "main", "res");
  const dom = (await sharp(aberturaPainel).stats()).dominant;
  fundoAbertura = `#${[dom.r, dom.g, dom.b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  let n = 0;
  for (const d of fs.readdirSync(res).filter((x) => /^drawable(-(port|land))?(-night)?(-[a-z]*dpi)?$/.test(x))) {
    const arq = path.join(res, d, "splash.png");
    if (!fs.existsSync(arq)) continue;
    const { width, height } = await sharp(arq).metadata();
    fs.writeFileSync(arq, await sharp(aberturaPainel).resize(width, height, { fit: "cover", position: "centre" }).png().toBuffer());
    n++;
  }
  passo(`Abertura nativa: ${n} telas refeitas com a imagem do painel (fundo ${fundoAbertura})`);
}
rodar(npx, ["cap", "sync", "android"]);

// Permissões, conforme o que cada app faz (cada uma tem uso no código):
//  passageiro e motorista: GPS, rede, câmera (foto do perfil e documentos), microfone (áudio do chat), notificações, vibração, tela ligada;
//  motorista: GPS em segundo plano (online com a tela apagada), serviço em primeiro plano, ícone flutuante (por cima de outros apps),
//  chamada com a tela bloqueada e pedir para ficar fora da economia de bateria.
const manifesto = path.join(saida, "android", "app", "src", "main", "AndroidManifest.xml");
const perms = ["ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "ACCESS_NETWORK_STATE", "CAMERA", "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "POST_NOTIFICATIONS", "VIBRATE", "WAKE_LOCK"];
if (papel === "motorista") perms.push("ACCESS_BACKGROUND_LOCATION", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_LOCATION", "FOREGROUND_SERVICE_MICROPHONE", "FOREGROUND_SERVICE_CAMERA", "SYSTEM_ALERT_WINDOW", "USE_FULL_SCREEN_INTENT", "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS");
let xml = fs.readFileSync(manifesto, "utf8");
const faltam = perms.filter((p) => !xml.includes(`android.permission.${p}"`));
const recursos = ['<uses-feature android:name="android.hardware.location.gps" android:required="false" />', '<uses-feature android:name="android.hardware.camera" android:required="false" />']
  .filter((f) => !xml.includes(f.match(/android:name="([^"]+)"/)[1]));
if (faltam.length || recursos.length) xml = xml.replace("</manifest>", `${[...faltam.map((p) => `    <uses-permission android:name="android.permission.${p}" />`), ...recursos.map((f) => `    ${f}`)].join("\n")}\n</manifest>`);
if (cleartext && !xml.includes("usesCleartextTraffic")) xml = xml.replace("<application", '<application android:usesCleartextTraffic="true"');

// Sons do app como recursos do Android (canais de notificação "corridas" e "chat" usam chamada e mensagem).
const raw = path.join(saida, "android", "app", "src", "main", "res", "raw");
fs.mkdirSync(raw, { recursive: true });
const sonsDir = path.join(RAIZ, "painel", "src", "apps", "web", "comum", "sons");
if (fs.existsSync(sonsDir)) for (const f of fs.readdirSync(sonsDir)) if (f.endsWith(".wav") || f.endsWith(".mp3")) fs.copyFileSync(path.join(sonsDir, f), path.join(raw, f));

// Ícone da bolha flutuante: a arte inteira (a mesma do ícone do app), quadrada, sem recorte do ícone adaptativo.
{
  const nodpi = path.join(saida, "android", "app", "src", "main", "res", "drawable-nodpi");
  fs.mkdirSync(nodpi, { recursive: true });
  // A arte ocupa a bolha INTEIRA (sem margem nem zoom) e só os cantos dela viram transparentes, com o raio de 14%: a logo nunca é cortada.
  const L = 288;
  const arteBolha = [path.join(pastaEmpresa, "assets", `icone-bolha-${papel}.png`)].find((f) => fs.existsSync(f)) ?? icone; // arte da bolha enviada pelo dono (inteira, com margem própria), senão o ícone do app
  const quadrada = await sharp(arteBolha, { density: 384 }).resize(L, L, { fit: "contain", background: fundoIcone }).png().toBuffer();
  const mascara = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${L}"><rect width="${L}" height="${L}" rx="${Math.round(L * 0.14)}" ry="${Math.round(L * 0.14)}" fill="#fff"/></svg>`);
  const arte = await sharp(quadrada).ensureAlpha().composite([{ input: mascara, blend: "dest-in" }]).png().toBuffer();
  fs.writeFileSync(path.join(nodpi, "icone_flutuante.png"), arte);
}
// Motorista: plugin do ícone flutuante, serviço e abrir por cima da tela bloqueada quando chega uma corrida.
if (papel === "motorista") {
  const pastaJava = path.join(saida, "android", "app", "src", "main", "java", ...pacote.split("."));
  fs.mkdirSync(pastaJava, { recursive: true });
  for (const f of ["MainActivity.java", "FlutuantePlugin.java", "FlutuanteService.java", "PosicaoService.java", "OfertaTelaCheia.java", ...(googleServices ? ["OfertaMessagingService.java"] : [])]) {
    fs.writeFileSync(path.join(pastaJava, f), fs.readFileSync(path.join(RAIZ, "scripts", "nativo", f), "utf8").replaceAll("__PACOTE__", pacote));
  }
  if (!xml.includes("FlutuanteService")) xml = xml.replace("</application>", '    <service android:name=".FlutuanteService" android:exported="false" />\n    </application>');
  if (!xml.includes("PosicaoService")) xml = xml.replace("</application>", '    <service android:name=".PosicaoService" android:exported="false" android:foregroundServiceType="location|microphone|camera" />\n    </application>');
  // Com Firebase: o push só de dados vira chamada em tela cheia mesmo com o app fechado (serviço nativo com prioridade sobre o do plugin).
  if (googleServices) {
    if (!xml.includes("OfertaMessagingService")) xml = xml.replace("</application>", '    <service android:name=".OfertaMessagingService" android:exported="false"><intent-filter android:priority="100"><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter></service>\n    </application>');
    const gradleApp = path.join(saida, "android", "app", "build.gradle");
    let g = fs.readFileSync(gradleApp, "utf8");
    if (!g.includes("firebase-messaging")) { g = g.replace(/dependencies\s*\{/, "dependencies {\n    implementation 'com.google.firebase:firebase-messaging:24.1.0'"); fs.writeFileSync(gradleApp, g); }
  }
  if (!xml.includes("showWhenLocked")) xml = xml.replace("<activity", '<activity android:showWhenLocked="true" android:turnScreenOn="true"');
}
// Passageiro: só a Activity com a tela sempre acesa (sem plugins nativos).
if (papel === "passageiro") {
  const pastaJava = path.join(saida, "android", "app", "src", "main", "java", ...pacote.split("."));
  fs.mkdirSync(pastaJava, { recursive: true });
  fs.writeFileSync(path.join(pastaJava, "MainActivity.java"), fs.readFileSync(path.join(RAIZ, "scripts", "nativo", "MainActivityPassageiro.java"), "utf8").replaceAll("__PACOTE__", pacote));
}
fs.writeFileSync(manifesto, xml);

const cores = path.join(saida, "android", "app", "src", "main", "res", "values", "colors.xml");
fs.writeFileSync(cores, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="aberturaFundo">${fundoAbertura}</color>\n  <color name="colorPrimary">${primaria}</color>\n  <color name="colorPrimaryDark">${primaria}</color>\n  <color name="colorAccent">${primaria}</color>\n</resources>\n`);

// Tema de abertura: Android 12+ pinta a janela de abertura com a cor da imagem (sem ícone no meio); a imagem em tela cheia fica de fundo da janela até o app desenhar.
const estilos = path.join(saida, "android", "app", "src", "main", "res", "values", "styles.xml");
let st = fs.readFileSync(estilos, "utf8");
if (!st.includes("windowSplashScreenBackground")) {
  st = st.replace(/(<style name="AppTheme.NoActionBarLaunch"[^>]*>)/, `$1
        <item name="windowSplashScreenBackground">@color/aberturaFundo</item>
        <item name="windowSplashScreenAnimatedIcon">@android:color/transparent</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>`);
  st = st.replace(/(<style name="AppTheme.NoActionBar"[^>]*>)/, `$1
        <item name="android:windowBackground">@drawable/splash</item>`);
  fs.writeFileSync(estilos, st);
}

const destinoGs = path.join(saida, "android", "app", "google-services.json");
if (googleServices) { passo("Firebase da empresa (push) ligado"); fs.copyFileSync(googleServices, destinoGs); }
else { if (fs.existsSync(destinoGs)) fs.rmSync(destinoGs); passo("Sem google-services.json: o app sai sem push."); }

const gradlew = path.join(saida, "android", process.platform === "win32" ? "gradlew.bat" : "gradlew");
const tarefa = quer("aab") ? "bundleRelease" : "assembleDebug";
const envGradle = { ...process.env };
if (quer("aab")) {
  const { APP_KEYSTORE, APP_KEYSTORE_SENHA, APP_KEY_ALIAS, APP_KEY_SENHA } = process.env;
  if (!APP_KEYSTORE || !APP_KEYSTORE_SENHA || !APP_KEY_ALIAS || !APP_KEY_SENHA) falhar("Para --aab defina APP_KEYSTORE, APP_KEYSTORE_SENHA, APP_KEY_ALIAS e APP_KEY_SENHA (nunca no repositório).");
  Object.assign(envGradle, {
    "ORG_GRADLE_PROJECT_android.injected.signing.store.file": path.resolve(APP_KEYSTORE),
    "ORG_GRADLE_PROJECT_android.injected.signing.store.password": APP_KEYSTORE_SENHA,
    "ORG_GRADLE_PROJECT_android.injected.signing.key.alias": APP_KEY_ALIAS,
    "ORG_GRADLE_PROJECT_android.injected.signing.key.password": APP_KEY_SENHA,
  });
}
passo(`Compilando (${tarefa})`);
rodar(gradlew, [tarefa, "--no-daemon"], path.join(saida, "android"), envGradle);
const gerado = quer("aab") ? path.join(saida, "android", "app", "build", "outputs", "bundle", "release", "app-release.aab") : path.join(saida, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const final = path.join(saida, `${empresa}-${papel}${quer("aab") ? ".aab" : "-teste.apk"}`);
fs.copyFileSync(gerado, final);
console.log(`\n✔ Pronto: ${path.relative(RAIZ, final)}\n`);
