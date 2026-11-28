#!/usr/bin/env node
// Mede quanto tempo a imagem de abertura fica na tela (412x915) com o tempo vindo do painel. APPS_WEB=http://localhost:5188
import { chromium } from "./apps-e2e-lib.mjs";
import { EMP, WEB, foto } from "./apps-e2e-lib.mjs";
const SAIDA = process.argv[2] ?? "docs/provas/design";
const nav = await chromium.launch(); let falhou = false;
for (const app of ["passageiro", "motorista"]) for (const seg of [undefined, 4]) {
  const ctx = await nav.newContext({ viewport: { width: 412, height: 915 } }); const p = await ctx.newPage();
  const url = `${WEB}/${app}/?empresa=${EMP}`;
  if (seg) await p.route("**/abertura/**", async (r) => { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, segundos: seg } }); });
  await p.goto(url, { waitUntil: "commit" }); await p.waitForSelector('[data-testid="abertura"] .abertura-img', { timeout: 20000 }); // 1º início: baixa e guarda
  await p.waitForTimeout(9000);
  const t0 = Date.now();
  await p.goto(url, { waitUntil: "commit" });
  await p.waitForSelector('[data-testid="abertura"] .abertura-img', { timeout: 5000 });
  await p.waitForTimeout(400); if (seg === 4) await foto(p, SAIDA, `abertura-${app}-${seg}s-na-tela`);
  await p.waitForFunction(() => !document.querySelector(".abertura:not(.abertura-saindo)"), null, { timeout: 15000 });
  const sumiu = (Date.now() - t0) / 1000;
  await p.waitForFunction(() => !document.querySelector(".abertura"), null, { timeout: 5000 });
  const total = (Date.now() - t0) / 1000;
  const esperado = seg ?? 2.5, passou = sumiu >= esperado - 0.1 && sumiu <= esperado + 2.5;
  console.log(`${passou ? "✔" : "✖"} ${app}: painel manda ${esperado} s -> imagem ficou ${sumiu.toFixed(2)} s (com o fade ${total.toFixed(2)} s)`);
  falhou ||= !passou; await ctx.close();
}
await nav.close(); process.exit(falhou ? 1 : 0);
