// Cadastro › Cidades: os locais de atuação da empresa. Lista com filtros e paginação; criar e alterar abrem uma página com
// Estado, Cidade, Central associada e a Área Delimitada desenhada no mapa. Cidade ligada à central principal fica sem área
// (só serve para o motorista escolher a região no app). Servidor: /api/cidades.

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useCarregar } from "../../componentes/ui";
import { Cabecalho, Campo, chamar, ComFiltros, Paginacao, useAviso, Vazio } from "./base";
import MapaAreas, { type Ponto, type Vista } from "./MapaAreas";
import { CORES } from "./Areas";

interface Cidade { id: string; uf: string; nome: string; ibge: string; filialId: string; filialNome: string; areaId: string; poligono: Ponto[]; cor: string }
interface Filial { id: string; nome: string }
const api = <T,>(metodo: "GET" | "POST" | "PUT" | "DELETE", caminho: string, corpo?: unknown) => chamar<T>(metodo, caminho, corpo, "/api/cidades");
const POR_PAGINA = 10;
const rotuloCidade = (c: { ibge: string; nome: string; uf: string }) => `${c.ibge ? `${c.ibge} - ` : ""}${c.nome} ${c.uf}`;

export default function Cidades() {
  const l = useCarregar(() => api<{ cidades: Cidade[]; ufs: string[] }>("GET", ""), []);
  const fil = useCarregar(() => chamar<{ filiais: Filial[] }>("GET", "/opcoes", undefined, "/api/filiais"), []);
  const [editando, setEditando] = useState<Cidade | "nova" | null>(null);
  const [nome, setNome] = useState(""), [central, setCentral] = useState("");
  const [aplicado, setAplicado] = useState({ nome: "", central: "" });
  const [pagina, setPagina] = useState(1);
  const { aviso, tentar } = useAviso();
  const todas = l.dados?.cidades ?? [], filiais = fil.dados?.filiais ?? [];
  const mostradas = useMemo(() => todas.filter((c) => (!aplicado.nome || rotuloCidade(c).toLowerCase().includes(aplicado.nome.toLowerCase()))
    && (!aplicado.central || (aplicado.central === "principal" ? !c.filialId : c.filialId === aplicado.central))), [todas, aplicado]);
  const paginas = Math.max(1, Math.ceil(mostradas.length / POR_PAGINA));
  const visiveis = mostradas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  if (editando) return <div className="cg-pagina-solta"><Formulario c={editando === "nova" ? null : editando} filiais={filiais} ufs={l.dados?.ufs ?? []} outras={todas} onFechar={() => setEditando(null)} onSalvo={() => l.recarregar()} /></div>;
  return (
    <div className="cg-pagina-solta">
      {aviso}
      <Cabecalho titulo="Cidades">
        <button className="cg-botao primario" onClick={() => setEditando("nova")}><Plus size={16} /> Criar Cidade</button>
      </Cabecalho>
      <p style={{ margin: "0 0 12px", color: "var(--cg-suave)", fontSize: 13 }}>Cidades são os locais de atuação do grupo. Vincular a cidade a uma central associada cria a sua área de limite e a define como local de atuação dessa central. Já o vínculo com a central principal deixa a cidade sem área, servindo apenas para o motorista escolher sua região no aplicativo.</p>
      <ComFiltros filtros={
        <form onSubmit={(e) => { e.preventDefault(); setAplicado({ nome, central }); setPagina(1); }}>
          <Campo rotulo="Nome"><input value={nome} maxLength={100} onChange={(e) => setNome(e.target.value)} /></Campo>
          <Campo rotulo="Central associada à cidade">
            <select value={central} onChange={(e) => setCentral(e.target.value)}>
              <option value="">Todas</option><option value="principal">Central principal</option>
              {filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </Campo>
          <button className="cg-botao primario cheio" type="submit">Filtrar</button>
          <button className="cg-botao cheio" type="button" onClick={() => { setNome(""); setCentral(""); setAplicado({ nome: "", central: "" }); setPagina(1); }}>Limpar filtros</button>
        </form>
      }>
        <div className="cg-tabela-caixa"><div className="cg-rolagem"><table className="cg-tabela">
          <thead><tr><th>Nome</th><th>Central associada à cidade</th><th /></tr></thead>
          <tbody>{!visiveis.length ? <tr><td colSpan={3}><Vazio titulo="Nenhum resultado encontrado." /></td></tr> : visiveis.map((c) => (
            <tr key={c.id}>
              <td><strong>{rotuloCidade(c)}</strong></td>
              <td>{c.filialNome || "Central principal"}</td>
              <td className="direita"><div className="cg-acoes" style={{ justifyContent: "flex-end" }}>
                <button className="cg-botao" onClick={() => setEditando(c)}>Editar</button>
                <button className="cg-botao perigo" aria-label={`Excluir ${c.nome}`} title="Excluir" onClick={() => confirm(`Excluir a cidade ${c.nome}? A área dela também será removida.`) && void tentar(async () => { await api("DELETE", `/${c.id}`); l.recarregar(); }, "Cidade excluída.")}><Trash2 size={15} /></button>
              </div></td>
            </tr>))}</tbody>
        </table></div></div>
        <p style={{ color: "var(--cg-suave)", fontSize: 12, margin: "8px 0" }}>{mostradas.length ? `Exibindo ${(pagina - 1) * POR_PAGINA + 1}-${Math.min(pagina * POR_PAGINA, mostradas.length)} de ${mostradas.length} resultados` : ""}</p>
        {paginas > 1 && <Paginacao atual={pagina} total={paginas} onChange={setPagina} />}
      </ComFiltros>
    </div>
  );
}

interface Municipio { id: number; nome: string }

function Formulario({ c, filiais, ufs, outras, onFechar, onSalvo }: { c: Cidade | null; filiais: Filial[]; ufs: string[]; outras: Cidade[]; onFechar: () => void; onSalvo: () => void }) {
  const [uf, setUf] = useState(c?.uf ?? "");
  const [nome, setNome] = useState(c?.nome ?? "");
  const [ibge, setIbge] = useState(c?.ibge ?? "");
  const [filialId, setFilialId] = useState(c?.filialId ?? "");
  const [cor, setCor] = useState(c?.cor ?? "Laranja");
  const [pontos, setPontos] = useState<Ponto[]>(c?.poligono ?? []);
  const [satelite, setSatelite] = useState(false);
  const [municipios, setMunicipios] = useState<Municipio[] | null>(null);
  // Cidade que já tem área: o mapa abre em cima dela (centro dos pontos, zoom em que o perímetro cabe); sem área, abre na cidade escolhida.
  const [vista, setVista] = useState<Vista | null>(() => {
    const p = c?.poligono ?? [];
    if (p.length < 3) return null;
    const lats = p.map((x) => x[0]), lngs = p.map((x) => x[1]);
    const vao = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs), 0.002);
    return { lat: (Math.max(...lats) + Math.min(...lats)) / 2, lng: (Math.max(...lngs) + Math.min(...lngs)) / 2, zoom: Math.max(8, Math.min(16, Math.floor(Math.log2((360 * 300) / (256 * vao))))) };
  });
  const { aviso, tentar } = useAviso();
  const comArea = !!filialId;

  // Lista de municípios do estado (IBGE). Se a consulta falhar, a cidade pode ser digitada.
  useEffect(() => {
    setMunicipios(null);
    if (!uf) return;
    let vivo = true;
    fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios?orderBy=nome`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: Municipio[]) => { if (vivo) setMunicipios(j.map((m) => ({ id: m.id, nome: m.nome }))); })
      .catch(() => { if (vivo) setMunicipios([]); });
    return () => { vivo = false; };
  }, [uf]);

  // O mapa abre na cidade escolhida (coordenadas pelo mesmo serviço da tela Filiais).
  useEffect(() => {
    if (!nome || !uf || pontos.length) return;
    let vivo = true;
    chamar<{ lat: number; lng: number; zoom: number }>("GET", `/geocidade?cidade=${encodeURIComponent(nome)}&uf=${uf}`, undefined, "/api/filiais")
      .then((g) => { if (vivo) setVista({ lat: g.lat, lng: g.lng, zoom: g.zoom }); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [nome, uf]); // eslint-disable-line react-hooks/exhaustive-deps

  const escolherCidade = (id: string) => {
    const m = municipios?.find((x) => String(x.id) === id);
    setIbge(m ? String(m.id) : ""); setNome(m?.nome ?? ""); setPontos([]);
  };
  const salvar = async () => {
    const corpo = { uf, nome, ibge, filialId, ...(comArea ? { poligono: pontos, cor } : {}) };
    if (await tentar(() => (c ? api("PUT", `/${c.id}`, corpo) : api("POST", "", corpo)), "Cidade gravada.")) { onSalvo(); onFechar(); }
  };
  const corDesenho = CORES[cor] ?? "#f97316";
  const outrasAreas = outras.filter((o) => o.id !== c?.id && o.poligono.length >= 3).map((o) => ({ id: o.id, nome: o.nome, poligono: o.poligono, cor: CORES[o.cor ?? "Laranja"] }));
  return (
    <div>
      <Cabecalho titulo={c ? "Alterando Cidade" : "Criando Cidade"} />
      {aviso}
      <p className="cg-info-bloco" style={{ margin: "0 0 10px" }}>Campos com <b>*</b> são obrigatórios.</p>
      <p className="cg-info-bloco" style={{ margin: "0 0 12px" }}><strong>Clique na área para entrar ou sair do modo de edição.</strong></p>
      <div className="cg-grade" style={{ marginBottom: 12 }}>
        <Campo rotulo="Estado *">
          <select value={uf} disabled={!!c} onChange={(e) => { setUf(e.target.value); setNome(""); setIbge(""); setPontos([]); }}>
            <option value="">Selecione</option>{ufs.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Cidade *">
          {municipios && municipios.length ? (
            <select value={ibge} disabled={!!c} onChange={(e) => escolherCidade(e.target.value)}>
              <option value="">Selecione</option>{municipios.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          ) : <input value={nome} disabled={!uf || !!c} maxLength={80} placeholder={uf ? (municipios ? "Digite o nome da cidade" : "Carregando…") : "Escolha o estado"} onChange={(e) => { setNome(e.target.value); setIbge(""); }} />}
        </Campo>
        <Campo rotulo="Central associada à cidade *">
          <select value={filialId} onChange={(e) => setFilialId(e.target.value)}>
            <option value="">Central principal (sem área)</option>
            {filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </Campo>
      </div>
      {comArea ? (
        <>
          <div className="cg-cabecalho" style={{ margin: "0 0 8px" }}>
            <div><h2 style={{ margin: 0, fontSize: 16 }}>Área Delimitada</h2><p style={{ textTransform: "none", letterSpacing: 0 }}>Toque no mapa para criar pontos ({pontos.length}). A área vira o limite de atuação da central escolhida.</p></div>
            <div className="cg-acoes">
              <div className="cg-cores" role="group" aria-label="Cor da área">
                {Object.keys(CORES).map((k) => <button key={k} type="button" className={`cg-cor ${cor === k ? "ativa" : ""}`} style={{ background: CORES[k] }} title="Clique para mudar a cor" aria-label={k} aria-pressed={cor === k} onClick={() => setCor(k)}><strong>{k}</strong></button>)}
              </div>
              <div className="cg-abas" style={{ margin: 0 }} role="group">
                <button className={!satelite ? "ativa" : ""} onClick={() => setSatelite(false)}>Mapa</button>
                <button className={satelite ? "ativa" : ""} onClick={() => setSatelite(true)}>Satélite</button>
              </div>
              <button className="cg-botao" disabled={!pontos.length} onClick={() => setPontos(pontos.slice(0, -1))}>Desfazer</button>
              <button className="cg-botao" disabled={!pontos.length} onClick={() => setPontos([])}>Limpar</button>
            </div>
          </div>
          <MapaAreas key={vista ? `${vista.lat},${vista.lng}` : "base"} areas={outrasAreas} desenho={pontos} onDesenho={setPontos} corDesenho={corDesenho} satelite={satelite} vistaInicial={vista} grande />
        </>
      ) : <p className="cg-info-bloco" style={{ margin: "0 0 12px" }}>Com a central principal a cidade fica sem área: ela serve apenas para o motorista escolher a região no aplicativo.</p>}
      <div className="cg-acoes" style={{ marginTop: 14 }}>
        <button className="cg-botao" onClick={onFechar}>Voltar</button>
        <button className="cg-botao primario" onClick={() => void salvar()}>{c ? "Gravar" : "Criar"}</button>
      </div>
    </div>
  );
}
