// Rotas das cidades (montadas em /api/cidades, depois do login). A empresa vem SEMPRE do login.
//   GET /  lista (com filial e polígono)   POST /   PUT /:id   DELETE /:id   (Gestor e acima)

import express, { type Request, type Response } from "express";
import { cidade, ErroCidade, listarCidades, removerCidade, salvarCidade, UFS } from "./cidades.ts";

export const rotasCidades = express.Router();
const ok = (fn: (req: Request, res: Response) => unknown) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e) {
    if (!res.headersSent) res.status(e instanceof ErroCidade ? e.status : 400).json({ erro: e instanceof Error ? e.message : "Erro." });
  }
};
const emp = (req: Request) => req.ctx!.empresaId;

rotasCidades.get("/", ok((req, res) => res.json({ cidades: listarCidades(emp(req)), ufs: UFS })));
rotasCidades.get("/:id", ok((req, res) => { const c = cidade(emp(req), req.params.id); if (!c) throw new ErroCidade("Cidade não encontrada.", 404); res.json({ cidade: c }); }));
rotasCidades.post("/", ok((req, res) => res.status(201).json({ cidade: salvarCidade(emp(req), req.body ?? {}) })));
rotasCidades.put("/:id", ok((req, res) => res.json({ cidade: salvarCidade(emp(req), req.body ?? {}, req.params.id) })));
rotasCidades.delete("/:id", ok((req, res) => { removerCidade(emp(req), req.params.id); res.json({ ok: true }); }));
