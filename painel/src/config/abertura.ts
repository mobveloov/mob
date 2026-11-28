// Imagem de abertura de cada app (Personalização app passageiro / app motorista): a tela que aparece assim que o app abre,
// no lugar do "Carregando". Guardada em WebP (qualidade 85, retrato até 1920 px) na pasta da empresa; sem arquivo = tela padrão.
// O app lê a url (com versão) por GET /api/apps/<empresa>/abertura/<app> (público) e também dentro da personalização.

import sharp from "sharp";
import * as D from "../servidor/dados.ts";
import { lerConfig } from "./armazem.ts";

export type AppAbertura = "passageiro" | "motorista";
export const APPS_ABERTURA: readonly AppAbertura[] = ["passageiro", "motorista"];
export const MAX_ABERTURA = 8 * 1024 * 1024;
const TIPO: Record<AppAbertura, string> = { passageiro: "aberturaPassageiro", motorista: "aberturaMotorista" };
export interface Abertura { url: string; versao: string; segundos: number }

/** Quanto tempo a imagem de abertura fica na tela (segundos): de 1 a 8, padrão 2,5 (passos de 0,5). */
export const SEGUNDOS_ABERTURA = { min: 1, max: 8, padrao: 2.5 } as const;
export function sanearSegundosAbertura(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(",", ".")) : NaN;
  if (!Number.isFinite(n)) return SEGUNDOS_ABERTURA.padrao;
  return Math.round(Math.min(SEGUNDOS_ABERTURA.max, Math.max(SEGUNDOS_ABERTURA.min, n)) * 2) / 2;
}
/** O tempo configurado na Personalização do app (lê direto do arquivo, sem importar as telas). */
export function segundosDoApp(empresaId: string, app: AppAbertura): number {
  const bruto = lerConfig<Record<string, unknown>>(empresaId, app === "motorista" ? "personalizacao-motorista" : "personalizacao", {});
  return sanearSegundosAbertura(bruto.aberturaSegundos);
}

export const ehAppAbertura = (v: unknown): v is AppAbertura => v === "passageiro" || v === "motorista";

/** A imagem de abertura do app, ou null (usa a tela padrão). */
export function aberturaDoApp(empresaId: string, app: AppAbertura): Abertura | null {
  const nome = `${TIPO[app]}.webp`;
  if (!D.caminhoImagem(empresaId, nome)) return null;
  const versao = D.versaoImagem(empresaId, nome);
  return { url: `/api/publico/arquivo/${empresaId}/${nome}?v=${encodeURIComponent(versao)}&cors=1`, versao, segundos: segundosDoApp(empresaId, app) }; // &cors=1: chave de cache nova (o Cloudflare guardou por 1 ano a versão sem CORS)
}

/** Recebe PNG, JPG ou WebP, converte para WebP e grava. */
export async function enviarAbertura(empresaId: string, app: AppAbertura, mime: string, bytes: Uint8Array): Promise<Abertura> {
  if (!bytes.length || !/^image\/(png|jpeg|webp)$/.test(mime)) throw new Error("Envie uma imagem PNG, JPG ou WEBP.");
  if (bytes.length > MAX_ABERTURA) throw new Error("Imagem grande demais (máximo 8 MB).");
  let webp: Buffer;
  try {
    webp = await sharp(Buffer.from(bytes), { failOn: "error" }).rotate().resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch { throw new Error("O arquivo não é uma imagem válida."); }
  D.salvarImagem(empresaId, TIPO[app], "image/webp", new Uint8Array(webp), MAX_ABERTURA);
  return aberturaDoApp(empresaId, app)!;
}

export function removerAbertura(empresaId: string, app: AppAbertura): null {
  D.apagarImagem(empresaId, `${TIPO[app]}.webp`);
  return null;
}
