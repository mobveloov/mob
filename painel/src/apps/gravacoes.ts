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
import { apagarObjeto, enviarObjeto, resumoS3, s3Ligado, urlParaBaixar } from "./s3.ts";

export interface ConfigGravacao { ativa: boolean; obrigatoria: boolean; video: boolean; dias: number; diasVideo: number; diasRetidas: number; diasNoAparelho: number; diasNoServidor: number }
export const GRAVACAO_PADRAO: ConfigGravacao = { ativa: true, obrigatoria: false, video: true, dias: 90, diasVideo: 30, diasRetidas: 365, diasNoAparelho: 3, diasNoServidor: 3 };

/** Configuração da empresa: Configurações › Gerais › Regras do motorista (o arquivo ajustes.json › gravacao ainda vale, se existir, para quem já usava). */
export function configGravacao(empresaId: string): ConfigGravacao {
  let doPainel: Partial<ConfigGravacao> = {};
  try { doPainel = gerais(empresaId).motorista.gravacao; } catch { /* sem configuração: valem os padrões */ }
  const a = { ...doPainel, ...(ler<{ gravacao?: Partial<ConfigGravacao> }>(arquivo(empresaId, "ajustes.json"), {}).gravacao ?? {}) };
  const dias = Number(a.dias);
  return {
    ativa: a.ativa ?? GRAVACAO_PADRAO.ativa, obrigatoria: !!a.obrigatoria && (a.ativa ?? true), video: !!a.video,
    dias: Number.isFinite(dias) ? Math.min(3650, Math.max(1, Math.round(dias))) : GRAVACAO_PADRAO.dias,
    diasVideo: Number.isFinite(Number(a.diasVideo)) ? Math.min(3650, Math.max(1, Math.round(Number(a.diasVideo)))) : GRAVACAO_PADRAO.diasVideo,
    diasNoServidor: Number.isFinite(Number(a.diasNoServidor)) ? Math.min(365, Math.max(1, Math.round(Number(a.diasNoServidor)))) : GRAVACAO_PADRAO.diasNoServidor,
    diasRetidas: Number.isFinite(Number(a.diasRetidas)) ? Math.min(3650, Math.max(1, Math.round(Number(a.diasRetidas)))) : GRAVACAO_PADRAO.diasRetidas,
    diasNoAparelho: Number.isFinite(Number(a.diasNoAparelho)) ? Math.min(30, Math.max(1, Math.round(Number(a.diasNoAparelho)))) : GRAVACAO_PADRAO.diasNoAparelho,
  };
}

export interface ParteGravacao { n: number; tipo: string; bytes: number; segundos: number; em: string; /** false = a cópia local já saiu do disco (está só no armazenamento externo). */ local?: boolean; /** Passou do prazo e foi apagada. */ apagada?: boolean }
export interface ObjetoNuvem { chave: string; bytes: number; em: string }
export interface MotivoRetencao { tipo: "sos" | "reclamacao" | "cancelamento_problema"; em: string }
export interface IndiceGravacao {
  corridaId: string; os: string; motoristaId: string; consentimento: { em: string; video: boolean };
  /** Retida à mão (cadeado): a limpeza nunca apaga, até alguém soltar. */ guardar: boolean; guardarPor?: string; guardarEm?: string;
  /** Retida sozinha por ocorrência na corrida (SOS, reclamação/denúncia, cancelamento por problema). */ motivos?: MotivoRetencao[];
  /** Quem reteve e soltou, e quando. */ historico?: Array<{ em: string; por: string; acao: "reteve" | "soltou" }>;
  partes: ParteGravacao[]; acessos: Array<{ em: string; por: string }>;
  /** Cópia no armazenamento externo (S3), uma por tipo: o áudio e o vídeo têm prazos e arquivos próprios. */ nuvem?: Partial<Record<"audio" | "video", ObjetoNuvem>>;
  /** Último erro ao enviar ao armazenamento externo (o envio é tentado de novo no próximo ciclo). */ nuvemErro?: { em: string; msg: string };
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

/** Arquivo de um pedaço que ainda está no disco, registrando quem viu (cada acesso fica no índice). */
export function abrirParte(empresaId: string, corridaId: string, n: number, por: string): { caminho: string; mime: string } | null {
  const lido = ler<IndiceGravacao | null>(arqIndice(empresaId, corridaId), null);
  const idx = lido ? structuredClone(lido) : null;
  const p = idx?.partes.find((x) => x.n === n);
  if (!idx || !p || p.apagada) return null;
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

export type Tipo = "audio" | "video";
export const tipoDaParte = (p: { tipo: string }): Tipo => (p.tipo.startsWith("video/") ? "video" : "audio");
const vivas = (idx: IndiceGravacao, t?: Tipo) => idx.partes.filter((p) => !p.apagada && (!t || tipoDaParte(p) === t));
const arqParte = (empresaId: string, corridaId: string, p: ParteGravacao) => path.join(pasta(empresaId, corridaId), `${p.n}.${TIPOS[p.tipo]}`);
const noDisco = (empresaId: string, corridaId: string, p: ParteGravacao) => p.local !== false && fs.existsSync(arqParte(empresaId, corridaId, p));

/** Lê o índice, aplica a mudança e grava (em cima do que está no disco agora, para não perder pedaços que chegaram no meio). */
function alterarIndice(empresaId: string, corridaId: string, fn: (idx: IndiceGravacao) => void): IndiceGravacao | null {
  const lido = ler<IndiceGravacao | null>(arqIndice(empresaId, corridaId), null);
  if (!lido) return null;
  const idx = structuredClone(lido);
  fn(idx);
  gravar(arqIndice(empresaId, corridaId), idx);
  return idx;
}

export type CompletaPronta = { dados: Buffer; mime: string; extensao: string } | { url: string } | null;
/**
 * A gravação inteira (os pedaços em ordem, como um arquivo só), registrando quem abriu. Se os pedaços já saíram do disco
 * (foram para o armazenamento externo), devolve um link assinado de poucos minutos para tocar direto de lá.
 */
export function abrirCompleta(empresaId: string, corridaId: string, por: string, tipoPedido?: Tipo, baixar = false): CompletaPronta {
  const lido = ler<IndiceGravacao | null>(arqIndice(empresaId, corridaId), null);
  const idx = lido ? structuredClone(lido) : null;
  if (!idx) return null;
  const tipos = (["video", "audio"] as Tipo[]).filter((t) => (!tipoPedido || tipoPedido === t) && (vivas(idx, t).length || idx.nuvem?.[t]));
  const t = tipos[0];
  if (!t) return null;
  const partes = vivas(idx, t);
  const registrar = () => { idx.acessos = [...idx.acessos, { em: new Date().toISOString(), por: por.slice(0, 120) }].slice(-500); gravar(arqIndice(empresaId, corridaId), idx); };
  const mime = partes[0]?.tipo ?? (t === "video" ? "video/webm" : "audio/webm");
  const extensao = TIPOS[mime] ?? "webm";
  const naNuvem = idx.nuvem?.[t];
  const todasNoDisco = partes.length > 0 && partes.every((p) => noDisco(empresaId, corridaId, p));
  if (!todasNoDisco && naNuvem && s3Ligado()) {
    registrar();
    return { url: urlParaBaixar(naNuvem.chave, { nome: `gravacao-${corridaId.slice(0, 8)}.${extensao}`, baixar, mime }) };
  }
  const blocos = partes.filter((p) => noDisco(empresaId, corridaId, p)).map((p) => fs.readFileSync(arqParte(empresaId, corridaId, p)));
  if (!blocos.length) return null;
  registrar();
  return { dados: Buffer.concat(blocos), mime, extensao };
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

/**
 * Situação da retenção. Cada parte tem o seu prazo: o áudio vale `dias` (90) e o vídeo `diasVideo` (30). Retida por ocorrência vale
 * `diasRetidas` (1 ano) para os dois. Retida à mão (cadeado) fica sem prazo (null).
 */
export interface SituacaoRetencao {
  retida: boolean; manual: boolean; por: string; em: string; motivos: Array<{ tipo: string; rotulo: string; em: string }>;
  /** Primeira exclusão prevista (a mais próxima), ou null. */ excluirEm: string | null;
  excluirAudioEm: string | null; excluirVideoEm: string | null; temAudio: boolean; temVideo: boolean;
}
export function situacaoRetencao(idx: IndiceGravacao, cfg: ConfigGravacao): SituacaoRetencao {
  const motivos = (idx.motivos ?? []).map((x) => ({ tipo: x.tipo, rotulo: ROTULO_MOTIVO[x.tipo], em: x.em }));
  const prazo = (t: Tipo) => {
    const partes = vivas(idx, t);
    if (!partes.length || idx.guardar) return null;
    const ultima = Date.parse(partes.at(-1)!.em);
    const dias = motivos.length ? cfg.diasRetidas : t === "video" ? cfg.diasVideo : cfg.dias;
    return new Date(ultima + dias * 86_400_000).toISOString();
  };
  const a = prazo("audio"), v = prazo("video");
  const proxima = [a, v].filter((x): x is string => !!x).sort()[0] ?? null;
  return { retida: idx.guardar || motivos.length > 0, manual: !!idx.guardar, por: idx.guardarPor ?? "", em: idx.guardarEm ?? "", motivos, excluirEm: proxima, excluirAudioEm: a, excluirVideoEm: v, temAudio: vivas(idx, "audio").length > 0, temVideo: vivas(idx, "video").length > 0 };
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

// ------------------------------------------------------------------ limpeza

/** Chaves do armazenamento externo que ainda precisam ser apagadas (a limpeza local não espera a rede). */
const arqPendentes = (empresaId: string) => arquivo(empresaId, "gravacoes", "_apagar.json");
const pendentesParaApagar = (empresaId: string) => ler<string[]>(arqPendentes(empresaId), []);
function juntarPendentes(empresaId: string, chaves: string[]) {
  if (!chaves.length) return;
  fs.mkdirSync(arquivo(empresaId, "gravacoes"), { recursive: true });
  gravar(arqPendentes(empresaId), [...new Set([...pendentesParaApagar(empresaId), ...chaves])]);
}

/**
 * Apaga o que passou do prazo, parte por parte: o vídeo no prazo do vídeo e o áudio no prazo do áudio, cada um por conta própria.
 * Nunca apaga a retida à mão (cadeado); a de ocorrência só depois do prazo das retidas. Devolve quantos conjuntos (áudio ou vídeo
 * de uma corrida) foram apagados. As cópias do armazenamento externo são apagadas em seguida por `sincronizarNuvem`.
 */
export function limparGravacoes(empresaId: string, agora = Date.now()): number {
  const cfg = configGravacao(empresaId);
  const achados = ocorrenciasDasCorridas(empresaId);
  let apagadas = 0;
  const nuvem: string[] = [];
  for (const bruto of listarGravacoes(empresaId)) {
    const idx = aplicarMotivos(empresaId, bruto, achados);
    const sit = situacaoRetencao(idx, cfg);
    for (const t of ["audio", "video"] as Tipo[]) {
      const quando = t === "audio" ? sit.excluirAudioEm : sit.excluirVideoEm;
      if (quando === null || !(Date.parse(quando) < agora)) continue;
      for (const p of vivas(idx, t)) { try { fs.rmSync(arqParte(empresaId, idx.corridaId, p), { force: true }); } catch { /* já sumiu */ } }
      if (idx.nuvem?.[t]) nuvem.push(idx.nuvem[t]!.chave);
      const atual = alterarIndice(empresaId, idx.corridaId, (x) => { for (const p of x.partes) if (tipoDaParte(p) === t) p.apagada = true; if (x.nuvem) delete x.nuvem[t]; });
      apagadas++;
      if (atual && !vivas(atual).length) { fs.rmSync(pasta(empresaId, idx.corridaId), { recursive: true, force: true }); esquecerJson(arqIndice(empresaId, idx.corridaId)); }
    }
  }
  juntarPendentes(empresaId, nuvem);
  return apagadas;
}

// ------------------------------------------------------------------ armazenamento externo (S3)

const chaveNuvem = (empresaId: string, corridaId: string, t: Tipo, ext: string) => `gravacoes/${empresaId}/${corridaId}/${t}.${ext}`;
const QUIETO_MS = 10 * 60_000;

/**
 * Envia para o bucket o que está concluído (sem novos pedaços há 10 min), tira do disco a cópia que passou de `diasNoServidor`
 * e apaga do bucket o que a limpeza marcou. Se algo falhar, o próximo ciclo tenta de novo. Sem as variáveis do S3, não faz nada.
 */
export async function sincronizarNuvem(empresaId: string, agora = Date.now(), quietoMs = QUIETO_MS): Promise<{ enviadas: number; falhas: number; apagadasDaNuvem: number; localRemovidos: number }> {
  const r = { enviadas: 0, falhas: 0, apagadasDaNuvem: 0, localRemovidos: 0 };
  if (!s3Ligado()) return r;
  const cfg = configGravacao(empresaId);
  // 1) o que a limpeza já apagou do disco
  const pend = pendentesParaApagar(empresaId), resto: string[] = [];
  for (const k of pend) { try { await apagarObjeto(k); r.apagadasDaNuvem++; } catch { resto.push(k); } }
  if (pend.length) { fs.mkdirSync(arquivo(empresaId, "gravacoes"), { recursive: true }); gravar(arqPendentes(empresaId), resto); }
  // 2) enviar o que está pronto
  for (const idx of listarGravacoes(empresaId)) {
    for (const t of ["video", "audio"] as Tipo[]) {
      const partes = vivas(idx, t);
      if (!partes.length) continue;
      const ultima = Date.parse(partes.at(-1)!.em);
      if (agora - ultima < quietoMs) continue;
      const total = partes.reduce((s, p) => s + p.bytes, 0), ja = idx.nuvem?.[t];
      if (ja && ja.bytes === total) continue;
      if (!partes.every((p) => noDisco(empresaId, idx.corridaId, p))) continue;
      const ext = TIPOS[partes[0].tipo], chave = chaveNuvem(empresaId, idx.corridaId, t, ext);
      try {
        await enviarObjeto(chave, Buffer.concat(partes.map((p) => fs.readFileSync(arqParte(empresaId, idx.corridaId, p)))), partes[0].tipo);
        alterarIndice(empresaId, idx.corridaId, (x) => { x.nuvem = { ...(x.nuvem ?? {}), [t]: { chave, bytes: total, em: new Date(agora).toISOString() } }; delete x.nuvemErro; });
        r.enviadas++;
      } catch (e) {
        alterarIndice(empresaId, idx.corridaId, (x) => { x.nuvemErro = { em: new Date(agora).toISOString(), msg: (e instanceof Error ? e.message : String(e)).slice(0, 160) }; });
        r.falhas++;
      }
    }
  }
  // 3) tirar do disco o que já está no bucket há mais de `diasNoServidor` dias
  for (const idx of listarGravacoes(empresaId)) {
    for (const t of ["video", "audio"] as Tipo[]) {
      const n = idx.nuvem?.[t];
      if (!n || agora - Date.parse(n.em) < cfg.diasNoServidor * 86_400_000) continue;
      const locais = vivas(idx, t).filter((p) => noDisco(empresaId, idx.corridaId, p));
      if (!locais.length) continue;
      for (const p of locais) { try { fs.rmSync(arqParte(empresaId, idx.corridaId, p), { force: true }); } catch { /* segue */ } }
      alterarIndice(empresaId, idx.corridaId, (x) => { for (const p of x.partes) if (tipoDaParte(p) === t && !p.apagada) p.local = false; });
      r.localRemovidos++;
    }
  }
  return r;
}

/** Números do armazenamento para a tela (sem segredo nenhum). */
export function armazenamentoDasGravacoes(empresaId: string) {
  const cfg = configGravacao(empresaId);
  let local = 0, nuvem = 0, gravacoes = 0, pendentesEnvio = 0, comErro = 0;
  for (const idx of listarGravacoes(empresaId)) {
    gravacoes++;
    for (const p of vivas(idx)) if (noDisco(empresaId, idx.corridaId, p)) local += p.bytes;
    for (const t of ["audio", "video"] as Tipo[]) { nuvem += idx.nuvem?.[t]?.bytes ?? 0; if (vivas(idx, t).length && !idx.nuvem?.[t]) pendentesEnvio++; }
    if (idx.nuvemErro) comErro++;
  }
  return { externo: resumoS3(), gravacoes, bytesNoServidor: local, bytesNoExterno: nuvem, pendentesEnvio, comErro, aApagarNoExterno: pendentesParaApagar(empresaId).length, diasNoServidor: cfg.diasNoServidor };
}

/** Lista para o painel: já com os motivos de ocorrência aplicados e a situação da retenção de cada uma. */
export function gravacoesComRetencao(empresaId: string, corridaId?: string) {
  const cfg = configGravacao(empresaId), achados = ocorrenciasDasCorridas(empresaId);
  return listarGravacoes(empresaId, corridaId).map((g) => { const idx = aplicarMotivos(empresaId, g, achados); return { ...idx, retencao: situacaoRetencao(idx, cfg) }; });
}
