// Cadastro › Cidades: os locais de atuação da empresa.
//  - Cidade ligada a uma FILIAL: ganha uma área desenhada no mapa (o limite) e essa área passa a cobrir a filial
//    (a mesma lista de áreas da tela Áreas e das áreas de cobertura da filial).
//  - Cidade ligada à central PRINCIPAL: fica sem área; serve só para o motorista escolher a região no app.
// As cidades cadastradas também entram na lista de cidades atendidas (escolha de cidade nos apps e no bot).
// Arquivo: DADOS_DIR/empresas/<id>/config/cidades.json. Na primeira leitura, nasce das cidades das filiais que já existem.

import crypto from "node:crypto";
import { gravarConfig, lerConfig } from "../config/armazem.ts";
import { atualizarFilial, filial, listarFiliais } from "../filiais/filiais.ts";
import { areas, removerArea, salvarArea, type Ponto } from "../gestao/regras.ts";
import { idValido } from "../servidor/dados.ts";

export interface Cidade {
  id: string; uf: string; nome: string;
  /** Código do município no IBGE (7 dígitos) ou vazio. */ ibge: string;
  /** Filial responsável; vazio = central principal (cidade sem área). */ filialId: string;
  /** Área desenhada (só quando há filial). */ areaId: string;
  criadaEm: string;
}
export interface CidadeVista extends Cidade { filialNome: string; poligono: Ponto[]; cor: string }

export class ErroCidade extends Error { constructor(msg: string, public status = 400) { super(msg); } }

export const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"] as const;
const limpo = (v: unknown, max: number) => String(v ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
const exigirEmpresa = (e: string) => { if (!idValido(e)) throw new ErroCidade("Empresa inválida."); };
const nomeDaArea = (c: { nome: string; uf: string }) => `Cidade: ${c.nome} ${c.uf}`;

const gravar = (empresaId: string, cidades: Cidade[]) => gravarConfig(empresaId, "cidades", { cidades });

function ler(empresaId: string): Cidade[] {
  const bruto = lerConfig<{ cidades?: Cidade[] } | null>(empresaId, "cidades", null);
  if (bruto && Array.isArray(bruto.cidades)) return bruto.cidades;
  // Primeira vez: carrega as cidades das filiais atuais (uma cidade por nome+UF), para não começar vazio.
  const vistas = new Set<string>(), lista: Cidade[] = [];
  for (const f of listarFiliais(empresaId)) {
    const nome = limpo(f.cidade, 80), uf = limpo(f.uf, 2).toUpperCase();
    const chave = `${nome.toLowerCase()}|${uf}`;
    if (!nome || vistas.has(chave)) continue;
    vistas.add(chave);
    lista.push({ id: crypto.randomUUID(), uf, nome, ibge: "", filialId: f.id, areaId: f.areaIds[0] ?? "", criadaEm: new Date().toISOString() });
  }
  gravar(empresaId, lista);
  return lista;
}

export function listarCidades(empresaId: string): CidadeVista[] {
  exigirEmpresa(empresaId);
  const fs = new Map(listarFiliais(empresaId).map((f) => [f.id, f.nome]));
  const as = new Map(areas(empresaId).map((a) => [a.id, a]));
  return ler(empresaId).map((c) => ({ ...c, filialNome: c.filialId ? fs.get(c.filialId) ?? "" : "", poligono: as.get(c.areaId)?.poligono ?? [], cor: as.get(c.areaId)?.cor ?? "Laranja" }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

export function cidade(empresaId: string, id: string): CidadeVista | null { return listarCidades(empresaId).find((c) => c.id === id) ?? null; }

/** Põe/tira a área da lista de cobertura da filial. */
function cobertura(empresaId: string, filialId: string, areaId: string, ligar: boolean) {
  const f = filialId ? filial(empresaId, filialId) : null;
  if (!f || !areaId) return;
  const ids = new Set(f.areaIds);
  if (ligar) ids.add(areaId); else ids.delete(areaId);
  atualizarFilial(empresaId, filialId, { areaIds: [...ids] });
}

function dados(d: Record<string, unknown>, empresaId: string) {
  const uf = limpo(d.uf, 2).toUpperCase();
  if (!(UFS as readonly string[]).includes(uf)) throw new ErroCidade("Escolha o estado.");
  const nome = limpo(d.nome, 80);
  if (nome.length < 2) throw new ErroCidade("Escolha a cidade.");
  const ibge = /^\d{7}$/.test(String(d.ibge ?? "")) ? String(d.ibge) : "";
  const filialId = limpo(d.filialId, 80);
  if (filialId && !filial(empresaId, filialId)) throw new ErroCidade("Central associada não encontrada.");
  return { uf, nome, ibge, filialId };
}

/** Cria ou altera a cidade e a sua área (cor e polígono só valem com filial; na central principal a área some). */
export function salvarCidade(empresaId: string, d: Record<string, unknown>, id?: string): CidadeVista {
  exigirEmpresa(empresaId);
  const lista = ler(empresaId);
  const atual = id ? lista.find((c) => c.id === id) : undefined;
  if (id && !atual) throw new ErroCidade("Cidade não encontrada.", 404);
  const v = dados(d, empresaId);
  if (lista.some((c) => c.id !== id && c.uf === v.uf && c.nome.toLowerCase() === v.nome.toLowerCase())) throw new ErroCidade("Esta cidade já está cadastrada.");
  let areaId = atual?.areaId ?? "";
  if (!v.filialId) {
    // Central principal: sem área.
    if (areaId) { cobertura(empresaId, atual!.filialId, areaId, false); try { removerArea(empresaId, areaId); } catch { /* já não existia */ } areaId = ""; }
  } else {
    const anterior = areas(empresaId).find((a) => a.id === areaId);
    const poligono = Array.isArray(d.poligono) ? d.poligono : anterior?.poligono ?? [];
    const cor = limpo(d.cor, 20) || anterior?.cor || "Laranja";
    if (atual?.filialId && atual.filialId !== v.filialId && areaId) cobertura(empresaId, atual.filialId, areaId, false);
    try {
      const a = salvarArea(empresaId, { id: anterior ? areaId : undefined, nome: nomeDaArea(v), poligono, cor, prioridade: 1 });
      areaId = a.id;
    } catch (e) { throw new ErroCidade(e instanceof Error ? e.message : "Não foi possível gravar a área."); }
    cobertura(empresaId, v.filialId, areaId, true);
  }
  const nova: Cidade = { id: atual?.id ?? crypto.randomUUID(), ...v, areaId, criadaEm: atual?.criadaEm ?? new Date().toISOString() };
  gravar(empresaId, atual ? lista.map((c) => (c.id === nova.id ? nova : c)) : [...lista, nova]);
  return cidade(empresaId, nova.id)!;
}

export function removerCidade(empresaId: string, id: string) {
  exigirEmpresa(empresaId);
  const lista = ler(empresaId);
  const c = lista.find((x) => x.id === id);
  if (!c) throw new ErroCidade("Cidade não encontrada.", 404);
  if (c.areaId) { cobertura(empresaId, c.filialId, c.areaId, false); try { removerArea(empresaId, c.areaId); } catch { /* já removida */ } }
  gravar(empresaId, lista.filter((x) => x.id !== id));
}

/** Cidades cadastradas no formato de "cidades atendidas" (apps e bot). Só as com código do IBGE. */
export function cidadesCadastradas(empresaId: string): Array<{ codigo: string; nome: string; uf: string }> {
  if (!idValido(empresaId)) return [];
  try { return ler(empresaId).filter((c) => c.ibge).map((c) => ({ codigo: c.ibge, nome: c.nome, uf: c.uf })); } catch { return []; }
}
