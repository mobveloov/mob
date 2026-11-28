// Cadastro › Cidades: criar, alterar e excluir; a área da cidade passa a cobrir a filial; central principal fica sem área;
// as cidades cadastradas entram nas cidades atendidas (apps e bot); a primeira leitura nasce das filiais que já existem.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), "painel-cidades-"));
process.env.DADOS_DIR = DADOS;
process.env.NODE_ENV = "test";
process.env.SESSAO_SEGREDO = "p".repeat(40);
delete process.env.BANCO_ARQUIVO;

const express = (await import("express")).default;
const D = await import("../src/servidor/dados.ts");
const B = await import("../src/servidor/banco.ts");
const F = await import("../src/filiais/filiais.ts");
const C = await import("../src/cidades/cidades.ts");
const { rotasCidades } = await import("../src/cidades/rotas.ts");
const { cidadesAtendidas } = await import("../src/enderecos/index.ts");
const { areas } = await import("../src/gestao/regras.ts");
const { centroDoMapa } = await import("../src/filiais/centro.ts");

const E = D.criarEmpresa("Cidades Um");
const E2 = D.criarEmpresa("Cidades Dois");

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.ctx = { empresaId: String(req.headers["x-empresa"] ?? E.id), usuario: { email: "t@t.test" } } as never; next(); });
app.use("/api/cidades", rotasCidades);
const servidor = app.listen(0);
const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/cidades`;
test.after(() => { servidor.closeAllConnections(); servidor.close(); B.fecharBanco(); fs.rmSync(DADOS, { recursive: true, force: true }); });
const pedir = (metodo: string, url = "", corpo?: unknown, empresa = E.id) =>
  fetch(base + url, { method: metodo, headers: { "content-type": "application/json", "x-empresa": empresa }, body: corpo ? JSON.stringify(corpo) : undefined })
    .then(async (r) => ({ status: r.status, corpo: (await r.json()) as Record<string, any> }));

const POLIGONO = [[-22.18, -47.40], [-22.18, -47.35], [-22.22, -47.35], [-22.22, -47.40]];

test("primeira leitura carrega as cidades das filiais que já existem", async () => {
  F.criarFilial(E.id, { nome: "Filial Leme", cidade: "Leme", uf: "SP", lat: -22.18, lng: -47.38 }, "t");
  F.criarFilial(E.id, { nome: "Filial Franca", cidade: "Franca", uf: "SP" }, "t");
  const r = await pedir("GET");
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.cidades.map((c: any) => c.nome), ["Franca", "Leme"]);
  assert.ok(r.corpo.cidades.every((c: any) => c.filialId), "cada cidade nasce ligada à sua filial");
  assert.equal(r.corpo.ufs.length, 27);
});

test("criar cidade ligada à filial cria a área e ela passa a cobrir a filial; editar muda o polígono; excluir remove tudo", async () => {
  const f = F.criarFilial(E.id, { nome: "Filial Pira", cidade: "Pirassununga", uf: "SP" }, "t");
  const c = await pedir("POST", "", { uf: "SP", nome: "Pirassununga", ibge: "3538709", filialId: f.id, poligono: POLIGONO, cor: "Azul" });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  const id = c.corpo.cidade.id, areaId = c.corpo.cidade.areaId;
  assert.ok(areaId);
  const a = areas(E.id).find((x) => x.id === areaId)!;
  assert.equal(a.poligono.length, 4);
  assert.equal(a.cor, "Azul");
  assert.ok(F.filial(E.id, f.id)!.areaIds.includes(areaId), "a área cobre a filial");
  assert.ok(centroDoMapa(E.id, f.id), "o mapa da filial usa a área");

  const e = await pedir("PUT", `/${id}`, { uf: "SP", nome: "Pirassununga", ibge: "3538709", filialId: f.id, poligono: POLIGONO.slice(0, 3), cor: "Verde" });
  assert.equal(e.status, 200);
  assert.equal(areas(E.id).find((x) => x.id === areaId)!.poligono.length, 3);
  assert.equal(areas(E.id).find((x) => x.id === areaId)!.cor, "Verde");
  assert.equal(e.corpo.cidade.areaId, areaId, "a mesma área é atualizada, não duplicada");

  const x = await pedir("DELETE", `/${id}`);
  assert.equal(x.status, 200);
  assert.ok(!areas(E.id).some((y) => y.id === areaId), "a área some");
  assert.ok(!F.filial(E.id, f.id)!.areaIds.includes(areaId), "a filial perde a cobertura");
  assert.ok(!(await pedir("GET")).corpo.cidades.some((y: any) => y.id === id));
});

test("central principal: cidade sem área; trocar para a principal apaga a área", async () => {
  const p = await pedir("POST", "", { uf: "SP", nome: "Sertãozinho", ibge: "3551702", filialId: "" });
  assert.equal(p.status, 201);
  assert.equal(p.corpo.cidade.areaId, "");
  assert.equal(p.corpo.cidade.filialNome, "");

  const f = F.criarFilial(E.id, { nome: "Filial Jabo", cidade: "Jaboticabal", uf: "SP" }, "t");
  const c = await pedir("POST", "", { uf: "SP", nome: "Jaboticabal", ibge: "3524303", filialId: f.id, poligono: POLIGONO });
  const areaId = c.corpo.cidade.areaId;
  assert.ok(areaId);
  const t = await pedir("PUT", `/${c.corpo.cidade.id}`, { uf: "SP", nome: "Jaboticabal", ibge: "3524303", filialId: "" });
  assert.equal(t.corpo.cidade.areaId, "");
  assert.ok(!areas(E.id).some((y) => y.id === areaId));
  assert.ok(!F.filial(E.id, f.id)!.areaIds.includes(areaId));
});

test("validações: estado, cidade, repetida, central inexistente, polígono com 2 pontos", async () => {
  assert.equal((await pedir("POST", "", { uf: "XX", nome: "Leme" })).status, 400);
  assert.equal((await pedir("POST", "", { uf: "SP", nome: "" })).status, 400);
  assert.equal((await pedir("POST", "", { uf: "SP", nome: "Sertãozinho" })).status, 400, "repetida");
  assert.equal((await pedir("POST", "", { uf: "SP", nome: "Itápolis", filialId: "nao-existe" })).status, 400);
  const f = F.criarFilial(E.id, { nome: "Filial Ita", cidade: "Itápolis", uf: "SP" }, "t");
  assert.equal((await pedir("POST", "", { uf: "SP", nome: "Itápolis", filialId: f.id, poligono: [[-21, -48], [-21.1, -48]] })).status, 400);
  assert.equal((await pedir("PUT", "/nao-existe", { uf: "SP", nome: "Leme" })).status, 404);
});

test("as cidades com código do IBGE entram nas cidades atendidas (apps e bot)", async () => {
  const nomes = cidadesAtendidas(E.id).map((c) => `${c.codigo}:${c.nome}`);
  assert.ok(nomes.includes("3551702:Sertãozinho"), nomes.join(","));
  assert.equal(cidadesAtendidas(E2.id).length, 0, "outra empresa não vê");
});

test("uma empresa não vê nem mexe nas cidades de outra", async () => {
  const lista = await pedir("GET", "", undefined, E2.id);
  assert.deepEqual(lista.corpo.cidades, []);
  const alheia = (await pedir("GET")).corpo.cidades[0];
  assert.equal((await pedir("DELETE", `/${alheia.id}`, undefined, E2.id)).status, 404);
  assert.equal((await pedir("PUT", `/${alheia.id}`, { uf: "SP", nome: "Qualquer" }, E2.id)).status, 404);
});
