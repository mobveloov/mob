# Armazenamento externo das gravações (passo a passo para o dono)

Para que serve: guardar áudio e vídeo das corridas fora do disco do servidor. O disco só fica com a cópia dos últimos dias (padrão 3).
**Sem este passo, nada quebra:** o painel segue gravando no disco, como hoje.

Prazos (mudam em Configurações › Gerais › Regras do motorista): áudio 90 dias, vídeo 30 dias, corrida com ocorrência 1 ano, retida com cadeado sem prazo.
A limpeza também apaga do armazenamento externo.

## 1. Crie o bucket (escolha UM)

**Backblaze B2 (mais barato para guardar)**
1. Crie a conta em backblaze.com e abra **Buckets › Create a Bucket**.
2. Nome: por exemplo `up-gravacoes`. Deixe **Privado** (Private). Não ligue acesso público.
3. Anote o **Endpoint** do bucket (parece `s3.us-west-004.backblazeb2.com`). A região é a parte do meio (`us-west-004`).
4. Abra **Application Keys › Add a New Application Key**. Limite a chave a **esse bucket** e dê leitura e escrita.
5. Copie o **keyID** e a **applicationKey** (ela só aparece uma vez).

**Cloudflare R2 (sem cobrança de saída de dados)**
1. No painel da Cloudflare abra **R2 › Create bucket**. Nome: `up-gravacoes`. Deixe privado.
2. Em **R2 › Manage API Tokens › Create API token**, permissão **Object Read & Write**, só para esse bucket.
3. Copie o **Access Key ID**, o **Secret Access Key** e o endpoint (`https://<ID_DA_CONTA>.r2.cloudflarestorage.com`). A região é `auto`.

## 2. Coloque as 5 variáveis na VPS (só estas linhas)
No servidor, na pasta do projeto (`mob`). **Não apague nem reescreva o arquivo `.env`.**

Primeiro a cópia de segurança:
```
cp painel/.env painel/.env.bak-$(date +%Y%m%d)
```
Depois acrescente as 5 linhas no fim (troque os valores):
```
cat >> painel/.env <<'FIM'
GRAVACOES_S3_ENDPOINT=https://s3.us-west-004.backblazeb2.com
GRAVACOES_S3_REGION=us-west-004
GRAVACOES_S3_BUCKET=up-gravacoes
GRAVACOES_S3_ACCESS_KEY=cole-o-keyID-aqui
GRAVACOES_S3_SECRET_KEY=cole-a-applicationKey-aqui
FIM
```
Se alguma dessas linhas já existir no arquivo, edite só aquela linha.
Reinicie só o painel (os dados em /dados e /banco ficam como estão):
```
docker compose up -d painel
```

## 3. Confira
Abra **Configurações › Gerais › Regras do motorista › Gravação das corridas**. A linha de armazenamento deve dizer **ligado**, com o nome do bucket.
Em até 10 minutos depois de uma corrida gravada terminar, ela aparece como "No armazenamento externo" em **Corridas › Gravações**.
Se der erro de envio, o painel tenta de novo sozinho a cada 10 minutos e mostra o erro na gravação.

## Segurança
- A chave e o segredo ficam só no `.env` da VPS. Nunca vão para o Git nem aparecem no painel.
- O link para ouvir uma gravação do bucket dura poucos minutos e só o administrador consegue gerá-lo.
- Para voltar ao disco só: apague as 5 linhas (ou deixe vazias) e rode `docker compose up -d painel`. As gravações já enviadas continuam no bucket.

Testes: `painel/test/gravacoes-s3.test.ts` (S3 falso, assinatura conferida com o exemplo oficial da AWS).
