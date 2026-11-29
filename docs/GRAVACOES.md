# Gravações das corridas: prazo, cadeado e retenção por ocorrência

Tela: **Corridas › Consultar corridas › aba Gravações** (só administrador). Também abre de dentro da corrida (botão Gravações).

## Prazos (Configurações › Gerais › Regras do motorista › Gravação das corridas)
- **Guardar o áudio por (dias):** padrão **90**. Editável de 1 a 3650.
- **Guardar o vídeo por (dias):** padrão **30**. Editável de 1 a 3650.
- **Dias no servidor antes de mandar ao armazenamento externo:** padrão **3** (só vale com o armazenamento externo ligado; veja `ARMAZENAMENTO_GRAVACOES.md`).
- **Guardar as gravações com ocorrência por (dias):** padrão **365** (1 ano). Editável de 1 a 3650.
- **Dias que a cópia fica no celular do motorista:** continua 3 (1 a 30).

## Cadeado: "Reter esta gravação"
- Botão em cada gravação (lista e janela da corrida). Só administrador.
- Retida: a limpeza automática **nunca** apaga, e a gravação fica **sem prazo** até alguém soltar.
- A tela mostra quem reteve e quando. **Soltar** pede confirmação.
- Cada reter e soltar fica no histórico da gravação e na **auditoria** (entidade "gravacao").
- Filtro **Retidas / Não retidas / Todas** na lista.

## Retenção automática por ocorrência
A gravação fica retida sozinha, com o motivo marcado, quando a corrida tem:
- **SOS** (alerta de segurança);
- **Reclamação ou denúncia** (registro em Retorno e ocorrências ligado à OS da corrida);
- **Cancelamento por problema** (motivo de cancelamento que cita problema, segurança, agressão, ameaça, assalto, acidente, denúncia etc.).

Vale o prazo das retidas (padrão 1 ano). O motivo, uma vez marcado, não some se a ocorrência for resolvida.

## Limpeza automática (uma vez por hora)
Apaga o vídeo no prazo do vídeo e o áudio no prazo do áudio, cada um por conta própria (apagar o vídeo não mexe no áudio). Também apaga a cópia do armazenamento externo. Nunca apaga a retida com cadeado. A de ocorrência só depois do prazo das retidas.
A tela mostra a **data prevista de exclusão** do áudio e a do vídeo de cada gravação ("Sem prazo" quando retida com cadeado).

Testes: `painel/test/gravacoes-retencao.test.ts`. Capturas: `docs/capturas-gravacoes/`.
