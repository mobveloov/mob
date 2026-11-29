// Gravações: prazos separados de áudio (90 dias) e vídeo (30 dias) e armazenamento externo compatível com S3 (testado com um S3 falso).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), "painel-s3-"));
process.env.DADOS_DIR = DADOS;
process.env.NODE_ENV = "test";
process.env.SESSAO_SEGREDO = "s".repeat(40);
delete process.env.GRAVACOES_S3_ENDPOINT;

const D = await import("../src/servidor/dados.ts");
const { app } = await import("../src/servidor/index.ts");
const B = await import("../src/servidor/banco.ts");
const { cadastroPorId } = await import("../src/comum/cadastros.ts");
const { criar } = await import("../src/cadastros/armazem.ts");
const C = await import("../src/corridas/index.ts");
const G = await import("../src/apps/gravacoes.ts");
const S3 = await import("../src/apps/s3.ts");
const { abrirSos } = await import("../src/apps/sos.ts");

const A = D.criarEmpresa("Empresa S3").id;
const SENHA = "senha-forte-1";
const adm = D.criarUsuario({ email: "adm@s3.test", nome: "Adm", senha: SENHA, empresaId: A, papel: "admin" });
const ope = D.criarUsuario({ email: "ope@s3.test", nome: "Ope", senha: SENHA, empresaId: A, papel: "operador" });
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
test.after(() => { srv.closeAllConnections(); srv.close(); B.fecharBanco(); fs.rmSync(DADOS, { recursive: true, force: true }); });
async function entrar(email: string) {
  const r = await fetch(`${base}/api/entrar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, senha: SENHA }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
const cAdm = await entrar(adm.email), cOpe = await entrar(ope.email);
const central = (u: string, cookie: string, extra: RequestInit = {}) => fetch(`${base}/api/apps-central${u}`, { headers: { Cookie: cookie }, redirect: "manual", ...extra });

const mot = criar(A, cadastroPorId("motoristas")!, { nome: "Motorista S3", telefone: "16990000011", status: "Ativo" }, "t");
const webm = (extra: string) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from(extra)]);
let n = 0;
const nova = () => C.criarCorridaPropria(A, { passageiro: { nome: `P${++n}`, telefone: `1699999100${n}` }, embarque: { texto: "Rua A, 1", lat: -21.01, lng: -48.22 }, categoria: "", pagamento: "Pix", canal: "app" });
const DIA = 86_400_000;
const existeGrav = (id: string) => G.listarGravacoes(A, id).length === 1;
const vivas = (id: string, t: "audio" | "video") => (G.listarGravacoes(A, id)[0]?.partes ?? []).filter((p) => !p.apagada && (p.tipo.startsWith("video/") ? "video" : "audio") === t).length;

// ------------------------------------------------------------------ assinatura V4 (vetor da documentação da AWS)
test("assinatura V4: URL assinada igual ao exemplo oficial da AWS", () => {
  const url = S3.urlAssinadaBruta({ host: "examplebucket.s3.amazonaws.com", caminho: "/test.txt", regiao: "us-east-1", acesso: "AKIAIOSFODNN7EXAMPLE", segredo: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", segundos: 86400, agora: new Date("2013-05-24T00:00:00Z") });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

// ------------------------------------------------------------------ prazos separados
test("o vídeo vale 30 dias e o áudio 90, cada um apagado no seu prazo, sem mexer no outro", () => {
  assert.equal(G.configGravacao(A).diasVideo, 30);
  assert.equal(G.configGravacao(A).dias, 90);
});

test("limpeza independente: vídeo velho apaga e o áudio da mesma corrida fica; depois o áudio apaga", async () => {
  const c = await nova();
  G.salvarParte(A, c, mot.id, webm("AUD"), "audio/webm", 0, 20, false);
  G.salvarParte(A, c, mot.id, Buffer.from("VIDEOVIDEO"), "video/webm", 1, 20, true);
  const sit = G.gravacoesComRetencao(A, c.id)[0].retencao;
  assert.ok(sit.excluirVideoEm && sit.excluirAudioEm);
  assert.equal(Math.round((Date.parse(sit.excluirAudioEm!) - Date.parse(sit.excluirVideoEm!)) / DIA), 60, "a tela mostra a data de cada parte: 60 dias de diferença");
  assert.equal(G.limparGravacoes(A, Date.now() + 10 * DIA), 0);
  assert.equal(G.limparGravacoes(A, Date.now() + 40 * DIA), 1, "só o vídeo");
  assert.equal(vivas(c.id, "video"), 0); assert.equal(vivas(c.id, "audio"), 1);
  assert.equal(fs.existsSync(path.join(DADOS, "empresas", A, "apps", "gravacoes", c.id, "1.webm")), false, "arquivo do vídeo saiu do disco");
  assert.equal(fs.existsSync(path.join(DADOS, "empresas", A, "apps", "gravacoes", c.id, "0.webm")), true, "arquivo do áudio continua");
  assert.equal(G.limparGravacoes(A, Date.now() + 100 * DIA), 1, "agora o áudio");
  assert.equal(existeGrav(c.id), false, "sem partes vivas, a corrida sai da lista");
});

test("retida (cadeado) e corrida de ocorrência: nem o vídeo nem o áudio saem pelo prazo normal", async () => {
  const retida = await nova(), comSos = await nova();
  for (const c of [retida, comSos]) { G.salvarParte(A, c, mot.id, webm("A"), "audio/webm", 0, 10, false); G.salvarParte(A, c, mot.id, Buffer.from("V"), "video/webm", 1, 10, true); }
  G.marcarParaGuardar(A, retida.id, true, "adm@s3.test");
  abrirSos(A, "passageiro", comSos.passageiro.telefone, { corridaId: comSos.id, motivo: "ajuda" });
  assert.equal(G.limparGravacoes(A, Date.now() + 200 * DIA), 0, "nada apaga: a retida não tem prazo e a de ocorrência vale 1 ano");
  assert.equal(vivas(retida.id, "video"), 1); assert.equal(vivas(comSos.id, "audio"), 1);
  assert.equal(G.limparGravacoes(A, Date.now() + 400 * DIA), 2, "a de ocorrência apaga áudio e vídeo depois de 1 ano");
  assert.equal(existeGrav(comSos.id), false);
  assert.equal(G.limparGravacoes(A, Date.now() + 9000 * DIA), 0);
  assert.equal(vivas(retida.id, "video"), 1, "a retida nunca");
  G.marcarParaGuardar(A, retida.id, false, "adm@s3.test");
  G.limparGravacoes(A, Date.now() + 9000 * DIA);
});

// ------------------------------------------------------------------ armazenamento externo com S3 falso
interface Chamada { metodo: string; url: string; auth: string; hash: string }
const bucket = new Map<string, Buffer>();
const chamadas: Chamada[] = [];
let falhar = false;
const fingir: typeof fetch = async (entrada, init) => {
  const url = new URL(String(entrada)), metodo = String(init?.method ?? "GET");
  const h = new Headers(init?.headers);
  chamadas.push({ metodo, url: url.href, auth: h.get("authorization") ?? "", hash: h.get("x-amz-content-sha256") ?? "" });
  if (falhar) return new Response("erro", { status: 503 });
  assert.match(h.get("authorization") ?? "", /^AWS4-HMAC-SHA256 Credential=AKIATESTE\/\d{8}\/regiao-teste\/s3\/aws4_request, SignedHeaders=.*host.*x-amz-content-sha256.*x-amz-date.*, Signature=[0-9a-f]{64}$/);
  const chave = decodeURIComponent(url.pathname);
  if (metodo === "PUT") { const corpo = Buffer.from(init!.body as Buffer); assert.equal(h.get("x-amz-content-sha256"), (await import("node:crypto")).createHash("sha256").update(corpo).digest("hex")); bucket.set(chave, corpo); return new Response("", { status: 200 }); }
  if (metodo === "DELETE") { bucket.delete(chave); return new Response(null, { status: 204 }); }
  return new Response("?", { status: 400 });
};

test("sem as variáveis do S3 tudo segue em disco e nada quebra", async () => {
  assert.equal(S3.s3Ligado(), false);
  assert.deepEqual(await G.sincronizarNuvem(A), { enviadas: 0, falhas: 0, apagadasDaNuvem: 0, localRemovidos: 0 });
  const r = await (await central("/gravacoes/armazenamento", cAdm)).json() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(r.externo.ligado, false);
});

test("com S3: envia a gravação concluída, mantém no disco poucos dias, toca por URL assinada, e a limpeza apaga do bucket", async () => {
  Object.assign(process.env, { GRAVACOES_S3_ENDPOINT: "https://s3.exemplo.test", GRAVACOES_S3_REGION: "regiao-teste", GRAVACOES_S3_BUCKET: "bucket-teste", GRAVACOES_S3_ACCESS_KEY: "AKIATESTE", GRAVACOES_S3_SECRET_KEY: "segredo-super-secreto" });
  S3.definirBuscaS3DeTeste(fingir);
  const c = await nova();
  G.salvarParte(A, c, mot.id, webm("AAAA"), "audio/webm", 0, 15, false);
  G.salvarParte(A, c, mot.id, Buffer.from("BBBB"), "audio/webm", 1, 15, false);
  const emTransmissao = await G.sincronizarNuvem(A, Date.now(), 10 * 60_000);
  assert.equal(emTransmissao.enviadas, 0, "ainda está gravando (pedaço recente): espera concluir");

  // Falha primeiro: erro registrado, nada se perde, tenta de novo no ciclo seguinte.
  falhar = true;
  const f = await G.sincronizarNuvem(A, Date.now() + 20 * 60_000);
  assert.equal(f.falhas, 1); assert.equal(f.enviadas, 0);
  assert.ok(G.listarGravacoes(A, c.id)[0].nuvemErro, "o erro fica no índice");
  falhar = false;
  const ok = await G.sincronizarNuvem(A, Date.now() + 30 * 60_000);
  assert.equal(ok.enviadas, 1);
  const chave = `/bucket-teste/gravacoes/${A}/${c.id}/audio.webm`;
  assert.equal(bucket.get(chave)?.toString("latin1").slice(4), "AAAABBBB", "o bucket recebe a gravação inteira, pedaços juntos");
  assert.equal(G.listarGravacoes(A, c.id)[0].nuvemErro, undefined);
  assert.equal((await G.sincronizarNuvem(A, Date.now() + 40 * 60_000)).enviadas, 0, "não reenvia o que já está lá");

  // Disco: guarda poucos dias (3) e depois tira só a cópia local.
  const arq = path.join(DADOS, "empresas", A, "apps", "gravacoes", c.id, "0.webm");
  assert.equal(fs.existsSync(arq), true);
  await G.sincronizarNuvem(A, Date.now() + 2 * DIA);
  assert.equal(fs.existsSync(arq), true, "antes de 3 dias a cópia local continua");
  const t = await G.sincronizarNuvem(A, Date.now() + 4 * DIA);
  assert.equal(t.localRemovidos, 1);
  assert.equal(fs.existsSync(arq), false, "depois de 3 dias a cópia local sai do disco");
  assert.equal(existeGrav(c.id), true, "o índice fica");

  // Tocar: admin recebe link assinado de curta duração; operador não.
  assert.equal((await central(`/gravacoes/${c.id}/completa`, cOpe)).status, 403);
  const r = await central(`/gravacoes/${c.id}/completa`, cAdm);
  assert.equal(r.status, 302);
  const alvo = new URL(r.headers.get("location")!);
  assert.equal(alvo.host, "s3.exemplo.test");
  assert.equal(alvo.pathname, `/bucket-teste/gravacoes/${A}/${c.id}/audio.webm`);
  assert.ok(Number(alvo.searchParams.get("X-Amz-Expires")) <= 900, "link de poucos minutos");
  assert.match(alvo.searchParams.get("X-Amz-Signature") ?? "", /^[0-9a-f]{64}$/);
  assert.ok(!r.headers.get("location")!.includes("segredo-super-secreto"), "o segredo nunca aparece");
  const baixar = new URL((await central(`/gravacoes/${c.id}/completa?baixar=1`, cAdm)).headers.get("location")!);
  assert.match(baixar.searchParams.get("response-content-disposition") ?? "", /^attachment/);

  // Tela: só números, nenhum segredo.
  const est = await (await central("/gravacoes/armazenamento", cAdm)).json() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(est.externo.ligado, true); assert.equal(est.externo.bucket, "bucket-teste"); assert.equal(est.externo.endpoint, "s3.exemplo.test");
  assert.equal(est.bytesNoExterno, 12); assert.equal(est.bytesNoServidor, 0);
  assert.ok(!JSON.stringify(est).includes("AKIATESTE") && !JSON.stringify(est).includes("segredo-super-secreto"));
  assert.equal((await central("/gravacoes/armazenamento", cOpe)).status, 403);

  // Limpeza: apaga do disco e, no ciclo seguinte, do bucket.
  assert.equal(G.limparGravacoes(A, Date.now() + 100 * DIA), 1);
  assert.equal(bucket.has(chave), true, "ainda não apagou do bucket");
  const lim = await G.sincronizarNuvem(A, Date.now() + 100 * DIA);
  assert.equal(lim.apagadasDaNuvem, 1);
  assert.equal(bucket.has(chave), false, "a limpeza também apaga do bucket");
  assert.ok(chamadas.every((x) => x.auth.length > 0), "toda chamada ao bucket foi assinada");
});

test("apagar do bucket que falha fica pendente e é tentado de novo", async () => {
  const c = await nova();
  G.salvarParte(A, c, mot.id, webm("ZZ"), "audio/webm", 0, 5, false);
  await G.sincronizarNuvem(A, Date.now() + 20 * 60_000);
  G.limparGravacoes(A, Date.now() + 100 * DIA);
  falhar = true;
  assert.equal((await G.sincronizarNuvem(A, Date.now() + 100 * DIA)).apagadasDaNuvem, 0);
  assert.equal(G.armazenamentoDasGravacoes(A).aApagarNoExterno, 1);
  falhar = false;
  assert.equal((await G.sincronizarNuvem(A, Date.now() + 101 * DIA)).apagadasDaNuvem, 1);
  assert.equal(G.armazenamentoDasGravacoes(A).aApagarNoExterno, 0);
  S3.definirBuscaS3DeTeste(null);
  for (const k of ["GRAVACOES_S3_ENDPOINT", "GRAVACOES_S3_REGION", "GRAVACOES_S3_BUCKET", "GRAVACOES_S3_ACCESS_KEY", "GRAVACOES_S3_SECRET_KEY"]) delete process.env[k];
});
