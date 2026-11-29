# Gravação das corridas (motorista) — o que grava, o que não grava, quanto pesa

Teste: `scripts/teste/gravacao-e2e.mjs` (servidor de teste real, Chromium com microfone e câmera falsos: tom e imagem de verdade). Resultado e arquivo em `docs/provas/gravacao/` (`resultado.json`, `gravacao-teste.webm`, `motorista-gravando.png`).

## Tabela

| Item | Situação | Prova |
|---|---|---|
| Grava **sozinho** ao aceitar a corrida e **para** ao finalizar/cancelar | SIM | teste: aparece "Gravando", 5 pedaços (15 s cada) no servidor, último pedaço ao finalizar |
| Áudio com som de verdade | SIM | arquivo baixado do servidor: 70,9 s, energia RMS 0,0995 (não é silêncio) |
| Vídeo 480p (640x480, 15 quadros, 300 kbps) | SIM | arquivo baixado: 640x480 |
| Envio ao servidor com a corrida e o motorista certos | SIM | índice no servidor: `corridaId`, `motoristaId`, `os` |
| Sem internet no meio: nada se perde, reenvia | SIM | 30 s offline: pedaços ficam no IndexedDB; ao voltar a rede chegam todos (5 de 5) |
| Só admin acessa; cada acesso registrado | SIM | motorista e sem login recebem 401; `acessos` no índice |
| Microfone/câmera pedidos **na primeira abertura**, antes de corrida | CÓDIGO PRONTO, não provado no aparelho | tela "Permissões do aparelho" (motorista) com Microfone e Câmera; gravação obrigatória trava "Ficar online" sem eles |
| Serviço em primeiro plano com tipos microfone+câmera (tela apagada) | CÓDIGO PRONTO, APK compilado, **não provado com a tela apagada** | manifesto tem `FOREGROUND_SERVICE_MICROPHONE/CAMERA` e `foregroundServiceType="location|microphone|camera"`; o emulador do computador travou (sistema sem resposta) e não deu para rodar a corrida nele |
| Passageiro | NÃO grava; só mostra "Esta corrida é gravada" | quem grava é só o app do motorista |

## O que NÃO é garantido (e por quê)
- **Tela apagada / app em segundo plano:** o app só pode gravar com o serviço em primeiro plano (já declarado). No Android 11 ou mais novo a **câmera** em segundo plano é restrita e alguns fabricantes (Xiaomi, Samsung) cortam mesmo assim: o áudio tende a continuar, o vídeo pode parar. Só um aparelho real prova isso: roteiro em `docs/ROTEIRO_APARELHO_REAL.md` (gravar 3 min com a tela apagada e conferir no painel).
- **Primeiro minuto:** antes, o 1º pedaço só saía aos 60 s (fechar o app antes perdia tudo). Agora o pedaço é de 15 s: perda máxima ≈ 15 s.
- **Motorista que desliga "gravar" nos ajustes:** vale a escolha dele, a menos que o painel marque gravação **obrigatória**.

## Tamanho (medido no teste)
| Tipo | MB por minuto | Por hora |
|---|---|---|
| Só áudio (Opus 24 kbps) | ≈ 0,12 | ≈ 7 MB |
| Áudio + vídeo 480p (300 kbps) | ≈ 1,5 | ≈ 90 MB |

Medido: áudio 138 809 B em 71 s; vídeo+áudio 1 818 905 B em 71 s (imagem falsa com movimento constante: câmera real parada costuma pesar menos).

GB por mês = corridas por dia × minutos por corrida × MB por minuto × 30 ÷ 1024 (a empresa guarda por `dias` (padrão agora 90; ocorrências 365), então o espaço em uso ≈ 3 meses de gravações — multiplique o GB/mês por 3 (ou pelo prazo)).

Exemplos com corrida de 20 min:
| Corridas/dia | Só áudio | Áudio + vídeo |
|---|---|---|
| 50 | ≈ 3,4 GB | ≈ 44 GB |
| 100 | ≈ 6,9 GB | ≈ 88 GB |
| 300 | ≈ 21 GB | ≈ 264 GB |
| 1000 | ≈ 69 GB | ≈ 879 GB |

Reduzir: deixar vídeo desligado em Regras do motorista, ou baixar "dias de guarda". Corridas com SOS/ocorrência ou marcadas "guardar" não são apagadas.

## Padrões desta versão
Gravação ligada; **vídeo ligado por padrão** (Regras do motorista › Gravação › vídeo; desligue para só áudio). Empresa que já tinha o valor salvo (UP Corridas em produção) precisa ligar o vídeo no painel.
