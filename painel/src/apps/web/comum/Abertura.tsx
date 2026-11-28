// Tela de abertura dos apps: a imagem que o dono escolheu no painel (Personalização > Imagem de abertura), em tela cheia,
// no lugar do "Carregando". A imagem fica guardada no aparelho por versão: aparece na hora no próximo início e,
// em segundo plano, o app confere se há versão nova (GET /abertura/<app> -> { url|null, versao }).
// Sem imagem no painel: ícone da marca sobre o fundo da marca.

import { useEffect, useState } from "react";
import { config, urlApi, urlArquivo } from "./api";
import type { MarcaApp } from "./ui";

interface Guardada { versao: string; img: string | null; cor: string; icone: string | null; segundos?: number }
/** Quanto tempo a imagem fica na tela (Personalização do painel): padrão 2,5 s, de 1 a 8. */
export const segundosDaAbertura = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(8, Math.max(1, n)) : 2.5; };
const chave = () => `abertura-${config().papel}-${config().empresaId}`;

export function lerAbertura(): Guardada | null {
  try { const j = JSON.parse(localStorage.getItem(chave()) ?? "null") as Guardada | null; return j && typeof j.versao === "string" ? j : null; } catch { return null; }
}
function guardar(g: Guardada) { try { localStorage.setItem(chave(), JSON.stringify(g)); } catch { /* sem espaço: segue sem cache */ } }

const paraDataUrl = (b: Blob) => new Promise<string>((ok, no) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.onerror = () => no(f.error); f.readAsDataURL(b); });

/** Confere a versão no painel; se mudou, baixa a imagem nova e guarda. Devolve o que deve aparecer agora. */
export async function atualizarAbertura(marca: MarcaApp | null, atual: Guardada | null): Promise<Guardada | null> {
  try {
    const r = await fetch(urlApi(`/abertura/${config().papel}`), { cache: "no-store" });
    if (!r.ok) return atual;
    const { url, versao, segundos } = (await r.json()) as { url: string | null; versao: string; segundos?: number };
    const seg = segundosDaAbertura(segundos);
    const cor = marca?.cores.primaria ?? atual?.cor ?? "", icone = marca?.icone ?? atual?.icone ?? null;
    if (!url) { const g = { versao: "", img: null, cor, icone, segundos: seg }; guardar(g); return g; }
    if (atual && atual.versao === versao && atual.img) { if (atual.cor !== cor || atual.icone !== icone || atual.segundos !== seg) guardar({ ...atual, cor, icone, segundos: seg }); return { ...atual, segundos: seg }; }
    const arq = await fetch(urlArquivo(url));
    if (!arq.ok) return atual;
    const g = { versao, img: await paraDataUrl(await arq.blob()), cor, icone, segundos: seg };
    guardar(g);
    return g;
  } catch { return atual; }
}

export function Abertura({ marca }: { marca?: MarcaApp | null }) {
  const [g, setG] = useState<Guardada | null>(lerAbertura);
  useEffect(() => { let vivo = true; void atualizarAbertura(marca ?? null, lerAbertura()).then((n) => { if (vivo && n) setG(n); }); return () => { vivo = false; }; }, [marca]);
  const cor = marca?.cores.primaria ?? g?.cor ?? "var(--cor)";
  const icone = marca?.icone ?? g?.icone ?? null;
  return (
    <div className="abertura" data-testid="abertura" style={{ background: g?.img ? "#000" : cor }} role="status" aria-label="Abrindo o app">
      {g?.img ? <img className="abertura-img" src={g.img} alt="" /> : icone ? <img className="abertura-icone" src={urlArquivo(icone)} alt="" /> : null}
    </div>
  );
}

/** Some com um fade suave: copia a abertura por cima do app por ~0,5 s e retira (a troca de tela por baixo fica escondida). */
function sairComFade(g: Guardada | null) {
  if (typeof document === "undefined" || !g?.img) return;
  const d = document.createElement("div");
  d.className = "abertura abertura-saindo";
  d.style.background = "#000";
  const i = document.createElement("img");
  i.className = "abertura-img"; i.src = g.img; i.alt = "";
  d.appendChild(i);
  document.body.appendChild(d);
  requestAnimationFrame(() => requestAnimationFrame(() => { d.style.opacity = "0"; }));
  setTimeout(() => d.remove(), 650);
}

/**
 * Com imagem de abertura do painel: fica na tela pelo menos `segundos` (padrão 2,5; mesmo com o app já pronto) e sai com fade.
 * Sem imagem: ~1,2 s se o app já foi aberto antes, senão sai assim que está pronto. No PRIMEIRO início (nada guardado) espera o
 * download da imagem, no máximo 2,5 s, para ela já aparecer na 1ª abertura; sem rede, sai logo.
 */
export function useAberturaMinima(): boolean {
  const [fica, setFica] = useState(true);
  useEffect(() => {
    let vivo = true;
    let fim: ReturnType<typeof setTimeout> | undefined;
    const inicio = Date.now();
    const sair = (ms: number, g: Guardada | null) => { clearTimeout(fim); fim = setTimeout(() => { if (!vivo) return; sairComFade(g); setFica(false); }, ms); };
    const guardada = lerAbertura();
    if (guardada) {
      sair(guardada.img ? segundosDaAbertura(guardada.segundos) * 1000 : 1200, guardada);
      // o painel pode ter mudado o tempo: confere em segundo plano e ajusta o que falta
      void atualizarAbertura(null, guardada).then((n) => { if (vivo && n?.img) sair(Math.max(0, segundosDaAbertura(n.segundos) * 1000 - (Date.now() - inicio)), n); });
    } else {
      sair(2500, null);
      void atualizarAbertura(null, null).then((n) => { if (vivo && n?.img) sair(Math.max(0, segundosDaAbertura(n.segundos) * 1000 - (Date.now() - inicio)), n); else if (vivo) sair(0, n); });
    }
    return () => { vivo = false; clearTimeout(fim); };
  }, []);
  return fica;
}
