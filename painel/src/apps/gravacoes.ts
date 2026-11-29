// Gravação das corridas (segurança do motorista): o app do motorista grava o áudio (ou o vídeo, se a empresa liberar) em pedaços leves e
// manda ao servidor. O passageiro é avisado de que a corrida é gravada. Só a central (cargo alto) acessa, e cada acesso fica registrado.
// As gravações somem sozinhas depois de N dias, salvo corrida com SOS/ocorrência ou marcada para guardar.
// Fica em DADOS_DIR/empresas/<id>/apps/gravacoes/<corridaId>/ (índice.json + partes).

import fs from "node:fs";
import path from "node:path";
import { arquivo, idCorridaValido, ler, gravar } from "./armazem.ts";
import { esquecerJson } from "../servidor/jsoncache.ts";
import { sosDaCorrida } from "./sos.ts";
import { gerais } from "../config/gerais.ts";
import { cadastroPorId } from "../comum/cadastros.ts";
import { listar } from "../cadastros/armazem.ts";
import { listarProprias } from "../corridas/index.ts";
import { anotar } from "../crm2/auditoria.ts";

export interface ConfigGravacao { ativa: boolean; obrigatoria: boolean; video: boolean; dias: number; diasRetidas: number; diasNoAparelho: number }
export const GRAVACAO_PADRAO: ConfigGravacao = { ativa: true, obrigatoria: false, video: false, dias: 90, diasRetidas: 365, diasNoAparelho: 3 };

/** Configuração da empresa: Configurações › Gerais › Regras do motorista (o arquivo ajustes.json › gravacao ainda vale, se existir, para quem já usava). */
export function configGravacao(empresaId: string): ConfigGravacao {
  let doPainel: Partial<ConfigGravacao> = {};
  try { doPainel = gerais(empresaId).motorista.gravacao; } catch { /* sem configuração: valem os padrões */ }
  const a = { ...doPainel, ...(ler<{ gravacao?: Partial<ConfigGravacao> }>(arquivo(empresaId, "ajustes.json"), {}).gravacao ?? {}) };
  const dias = Number(a.dias);
  return {
    ativa: a.ativa ?? GRAVACAO_PADRAO.ativa, obrigatoria: !!a.obrigatoria && (a.ativa ?? true), video: !!a.video,
    dias: Number.isFinite(dias) ? Math.min(3650, Math.max(1, Math.round(dias))) : GRAVACAO_PADRAO.dias,
    diasRetidas: Number.isFinite(Number(a.diasRetidas)) ? Math.min(3650, Math.max(1, Math.round(Number(a.diasRetidas)))) : GRAVACAO_PADRAO.diasRetidas,
    diasNoAparelho: Number.isFinite(Number(a.diasNoAparelho)) ? Math.min(30, Math.max(1, Math.round(Number(a.diasNoAparelho)))) : GRAVACAO_PADRAO.diasNoAparelho,
  };
}

export interface ParteGravacao { n: number; tipo: string; bytes: number; segundos: number; em: string }
export interface MotivoRetencao { tipo: "sos" | "reclamacao" | "cancelamento_problema"; em: string }
export interface IndiceGravacao {
  corridaId: string; os: string; motoristaId: string; consentimento: { em: string; video: boolean };
  /** Retida à mão (cadeado): a limpeza nunca apaga, até alguém soltar. */ guardar: boolean; guardarPor?: string; guardarEm?: string;
  /** Retida sozinha por ocorrência na corrida (SOS, reclamação/denúncia, cancelamento por problema). */ motivos?: MotivoRetencao[];
  /** Quem reteve e soltou, e quando. */ historico?: Array<{ em: string; por: string; acao: "reteve" | "soltou" }>;
  partes: ParteGravacao[]; acessos: Array<{ em: string; por: string }>;
}
export const ROTULO_MOTIVO: Record<MotivoRetencao["tipo"], string> = { sos: "SOS na corrida", reclamacao: "Reclamação ou denúncia", cancelamento_problema: "Cancelamento por problema" };

const MAX_PARTE = 12 * 1024 * 1024;
const TIPOS: Record<string, string> = { "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "video/mp4": "mp4" };
const pasta = (empresaId: string, corridaId: string) => { if (!idCorridaValido(corridaId)) throw new Error("Corrida inválida."); return arquivo(empresaId, "gravacoes", corridaId); };
const arqIndice = (empresaId: string, corridaId: string) => path.join(pasta(empresaId, corridaId), "indice.json");

/** Recebe um pedaço da gravação (continuação do mesmo arquivo: só o primeiro pedaço traz o cabeçalho). */
export function salvarParte(empresaId: string, corrida: { id: string; os: string }, motoristaId: string, buf: Buffer, mime: string, n: number, segundos: number, video: boolean): ParteGravacao {
  const cfg = configGravacao(empresaId);
  if (!cfg.ativa) throw new Error("A empresa não usa gravação das corridas.");
  if (video && !cfg.video) throw new Error("A empresa só libera gravação de áudio.");
  const tipo = mime.split(";")[0].trim().toLowerCase();
  if (!TIPOS[tipo]) throw new Error("Formato de gravação não aceito.");
  if (!buf.length) throw new Error("Pedaço vazio.");
  if (buf.length > MAX_PARTE) throw new Error("Pedaço grande demais.");
  if (!Number.isInteger(n) || n < 0 || n > 5000) throw new Error("Número do pedaço inválido.");
  if (n === 0 && tipo.endsWith("webm") && buf.readUInt32BE(0) !== 0x1a45dfa3) throw new Error("Arquivo de gravação inválido.");
  const dir = pasta(empresaId, corrida.id);
  fs.mkdirSync(dir, { recursive: true });
  const idx = structuredClone(ler<IndiceGravacao>(arqIndice(empresaId, corrida.id), { corridaId: corrida.id, os: corrida.os, motoristaId, consentimento: { em: new Date().toISOString(), video }, guardar: false, partes: [], acessos: [] }));
  if (idx.motoristaId !== motoristaId) throw new Error("Esta gravação é de outro motorista.");
  const parte: ParteGravacao = { n, tipo, bytes: buf.length, segundos: Math.max(0, Math.min(3600, Math.round(segundos) || 0)), em: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, `${n}.${TIPOS[tipo]}`), buf);
  idx.partes = [...idx.partes.filter((p) => p.n !== n), parte].sort((a, b) => a.n - b.n);
  gravar(arqIndice(empresaId, corrida.id), idx);
  return parte;
}

/** Lista das corridas que têm gravação (para o painel), da mais nova para a mais antiga. */
export function listarGravacoes(empresaId: string, corridaId?: string): IndiceGravacao[] {
  const raiz = arquivo(empresaId, "gravacoes");
  if (!fs.existsSync(raiz)) return [];
  const ids = corridaId ? [corridaId] : fs.readdirSync(raiz);
  return ids.filter(idCorridaValido).map((id) => ler<IndiceGravacao | null>(arqIndice(empresaId, id), null)).filter((x): x is IndiceGravacao => !!x)
    .sort((a, b) => (b.partes.at(-1)?.em ?? "").localeCompare(a.partes.at(-1)?.em ?? ""));
}

/** Arquivo de um pedaço, registrando quem viu (cada acesso fica no índice). */
export function abrirParte(empresaId: string, corridaId: string, n: number, por: string): { caminho: string; mime: string } | null {
  const lido = ler<IndiceGravacao | null>(arqIndice(empresaId, corridaId), null);
  const idx = lido ? structuredClone(lido) : null;
  const p = idx?.partes.find((x) => x.n === n);
  if (!idx || !p) return null;
  const caminho = path.join(pasta(empresaId, corridaId), `${n}.${TIPOS[p.tipo]}`);
  if (!fs.existsSync(caminho)) return null;
  idx.acessos = [...idx.acessos, { em: new Date().toISOString(), por: por.slice(0, 120) }].slice(-500);
  gravar(arqIndice(empresaId, corridaId), idx);
  return { caminho, mime: p.tipo };
}

/** Já chegou algum pedaço desta corrida? (o aviso "Esta corrida é gravada" do passageiro só vale se sim) */
export function temGravacao(empresaId: string, corridaId: string): boolean {
  try { return idCorridaValido(corridaId) && fs.existsSync(arqIndice(empresaId, corridaId)); } catch { return false; }
}

/** A gravação inteira (os pedaços em ordem, como um arquivo só), registrando quem abriu. */
export function abrirCompleta(empresaId: string, corridaId: string, por: string): { dados: Buffer; mime: string; extensao: string } | null {
  const lido = ler<IndiceGravacao | null>(arqIndice(empresaId, corridaId), null);
  const idx = lido ? structuredClone(lido) : null;
  if (!idx?.partes.length) return null;
  const blocos: Buffer[] = [];
  for (const p of idx.partes) {
    const caminho = path.join(pasta(empresaId, corridaId), `${p.n}.${TIPOS[p.tipo]}`);
    if (fs.existsSync(caminho)) blocos.push(fs.readFileSync(caminho));
  }
  if (!blocos.length) return null;
  idx.acessos = [...idx.acessos, { em: new Date().toISOString(), por: por.slice(0, 120) }].slice(-500);
  gravar(arqIndice(empresaId, corridaId), idx);
  return { dados: Buffer.concat(blocos), mime: idx.partes[0].tipo, extensao: TIPOS[idx.partes[0].tipo] };
}

const PROBLEMA = /problema|seguran|agress|amea[cç]|assalt|perig|acident|den[uú]nci|briga|embriag|ass[eé]dio|viol[eê]n/i;

/** Ocorrências por corrida: SOS, reclamação/denúncia (cadastro de ocorrências) e cancelamento por problema. */
function ocorrenciasDasCorridas(empresaId: string): Map<string, MotivoRetencao["tipo"][]> {
  const m = new Map<string, MotivoRetencao["tipo"][]>();
  const poe = (id: string, t: MotivoRetencao["tipo"]) => { const l = m.get(id) ?? []; if (!l.includes(t)) l.push(t); m.set(id, l); };
  for (const id of sosDaCorrida(empresaId)) poe(id, "sos");
  const corridas = listarProprias(empresaId), porOs = new Map(corridas.map((c) => [String(c.os), c.id]));
  for (const r of listar(empresaId, cadastroPorId("ocorrencias")!)) { const id = porOs.get(String(r.os ?? "")); if (id) poe(id, "reclamacao"); }
  for (const c of corridas) if (c.status === "cancelada" && PROBLEMA.test(String(c.motivoCancelamento ?? ""))) poe(c.id, "cancelamento_problema");
  return m;
}

/** Grava no índice os motivos novos (a gravação "fica retida sozinha") e devolve o índice atualizado. */
function aplicarMotivos(empresaId: string, idx: IndiceGravacao, achados: Map<string, MotivoRetencao["tipo"][]>): IndiceGravacao {
  const novos = (achados.get(idx.corridaId) ?? []).filter((t) => !(idx.motivos ?? []).some((x) => x.tipo === t));
  if (!novos.length) return idx;
  const atualizado = { ...idx, motivos: [...(idx.motivos ?? []), ...novos.map((tipo) => ({ tipo, em: new Date().toISOString() }))] };
  try { gravar(arqIndice(empresaId, idx.corridaId), atualizado); } catch { /* segue com o valor em memória */ }
  return atualizado;
}

/** Situação da retenção: retida (à mão ou por ocorrência) e a data prevista de exclusão (null = sem prazo, retida à mão). */
export interface SituacaoRetencao { retida: boolean; manual: boolean; por: string; em: string; motivos: Array<{ tipo: string; rotulo: string; em: string }>; excluirEm: string | null }
export function situacaoRetencao(idx: IndiceGravacao, cfg: ConfigGravacao): SituacaoRetencao {
  const ultima = Date.parse(idx.partes.at(-1)?.em ?? idx.consentimento.em);
  const motivos = (idx.motivos ?? []).map((x) => ({ tipo: x.tipo, rotulo: ROTULO_MOTIVO[x.tipo], em: x.em }));
  const dias = motivos.length ? cfg.diasRetidas : cfg.dias;
  return { retida: idx.guardar || motivos.length > 0, manual: !!idx.guardar, por: idx.guardarPor ?? "", em: idx.guardarEm ?? "", motivos, excluirEm: idx.guardar ? null : new Date(ultima + dias * 86_400_000).toISOString() };
}

/** Retém (cadeado) ou solta a gravação. Fica no histórico do índice e na auditoria. */
export function marcarParaGuardar(empresaId: string, corridaId: string, guardar: boolean, por = "painel") {
  const lido = ler<IndiceGravacao | null>(arqIndice(empresaId, corridaId), null);
  if (!lido) throw new Error("Gravação não encontrada.");
  const idx = structuredClone(lido);
  if (!!idx.guardar === guardar) return idx;
  const em = new Date().toISOString();
  idx.guardar = guardar;
  idx.guardarPor = guardar ? por.slice(0, 120) : ""; idx.guardarEm = guardar ? em : "";
  idx.historico = [...(idx.historico ?? []), { em, por: por.slice(0, 120), acao: (guardar ? "reteve" : "soltou") as "reteve" | "soltou" }].slice(-100);
  gravar(arqIndice(empresaId, corridaId), idx);
  try { anotar(empresaId, por.slice(0, 120), { entidade: "gravacao", entidade_id: corridaId, entidade_nome: `OS ${idx.os}`, acao: guardar ? "reteve" : "soltou", campos: ["guardar"], antigo: { guardar: !guardar }, novo: { guardar } }); } catch { /* auditoria é um extra */ }
  return idx;
}

/**
 * Apaga as gravações mais velhas que o prazo da empresa. Nunca apaga a retida à mão (cadeado), e a de corrida com ocorrência
 * (SOS, reclamação/denúncia, cancelamento por problema) só depois do prazo das retidas (padrão 1 ano).
 */
export function limparGravacoes(empresaId: string, agora = Date.now()): number {
  const cfg = configGravacao(empresaId);
  const achados = ocorrenciasDasCorridas(empresaId);
  let apagadas = 0;
  for (const bruto of listarGravacoes(empresaId)) {
    const idx = aplicarMotivos(empresaId, bruto, achados);
    const sit = situacaoRetencao(idx, cfg);
    if (sit.excluirEm === null || !(Date.parse(sit.excluirEm) < agora)) continue;
    fs.rmSync(pasta(empresaId, idx.corridaId), { recursive: true, force: true });
    esquecerJson(arqIndice(empresaId, idx.corridaId));
    apagadas++;
  }
  return apagadas;
}

/** Lista para o painel: já com os motivos de ocorrência aplicados e a situação da retenção de cada uma. */
export function gravacoesComRetencao(empresaId: string, corridaId?: string) {
  const cfg = configGravacao(empresaId), achados = ocorrenciasDasCorridas(empresaId);
  return listarGravacoes(empresaId, corridaId).map((g) => { const idx = aplicarMotivos(empresaId, g, achados); return { ...idx, retencao: situacaoRetencao(idx, cfg) }; });
}
