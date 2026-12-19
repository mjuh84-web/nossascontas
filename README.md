# Dívidas do Casal — versão hospedável

Site só de dívidas do casal: meta diária por janela, teto de R$ 150 brutos/dia,
cartões com fechamento/vencimento, contas fixas, importação dos prints via IA
(Adicionar → Colar banco), dívida de terceiro separada, sincronização entre os
dois celulares com um acesso só. Começa vazio, sem nenhum dado inventado.

## O que sobe para o GitHub (exatamente isto)

Na **raiz do repositório** (não entre em nenhuma pasta antes de arrastar),
arraste estes itens do ZIP, um por um ou todos juntos:

1. a pasta **`public`** inteira (dentro dela: `index.html`, `app.js`, `motor.js`, `style.css`)
2. a pasta **`netlify`** inteira (dentro dela: `functions/state.mjs` e `functions/state-core.mjs`)
3. o arquivo **`netlify.toml`**
4. o arquivo **`package.json`**
5. o arquivo **`README.md`** (este)

Não arraste o conteúdo solto das pastas para a raiz: as pastas `public` e
`netlify` precisam existir no repositório com esses nomes. Não sobe mais nada:
sem testes, sem relatório, sem senha escrita em arquivo nenhum.

## Ligar no Netlify

1. Netlify → **Add new site → Import an existing project → GitHub** → escolha o repositório.
2. Build settings: o `netlify.toml` já define tudo (publish `public`, functions `netlify/functions`). Não precisa preencher build command.
3. **Deploy**. Cada deploy consome créditos do plano — suba uma vez, confira, e só redeploye se precisar corrigir algo.
4. O armazenamento compartilhado usa **Netlify Blobs**, que liga sozinho com a function; não precisa criar banco nem configurar nada.
5. Abra o link do site nos dois celulares e adicione à tela inicial. Um alterou, o outro vê em até ~15 segundos (ou ao voltar para a aba).

## Senha (recomendado)

Sem senha, **qualquer pessoa com o link vê e altera as dívidas de vocês**.
Para proteger com uma senha simples compartilhada dos dois:

1. Netlify → site → **Site configuration → Environment variables → Add a variable**
2. Key: `SITE_PASSWORD` — Value: a senha que vocês escolherem (só números funciona bem no celular).
3. **Deploys → Trigger deploy → Deploy site** (isso gasta um deploy/créditos).
4. Cada celular pede a senha uma vez e guarda só no aparelho.

Nunca escreva a senha no código nem no GitHub.

## Como funciona a sincronização

Um estado único do casal fica guardado no servidor (Netlify Blobs). Cada
alteração salva com número de versão; se os dois alterarem ao mesmo tempo, o
segundo aparelho recarrega a versão mais nova em vez de sobrescrever por cima,
e avisa na tela. Backup em **Ajustes → Exportar/Importar backup (JSON)**.

## Correção + layout novo (2026-12-19)

Se o site já está no ar, baixe o ZIP de correção, extraia e, na **raiz do
repositório no GitHub** (sem entrar em pasta nenhuma), use **Add file →
Upload files** e arraste **tudo junto de uma vez**: a pasta `public`, a pasta
`netlify`, o `netlify.toml` e o `README.md`. O GitHub reconhece os caminhos,
substitui os arquivos certos e faz **um commit só = um deploy só**. Não suba
pasta por pasta, senão gasta deploy à toa. Depois feche e reabra o site nos
dois celulares.

Layout novo: meta de hoje grande no topo; cartões agrupados pelo **total da
fatura** com selo grande **VENCE dd/mm**, **faltam X dias**, fechamento menor
e itens só ao tocar em **Ver itens**. Contas fixas no mesmo padrão, com valor
real do mês editável. Classificação separada: conta fixa mensal, cartão
parcelado, cartão à vista sem parcela, parcelada fora do cartão, avulsa e
débito. Débito já saiu da conta: na prévia vem fora do total/meta e, por
padrão, não é salvo como dívida. Importação continua em Adicionar → Colar
banco, com prévia É nossa/Não é nossa e tipo corrigível antes de salvar.
