# Cadastro › Cidades

Onde fica: **Cadastro › Equipe, filiais e cidades › aba Cidades** (`/cidades` redireciona para lá). Só Gestor e acima.

- **Lista:** botão Criar Cidade, filtros (Nome; Central associada à cidade), Filtrar/Limpar filtros, paginação de 10 em 10 ("Exibindo 1-10 de N resultados"), Editar e Excluir.
- **Formulário:** Estado (27), Cidade (municípios do estado pelo IBGE; se a consulta falhar, dá para digitar), Central associada (principal ou uma filial), Área Delimitada no mapa (mesmo mapa da tela Áreas: toque para pôr pontos, arrastar ajusta, botão direito remove, 8 cores, Mapa/Satélite), Voltar e Gravar.
- **Central principal:** a cidade fica sem área (só serve para o motorista escolher a região no app).
- **Filial:** a cidade cria uma área "Cidade: <nome> <UF>" (a mesma lista da tela Áreas) e essa área entra em `areaIds` da filial, ou seja, passa a ser a cobertura dela nos mapas. Trocar de filial move a cobertura; trocar para a principal ou excluir a cidade apaga a área e tira a cobertura.
- **Apps e bot:** as cidades com código do IBGE entram em `cidadesAtendidas` (escolha de cidade no cadastro dos apps e cidade do bot).
- **Primeira abertura:** nasce das cidades das filiais que já existem (uma por nome+UF), para não começar vazia.
- Arquivo: `DADOS_DIR/empresas/<id>/config/cidades.json`. API: `/api/cidades` (GET, POST, PUT /:id, DELETE /:id).
- Testes: `painel/test/cidades.test.ts`. Capturas: `docs/capturas-cidades/`.
