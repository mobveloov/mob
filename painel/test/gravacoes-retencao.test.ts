// Gravações das corridas: prazo padrão de 90 dias, cadeado (retenção manual, só admin, com histórico e auditoria),
// retenção automática de corrida com ocorrência (SOS, reclamação/denúncia, cancelamento por problema) e a limpeza que respeita tudo isso.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), "painel-ret-"));
process.env.DADOS_DIR = DADOS;
process.env.NODE_ENV = "test";
process.env.SESSAO_SEGREDO = "r".repeat(40);

const D = await import("../src/servidor/dados.ts");
const { app } = await import("../src/servidor/index.ts");
const B = await import("../src/servidor/banco.ts");
const { cadastroPorId } = await import("../src/comum/cadastros.ts");
const { criar } = await import("../src/cadastros/armazem.ts");
const C = await import("../src/corridas/index.ts");
const G = await import("../src/apps/gravacoes.ts");
const { abrirSos } = await import("../src/apps/sos.ts");
const { listarAuditoria } = await import("../src/crm2/auditoria.ts");

const A = D.criarEmpresa("Empresa Retencao").id;
const SENHA = "senha-forte-1";
const adm = D.criarUsuario({ email: "adm@r.test", nome: "Adm", senha: SENHA, empresaId: A, papel: "admin" });
const ope = D.criarUsuario({ email: "ope@r.test", nome: "Ope", senha: SENHA, empresaId: A, papel: "operador" });
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
test.after(() => { srv.closeAllConnections(); srv.close(); B.fecharBanco(); fs.rmSync(DADOS, { recursive: true, force: true }); });
async function entrar(email: string) {
  const r = await fetch(`${base}/api/entrar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, senha: SENHA }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
const cAdm = await entrar(adm.email), cOpe = await entrar(ope.email);
const central = (u: string, cookie: string, corpo?: unknown) => fetch(`${base}/api/apps-central${u}`, { method: corpo === undefined ? "GET" : "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });

const mot = criar(A, cadastroPorId("motoristas")!, { nome: "Motorista Ret", telefone: "16990000009", status: "Ativo" }, "t");
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("AAAA")]);
let n = 0;
async function nova(telefone: string) {
  const c = await C.criarCorridaPropria(A, { passageiro: { nome: `Passageiro ${++n}`, telefone }, embarque: { texto: "Rua A, 1", lat: -21.01, lng: -48.22 }, categoria: "", pagamento: "Pix", canal: "app" });
  G.salvarParte(A, c, mot.id, webm, "audio/webm", 0, 30, false);
  return c;
}
const existe = (id: string) => G.listarGravacoes(A, id).length === 1;
const DIA = 86_400_000;

const comum = await nova("16999990001");
const retida = await nova("16999990002");
const comSos = await nova("16999990003");
const comReclamacao = await nova("16999990004");
const cancelada = await nova("16999990005");

test("o prazo padrão é de 90 dias no servidor e 1 ano para as retidas por ocorrência", () => {
  assert.deepEqual(G.configGravacao(A), { ativa: true, obrigatoria: false, video: true, dias: 90, diasVideo: 30, diasNoServidor: 3, diasRetidas: 365, diasNoAparelho: 3 });
});

test("cadeado: só admin; guarda quem reteve e quando; soltar também fica no histórico e na auditoria", async () => {
  assert.equal((await central(`/gravacoes/${retida.id}/guardar`, cOpe, { guardar: true })).status, 403);
  const r = await central(`/gravacoes/${retida.id}/guardar`, cAdm, { guardar: true });
  assert.equal(r.status, 200);
  const lista = (await (await central("/gravacoes", cAdm)).json()) as { gravacoes: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const g = lista.gravacoes.find((x) => x.corridaId === retida.id)!;
  assert.equal(g.retencao.retida, true); assert.equal(g.retencao.manual, true);
  assert.equal(g.retencao.por, "adm@r.test"); assert.ok(g.retencao.em);
  assert.equal(g.retencao.excluirEm, null, "retida à mão fica sem prazo");
  const comum1 = lista.gravacoes.find((x) => x.corridaId === comum.id)!;
  assert.equal(comum1.retencao.retida, false);
  assert.ok(comum1.retencao.excluirEm, "a gravação comum mostra a data prevista de exclusão");
  const dias = (Date.parse(comum1.retencao.excluirEm) - Date.parse(comum1.partes.at(-1).em)) / DIA;
  assert.equal(Math.round(dias), 90);
  const log = listarAuditoria(A, { entidade: "gravacao" });
  assert.ok(log.some((l) => l.action === "reteve" && l.actor_email === "adm@r.test"));
});

test("ocorrência: SOS, reclamação e cancelamento por problema retêm sozinhos, com o motivo", async () => {
  abrirSos(A, "passageiro", "16999990003", { corridaId: comSos.id, motivo: "Preciso de ajuda" });
  criar(A, cadastroPorId("ocorrencias")!, { os: comReclamacao.os, data: "2026-11-01", quem: "Passageiro", assunto: "Comportamento", descricao: "Motorista foi grosseiro", situacao: "Aberta" }, "t");
  await C.alterarCorrida(A, cancelada.id, (x) => { x.status = "cancelada"; x.motivoCancelamento = "Problema de segurança no embarque"; });
  const lista = (await (await central("/gravacoes", cAdm)).json()) as { gravacoes: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const motivos = (id: string) => lista.gravacoes.find((x) => x.corridaId === id)!.retencao.motivos.map((m: { tipo: string }) => m.tipo);
  assert.deepEqual(motivos(comSos.id), ["sos"]);
  assert.deepEqual(motivos(comReclamacao.id), ["reclamacao"]);
  assert.deepEqual(motivos(cancelada.id), ["cancelamento_problema"]);
  assert.deepEqual(motivos(comum.id), []);
  const ocorr = lista.gravacoes.find((x) => x.corridaId === comSos.id)!;
  const dias = (Date.parse(ocorr.retencao.excluirEm) - Date.parse(ocorr.partes.at(-1).em)) / DIA;
  assert.equal(Math.round(dias), 365, "retida por ocorrência vale o prazo das retidas");
});

test("limpeza: a comum velha apaga; a retida (cadeado) e as de ocorrência não", () => {
  assert.equal(G.limparGravacoes(A, Date.now() + 60 * DIA), 0, "dentro dos 90 dias nada apaga");
  assert.equal(G.limparGravacoes(A, Date.now() + 100 * DIA), 1, "passou dos 90 dias: só a comum apaga");
  assert.equal(existe(comum.id), false);
  for (const c of [retida, comSos, comReclamacao, cancelada]) assert.equal(existe(c.id), true, `OS ${c.os} deveria continuar`);
  // Passou de 1 ano: as de ocorrência apagam; a retida à mão continua, mesmo muito depois.
  assert.equal(G.limparGravacoes(A, Date.now() + 400 * DIA), 3);
  assert.equal(existe(retida.id), true);
  assert.equal(G.limparGravacoes(A, Date.now() + 5000 * DIA), 0);
  assert.equal(existe(retida.id), true, "retida à mão nunca é apagada");
});

test("soltar o cadeado volta ao prazo normal; a confirmação de soltar fica registrada", async () => {
  const r = await central(`/gravacoes/${retida.id}/guardar`, cAdm, { guardar: false });
  assert.equal(r.status, 200);
  const idx = G.listarGravacoes(A, retida.id)[0];
  assert.deepEqual(idx.historico!.map((h) => h.acao), ["reteve", "soltou"]);
  assert.equal(idx.guardar, false);
  assert.ok(listarAuditoria(A, { entidade: "gravacao" }).some((l) => l.action === "soltou"));
  assert.equal(G.limparGravacoes(A, Date.now() + 5000 * DIA), 1, "solta e velha: apaga");
});
