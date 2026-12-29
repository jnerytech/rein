# Desenvolvimento

[← rein](README.md) · [English](../en/development.md)

Para trabalhar no próprio rein: compilar, conferir uma mudança e publicar uma versão.

## A partir de um clone local

```sh
git clone https://github.com/jnerytech/rein.git
cd rein
npm install
npm run build
npm link        # agora o `rein` roda o seu build local
```

Instalar direto do GitHub não funciona: o repositório não tem o `dist/` compilado, que o
`npm publish` gera. Um clone precisa rodar `npm run build` antes de o `rein` funcionar.

Para conferir o pacote publicado sem mexer no `rein` linkado: `npx @jnerytech/rein@latest --version`.

## Verificações

```sh
npm test          # vitest (copia o src/shared para o hub antes)
npm run test:hub  # os testes do próprio hub, com `claude plugin test`
npm run test:coverage  # o vitest de novo, com um relatório de cobertura em coverage/
npm run typecheck
npm run typecheck:hub  # os tipos do hub (veja abaixo)
npm run build     # compila o src/ em dist/
npm run dev       # recompila o dist/ a cada salvamento; com `npm link`, o `rein` o roda na hora
```

O `dist/` não está no git: faça o commit de uma mudança em `src/` sem o `dist/`. O `mods/rein-hub/shared/` também não está
no git: é uma cópia do `src/shared/` de que o hub precisa dentro da própria pasta, e o `npm test`,
o `npm run test:hub`, o `npm run build` e o `npm pack` a escrevem primeiro (o `npm run sync:hub` faz só isso).

Os tipos contra os quais o hub é conferido, `mods/rein-hub/.claude-plugin/types/`, não estão no git: o Claude Code os
escreve quando uma sessão carrega o hub (`claude --plugin-dir mods/rein-hub`). Numa máquina Linux sem conta, o
`npm run hub:types` os escreve.

## Imagens da documentação

As imagens em `docs/images/` são o programa de verdade, capturado numa equipe de demonstração com um modelo roteirizado.
Faça de novo quando mudar o menu, o hub ou a saída de um comando, e olhe cada uma antes de commitar:

```sh
npm run build
node scripts/docs-images.mjs
```

Precisa de Linux com `bwrap`, `tmux`, `git` e `claude` no `PATH`. O Claude Code roda num sandbox sem rede e com uma home
descartável: nenhuma conta sua é usada e nada da sua máquina aparece. `DOCS_IMAGES_LANG=en` faz um idioma só. O README
no npm aponta para as imagens da branch `main`, então uma nova só aparece lá depois do push.

## Integração contínua

O GitHub Actions roda `typecheck`, `build` e `test` a cada push na `main` e em todo pull request
(`.github/workflows/ci.yml`), no Linux e no Windows, com o Node 26.15, a versão mais antiga que o `engines` permite. Com
o nvm, o `nvm use` escolhe a linha do Node a partir do `.nvmrc`. No Windows os arquivos de teste são divididos em
oito jobs, cada um com o seu `typecheck` e o seu `build`.

O hub tem um job próprio, no Linux e no Windows: ele instala a versão do Claude Code que o workflow nomeia e roda o
`test:hub`, sem conta; no Linux também confere os tipos do hub. Uma versão nova passa pelo mesmo, no Linux, antes de ser
publicada.

No Windows a suíte pula o que não funciona lá; o `tests/fakes/machine.ts` diz o quê e por quê. Um link para arquivo
exige o Modo de Desenvolvedor ou um administrador, e sem isso esses testes também são pulados.

Todo push na `main` e todo pull request contra ela também é analisado pelo
[SonarCloud](https://sonarcloud.io/project/overview?id=jnerytech_rein), com a cobertura do `src/`
(`.github/workflows/sonar.yml`). Ele só informa: um quality gate vermelho não bloqueia nem um merge nem uma
versão. Pull requests de forks e do Dependabot não recebem token, então não são analisados.

## Release

Para publicar no npm: não rode `npm publish` você mesmo. Envie uma tag de versão, e o GitHub Actions publica.

Antes do `npm version`, confira o servidor das ferramentas da equipe contra o Claude Code e o opencode de hoje:

```sh
npm run build
node scripts/check-team-tools.mjs --opencode <path to opencode>
```

A parte do Claude Code faz uma chamada curta, com um modelo barato, na **sua conta**, por isso é uma pessoa que a
inicia: ela não faz parte do `npm test` nem do GitHub Actions. A parte do opencode usa um modelo falso e não custa nada.
O script mostra a versão de cada programa e o que passou. Um programa que não está instalado é informado, e o script
termina com erro: ele não passou.

```sh
npm version 0.35.0 -m "Release %s: <summary>"   # package.json, package-lock.json, os dois arquivos do plugin, o commit e a tag
git push origin main
git push origin v0.35.0   # depois que as verificações desse commit passarem no GitHub
```

O plugin com o `/rein:setup` é instalado a partir do `.claude-plugin/marketplace.json` da `main`, que aponta a tag de uma
versão (ADR 0033). O `npm version` o leva para a tag nova, junto com a versão em `mods/rein`; até a tag ser enviada, a
instalação falha, então envie a tag logo depois da `main`. Com a versão publicada, grave o commit da tag ao lado da tag,
num commit próprio, porque uma tag pode ser movida e um commit não:

```sh
node scripts/release-entry.mjs pin "$(git rev-parse --verify 'refs/tags/v0.35.0^{commit}')"
git commit .claude-plugin/marketplace.json -m "Pin the marketplace to v0.35.0"
git push origin main
```

Depois confira o que as pessoas recebem, com `HOME` e `CLAUDE_CONFIG_DIR` vazios:
`claude plugin install rein --marketplace jnerytech/rein` instala a versão nova. Se falhar, a entrada é lida da `main`:
um commit nela corrige, sem versão nova.

O `npm version` faz o commit e a tag num passo só, então a tag não aponta para um commit com outra versão. Ele para
quando um arquivo rastreado tem mudança sem commit.

Se uma verificação falhar por acaso, rode-a de novo e mantenha a tag. Se falhar por causa do código, a tag ainda
existe só na sua máquina. Apague-a com `git tag -d v0.35.0`, faça o commit da
correção e marque esse commit com `git tag -a v0.35.0 -m v0.35.0`: agora ele é o commit de release. Envie a `main`,
espere as verificações e então envie a tag. Uma tag já enviada só é apagada com a aprovação de quem mantém o projeto.

O `.github/workflows/release.yml` confere que a tag está na `main` e bate com o `package.json` e com os
dois arquivos do plugin. Ele testa,
compila e empacota o pacote num job, publica esse pacote com provenance em outro, e
cria o release no GitHub. Ele não tem token: o npm confia no repositório e no nome desse arquivo (trusted
publishing). A confiança é configurada uma vez, a partir de uma conta com autenticação em dois fatores:

```sh
npm trust github @jnerytech/rein --repo jnerytech/rein --file release.yml --allow-publish
```
