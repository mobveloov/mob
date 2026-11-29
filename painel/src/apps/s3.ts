// Armazenamento externo compatível com S3 (Backblaze B2, Cloudflare R2, MinIO, AWS S3) para as gravações das corridas.
// Sem biblioteca: assinatura AWS Signature V4 feita aqui. Estilo de caminho (endpoint/bucket/chave), que todos aceitam.
// Configuração SÓ por variáveis de ambiente do servidor (arquivo painel/.env, fora do Git). Nada disto vai para o painel nem para os logs.
//   GRAVACOES_S3_ENDPOINT     ex.: https://s3.us-west-004.backblazeb2.com  ou  https://<conta>.r2.cloudflarestorage.com
//   GRAVACOES_S3_REGION       ex.: us-west-004  (R2: auto)
//   GRAVACOES_S3_BUCKET       nome do bucket
//   GRAVACOES_S3_ACCESS_KEY   id da chave
//   GRAVACOES_S3_SECRET_KEY   segredo da chave
// Sem as cinco variáveis o armazenamento externo fica desligado e as gravações seguem no disco do servidor.

import crypto from "node:crypto";

export interface ConfigS3 { endpoint: string; regiao: string; bucket: string; acesso: string; segredo: string }
type Busca = typeof fetch;
let busca: Busca = (...a) => fetch(...a);
/** Só para os testes. */
export const definirBuscaS3DeTeste = (f: Busca | null) => { busca = f ?? ((...a) => fetch(...a)); };

export function configS3(env: NodeJS.ProcessEnv = process.env): ConfigS3 | null {
  const v = (k: string) => String(env[k] ?? "").trim();
  const c = { endpoint: v("GRAVACOES_S3_ENDPOINT").replace(/\/+$/, ""), regiao: v("GRAVACOES_S3_REGION"), bucket: v("GRAVACOES_S3_BUCKET"), acesso: v("GRAVACOES_S3_ACCESS_KEY"), segredo: v("GRAVACOES_S3_SECRET_KEY") };
  if (!c.endpoint || !c.regiao || !c.bucket || !c.acesso || !c.segredo) return null;
  try { const u = new URL(c.endpoint); if (u.protocol !== "https:" && u.protocol !== "http:") return null; } catch { return null; }
  return c;
}
export const s3Ligado = () => configS3() != null;
/** O que o painel pode mostrar da configuração (nunca a chave nem o segredo). */
export function resumoS3() { const c = configS3(); return c ? { ligado: true, endpoint: new URL(c.endpoint).host, regiao: c.regiao, bucket: c.bucket } : { ligado: false, endpoint: "", regiao: "", bucket: "" }; }

// ------------------------------------------------------------------ assinatura V4

const sha256 = (d: string | Buffer) => crypto.createHash("sha256").update(d).digest("hex");
const hmac = (k: Buffer | string, d: string) => crypto.createHmac("sha256", k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** Caminho codificado como o S3 pede (cada parte; a barra fica). */
const caminhoCodificado = (caminho: string) => caminho.split("/").map(enc).join("/");
const dataAmz = (d: Date) => d.toISOString().replace(/[:-]|\.\d{3}/g, "");

function chaveDeAssinatura(segredo: string, dia: string, regiao: string) {
  return hmac(hmac(hmac(hmac(`AWS4${segredo}`, dia), regiao), "s3"), "aws4_request");
}

export interface PedidoAssinado { metodo: string; host: string; caminho: string; query?: Record<string, string>; headers?: Record<string, string>; payloadHash: string; regiao: string; acesso: string; segredo: string; agora?: Date }

/** Assinatura por cabeçalho (PUT, DELETE, HEAD): devolve os cabeçalhos a enviar. */
export function assinarPorCabecalho(p: PedidoAssinado): Record<string, string> {
  const agora = p.agora ?? new Date(), amz = dataAmz(agora), dia = amz.slice(0, 8);
  const headers: Record<string, string> = { host: p.host, "x-amz-content-sha256": p.payloadHash, "x-amz-date": amz, ...(p.headers ?? {}) };
  const nomes = Object.keys(headers).map((k) => k.toLowerCase()).sort();
  const baixos = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const canonicoHeaders = nomes.map((k) => `${k}:${baixos[k]}\n`).join("");
  const consulta = Object.entries(p.query ?? {}).map(([k, v]) => [enc(k), enc(v)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonico = [p.metodo, caminhoCodificado(p.caminho), consulta, canonicoHeaders, nomes.join(";"), p.payloadHash].join("\n");
  const escopo = `${dia}/${p.regiao}/s3/aws4_request`;
  const paraAssinar = ["AWS4-HMAC-SHA256", amz, escopo, sha256(canonico)].join("\n");
  const assinatura = crypto.createHmac("sha256", chaveDeAssinatura(p.segredo, dia, p.regiao)).update(paraAssinar).digest("hex");
  return { ...baixos, authorization: `AWS4-HMAC-SHA256 Credential=${p.acesso}/${escopo}, SignedHeaders=${nomes.join(";")}, Signature=${assinatura}` };
}

/** URL assinada (GET) de curta duração: quem tem o link baixa até expirar, sem precisar da chave. */
export function urlAssinadaBruta(p: { host: string; caminho: string; regiao: string; acesso: string; segredo: string; segundos: number; extra?: Record<string, string>; agora?: Date; protocolo?: string }): string {
  const agora = p.agora ?? new Date(), amz = dataAmz(agora), dia = amz.slice(0, 8), escopo = `${dia}/${p.regiao}/s3/aws4_request`;
  const q: Record<string, string> = { ...(p.extra ?? {}), "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": `${p.acesso}/${escopo}`, "X-Amz-Date": amz, "X-Amz-Expires": String(p.segundos), "X-Amz-SignedHeaders": "host" };
  const consulta = Object.entries(q).map(([k, v]) => [enc(k), enc(v)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonico = ["GET", caminhoCodificado(p.caminho), consulta, `host:${p.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const paraAssinar = ["AWS4-HMAC-SHA256", amz, escopo, sha256(canonico)].join("\n");
  const assinatura = crypto.createHmac("sha256", chaveDeAssinatura(p.segredo, dia, p.regiao)).update(paraAssinar).digest("hex");
  return `${p.protocolo ?? "https:"}//${p.host}${caminhoCodificado(p.caminho)}?${consulta}&X-Amz-Signature=${assinatura}`;
}

// ------------------------------------------------------------------ operações

function alvo(c: ConfigS3, chave: string) { const u = new URL(c.endpoint); return { host: u.host, caminho: `${u.pathname.replace(/\/+$/, "")}/${c.bucket}/${chave}`, base: u.origin }; }
const mensagemCurta = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/(secret|key|token)=\S+/gi, "$1=***").slice(0, 160);

export async function enviarObjeto(chave: string, dados: Buffer, mime: string): Promise<void> {
  const c = configS3();
  if (!c) throw new Error("Armazenamento externo desligado.");
  const a = alvo(c, chave), hash = sha256(dados);
  const headers = assinarPorCabecalho({ metodo: "PUT", host: a.host, caminho: a.caminho, headers: { "content-type": mime }, payloadHash: hash, regiao: c.regiao, acesso: c.acesso, segredo: c.segredo });
  const { host: _h, ...enviar } = headers; void _h; // o host o fetch coloca sozinho
  let r: Response;
  try { r = await busca(`${a.base}${caminhoCodificado(a.caminho)}`, { method: "PUT", headers: enviar, body: dados as unknown as BodyInit, signal: AbortSignal.timeout(120_000) }); }
  catch (e) { throw new Error(`Sem conexão com o armazenamento externo (${mensagemCurta(e)}).`); }
  if (!r.ok) throw new Error(`O armazenamento externo recusou o envio (${r.status}).`);
}

export async function apagarObjeto(chave: string): Promise<void> {
  const c = configS3();
  if (!c) throw new Error("Armazenamento externo desligado.");
  const a = alvo(c, chave);
  const headers = assinarPorCabecalho({ metodo: "DELETE", host: a.host, caminho: a.caminho, payloadHash: sha256(""), regiao: c.regiao, acesso: c.acesso, segredo: c.segredo });
  const { host: _h, ...enviar } = headers; void _h;
  let r: Response;
  try { r = await busca(`${a.base}${caminhoCodificado(a.caminho)}`, { method: "DELETE", headers: enviar, signal: AbortSignal.timeout(30_000) }); }
  catch (e) { throw new Error(`Sem conexão com o armazenamento externo (${mensagemCurta(e)}).`); }
  if (!r.ok && r.status !== 404) throw new Error(`O armazenamento externo recusou apagar (${r.status}).`);
}

/** Link de curta duração (padrão 5 min) para tocar ou baixar direto do bucket. */
export function urlParaBaixar(chave: string, opcoes: { segundos?: number; nome?: string; baixar?: boolean; mime?: string } = {}): string {
  const c = configS3();
  if (!c) throw new Error("Armazenamento externo desligado.");
  const a = alvo(c, chave);
  const extra: Record<string, string> = {};
  if (opcoes.nome) extra["response-content-disposition"] = `${opcoes.baixar ? "attachment" : "inline"}; filename="${opcoes.nome.replace(/[^\w.-]/g, "_")}"`;
  if (opcoes.mime) extra["response-content-type"] = opcoes.mime;
  const u = new URL(c.endpoint);
  return urlAssinadaBruta({ host: a.host, caminho: a.caminho, regiao: c.regiao, acesso: c.acesso, segredo: c.segredo, segundos: Math.min(900, Math.max(30, opcoes.segundos ?? 300)), extra, protocolo: u.protocol });
}
