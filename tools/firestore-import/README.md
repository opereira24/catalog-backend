# Importador Firestore para PostgreSQL

Lê o backup JSON do Firestore do back-office antigo (formato 2, gerado por
`dcbo/scripts/backup.js`) e grava-o nas tabelas do catalog-backend. Usa-se uma vez, no corte do
Firebase, e pode ensaiar-se as vezes que for preciso.

O backup, o mapa de utilizadores e o relatório têm dados pessoais: ficam fora do git (a pasta
`data/` está no `.gitignore`). Este repositório é público.

## Preparar

Precisa de Node 20 ou mais recente.

```powershell
npm install
```

```powershell
npm test
```

## Correr

Sem `--apply` nada é gravado: o comando só transforma o backup, mostra as contagens e escreve o
relatório. Serve para ver o que vai acontecer.

```powershell
node src/import.js --backup D:\caminho\backup.json --users D:\caminho\utilizadores.json
```

Para gravar, a ligação vem da variável de ambiente `DATABASE_URL` (nunca é mostrada; o comando
só mostra o servidor e o nome da base de dados).

```powershell
$env:DATABASE_URL = "postgresql://utilizador:password@servidor/base?sslmode=verify-full"
```

```powershell
node src/import.js --backup D:\caminho\backup.json --users D:\caminho\utilizadores.json --apply
```

Se a base de dados não for local, o comando para e pede `--allow-remote`, depois de mostrar para
onde ia gravar. Confirma sempre o servidor antes de repetir com essa opção. «Local» quer dizer
só que o servidor responde nesta máquina: um túnel para outra base de dados também passa por
local, por isso lê sempre a linha «Base de dados: ... em ...» antes de continuar.

`--verify` compara a base de dados com o backup sem gravar nada. O comando sai com erro (código
1) se alguma coisa não coincidir.

## O que a verificação prova

Corre sempre depois de `--apply`, e sozinha com `--verify`:

- cada linha importada é lida da base de dados e comparada, coluna a coluna, com o backup já
  transformado (dá a contagem por tabela);
- as somas e contagens das transações por tipo, calculadas diretamente do backup, são comparadas
  com as da base de dados;
- os campos que passam sem transformação (ano, quilómetros, preço e vendido dos carros,
  contadores de clientes e parceiros, tipo e valor das transações) são comparados com o
  documento original, sem passar pelo código de transformação.

Os documentos que não foram importados não fazem falhar a verificação, mas aparecem num aviso no
fim e no relatório, com o motivo.

Com `npm run`, o PowerShell 5.1 não passa as opções ao script: usa `node src/import.js`
diretamente, como nos exemplos.

## O que faz a cada dado

| Firestore | PostgreSQL |
| --- | --- |
| id do documento | `id` = UUID v5 de `<coleção>/<id>` com o namespace fixo de `src/uuid5.js` |
| `partnerId`, `clienteId`, `carroId`, `leadId` | o UUID v5 do documento referido; se não existir no backup fica vazio, com aviso |
| Timestamps | `timestamptz`; datas sem hora (`data`, `dataCompra`, `followUpDate`) ficam no dia de Lisboa |
| `transactions.valor` negativo | valor positivo; o sentido vem de `tipo` |
| `clients.carsPurchased` | `purchases_count` |
| `partners.totalCars` | `cars_count` |
| `users.authId` | `auth_subject`, pelo mapa de utilizadores |
| entidades HTML (`&lt;`, `&#x2F;`, ...) em textos | o carácter original |
| `cars.images` e `cars.imageThumbnails` | uma linha de `car_images` por imagem, pela ordem |
| `notifications.lido` | `read` |
| lead sem `origem` | `backoffice` |
| transação `venda` de um carro com categoria `venda_veiculo` ou `comissao_venda` | `system_generated = true`, para a reversão da venda a apagar |

O namespace do UUID v5 é o mesmo que o site (`dc`) usa para converter os links antigos dos
carros. Não pode mudar, e os vetores de teste dos dois lados têm de coincidir.

## Mapa de utilizadores

As contas passam do login do Firebase para o Auth0, e o identificador muda. O ficheiro diz, para
cada utilizador, qual é o `sub` da conta no Auth0 (em Auth0, User Management, Users, campo
`user_id`). A chave pode ser o `authId` do Firebase ou o email.

```json
{
  "ana@example.com": "auth0|0123456789abcdef01234567"
}
```

Um utilizador sem entrada no mapa não é importado e aparece no relatório. Não é grave: um admin
regista o seu próprio perfil ao entrar no back-office e os restantes registam-se no ecrã de
utilizadores.

## Relatório

Fica em `data/relatorio-importacao.json` (ou no caminho de `--report`). Tem contagens por
coleção e por tabela, os campos e coleções sem correspondência, os ajustes feitos, os avisos e
os documentos que não puderam ser importados, sempre por coleção e id, nunca com valores. Nada
é descartado sem ficar lá escrito.

## Correr mais de uma vez

- A segunda execução atualiza as mesmas linhas, não duplica.
- Tudo é gravado numa única transação: se algo falhar, não fica nada a meio.
- O importador nunca apaga dados, com uma exceção: as fotos de um carro importado passam a ser
  as do backup. Documentos apagados no Firestore entre dois backups ficam na base de dados e são
  contados na verificação («linhas de importações anteriores que já não estão no backup»).
- Voltar a importar repõe os valores do backup. Depois de o back-office novo começar a ser
  usado, uma nova importação desfaz o que lá foi alterado nos registos importados.
- Se um perfil de utilizador já existir com o mesmo `auth_subject`, é atualizado sem mudar o id,
  com o nome, a role e o estado do backup. Um utilizador que estava desativado no back-office
  antigo fica desativado, mesmo que entretanto se tenha registado no novo.

## Ensaiar num PostgreSQL local

Nunca ensaiar na produção. Com o Docker Desktop a correr:

```powershell
docker run -d --name dc-import-ensaio -e POSTGRES_USER=ensaio -e POSTGRES_PASSWORD=ensaio-local -e POSTGRES_DB=catalog_ensaio -p 127.0.0.1:55432:5432 postgres:16-alpine
```

O esquema é criado pelo próprio backend (Flyway) ao arrancar contra a base de dados vazia, com
`DB_URL=jdbc:postgresql://127.0.0.1:55432/catalog_ensaio`, `DB_USERNAME=ensaio` e
`DB_PASSWORD=ensaio-local`. Depois:

```powershell
$env:DATABASE_URL = "postgresql://ensaio:ensaio-local@127.0.0.1:55432/catalog_ensaio"
```

```powershell
node src/import.js --backup D:\caminho\backup.json --apply
```

```powershell
docker rm -f dc-import-ensaio
```
