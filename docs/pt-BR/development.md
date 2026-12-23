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
npm run build     # compila o src/ em dist/
npm run dev       # recompila o dist/ a cada salvamento; com `npm link`, o `rein` o roda na hora
```

O `dist/` não está no git: faça o commit de uma mudança em `src/` sem o `dist/`. O `mods/rein-hub/shared/` também não está
no git: é uma cópia do `src/shared/` de que o hub precisa dentro da própria pasta, e o `npm test`,
o `npm run test:hub`, o `npm run build` e o `npm pack` a escrevem primeiro (o `npm run sync:hub` faz só isso).

## Integração contínua

O GitHub Actions roda `typecheck`, `build` e `test` a cada push na `main` e em todo pull request
(`.github/workflows/ci.yml`), no Linux e no Windows, com o Node 26.15, a versão mais antiga que o `engines` permite. Com
o nvm, o `nvm use` escolhe a linha do Node a partir do `.nvmrc`. No Windows os arquivos de teste são divididos em
quatro jobs, cada um com o seu `typecheck` e o seu `build`.

No Windows a suíte pula o que não funciona lá; o `tests/fakes/machine.ts` diz o quê e por quê. Um link para arquivo
exige o Modo de Desenvolvedor ou um administrador, e sem isso esses testes também são pulados.

Todo push na `main` e todo pull request contra ela também é analisado pelo
[SonarCloud](https://sonarcloud.io/project/overview?id=jnerytech_rein), com a cobertura do `src/`
(`.github/workflows/sonar.yml`). Ele só informa: um quality gate vermelho não bloqueia nem um merge nem uma
versão. Pull requests de forks e do Dependabot não recebem token, então não são analisados.

## Release

Para publicar no npm: não rode `npm publish` você mesmo. Envie uma tag de versão, e o GitHub Actions publica.

```sh
npm version 0.35.0 --no-git-tag-version   # atualiza o package.json e o package-lock.json
git commit -am "Release 0.35.0: <summary>"
git tag -a v0.35.0 -m v0.35.0
git push origin main v0.35.0
```

O `.github/workflows/release.yml` confere que a tag está na `main` e bate com o `package.json`. Ele testa,
compila e empacota o pacote num job, publica esse pacote com provenance em outro, e
cria o release no GitHub. Ele não tem token: o npm confia no repositório e no nome desse arquivo (trusted
publishing). A confiança é configurada uma vez, a partir de uma conta com autenticação em dois fatores:

```sh
npm trust github @jnerytech/rein --repo jnerytech/rein --file release.yml --allow-publish
```
