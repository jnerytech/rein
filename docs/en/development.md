# Development

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/development.md)

For working on rein itself: build it, check a change and release it.

## From a local clone

```sh
git clone https://github.com/jnerytech/rein.git
cd rein
npm install
npm run build
npm link        # `rein` now runs your local build
```

Installing straight from GitHub does not work: the repository does not hold the compiled `dist/`, which
`npm publish` builds. A clone runs `npm run build` before `rein` works.

To check the published package without touching a linked `rein`: `npx @jnerytech/rein@latest --version`.

## Checks

```sh
npm test          # vitest (copies src/shared into the hub first)
npm run test:hub  # the hub's own tests, with `claude plugin test`
npm run test:coverage  # the vitest run again, with a coverage report in coverage/
npm run typecheck
npm run typecheck:hub  # the hub's types (see below)
npm run build     # compiles src/ into dist/
npm run dev       # recompiles dist/ on every save; with `npm link`, `rein` runs it right away
```

`dist/` is not in git: commit a change to `src/` without `dist/`. `mods/rein-hub/shared/` is not in git
either: it is a copy of `src/shared/` that the hub needs inside its own folder, and `npm test`,
`npm run test:hub`, `npm run build` and `npm pack` write it first (`npm run sync:hub` does it alone).

The types the hub is checked against, `mods/rein-hub/.claude-plugin/types/`, are not in git: Claude Code writes them
when a session loads the hub (`claude --plugin-dir mods/rein-hub`). On a Linux machine with no account,
`npm run hub:types` writes them.

## Pictures in the docs

The pictures in `docs/images/` are the real program, captured from a demo team with a scripted model. Make them again
when the menu, the hub or a command's output changes, and look at them before you commit:

```sh
npm run build
node scripts/docs-images.mjs
```

It needs Linux with `bwrap`, `tmux`, `git` and `claude` on the `PATH`. Claude Code runs in a sandbox with no network and
a throwaway home, so no account of yours is used and nothing of your machine shows. `DOCS_IMAGES_LANG=en` makes one
language. The README on npm links the pictures on the `main` branch, so a new one shows there after a push.

## Continuous integration

GitHub Actions runs `typecheck`, `build` and `test` on every push to `main` and on every pull request
(`.github/workflows/ci.yml`), on Linux and on Windows, with Node 26.15, the oldest version `engines` allows. With
nvm, `nvm use` picks the Node line from `.nvmrc`. On Windows the test files are split over eight jobs, each with its
own `typecheck` and `build`.

The hub has a job of its own, on Linux and on Windows: it installs the Claude Code version that the workflow names and
runs `test:hub`, with no account; on Linux it also checks the hub's types. A release runs the same on Linux before it
publishes.

On Windows the suite skips what cannot work there; `tests/fakes/machine.ts` says what and why. A link to a file
needs Developer Mode or an administrator, and without one those tests are skipped too.

Every push to `main` and every pull request against it is also analyzed by
[SonarCloud](https://sonarcloud.io/project/overview?id=jnerytech_rein), with the coverage of `src/`
(`.github/workflows/sonar.yml`). It only reports: a red quality gate blocks neither a merge nor a
release. Pull requests from forks and from Dependabot get no token, so they are not analyzed.

## Release

Releasing to npm: do not run `npm publish` yourself. Push a version tag, and GitHub Actions publishes it.

Before `npm version`, check the server of a team's tools against the Claude Code and the opencode of today:

```sh
npm run build
node scripts/check-team-tools.mjs --opencode <path to opencode>
```

The Claude Code part makes one short call with a cheap model on **your account**, so a person starts it: it is not part
of `npm test` or of GitHub Actions. The opencode part uses a fake model and costs nothing. It prints the version of each
program and what passed. A program that is not installed is said, and the script then ends with an error: it has not
passed.

```sh
npm version 0.35.0 -m "Release %s: <summary>"   # package.json, package-lock.json, the plugin's two files, the commit and the tag
git push origin main
git push origin v0.35.0   # once the checks of that commit pass on GitHub
```

The plugin with `/rein:setup` installs from `.claude-plugin/marketplace.json` on `main`, which names the tag of a
release (ADR 0033). `npm version` moves it to the new tag, with the version in `mods/rein`; until the tag is pushed an
install fails, so push it soon after `main`. When the release is out, write the tag's commit beside the tag, in a commit
of its own, since a tag can be moved and a commit cannot:

```sh
node scripts/release-entry.mjs pin "$(git rev-parse --verify 'refs/tags/v0.35.0^{commit}')"
git commit .claude-plugin/marketplace.json -m "Pin the marketplace to v0.35.0"
git push origin main
```

Then check what people get, with an empty `HOME` and `CLAUDE_CONFIG_DIR`:
`claude plugin install rein --marketplace jnerytech/rein` installs the new version. If it fails, the entry is read from
`main`: a commit there corrects it, with no new release.

`npm version` makes the commit and the tag in one step, so the tag does not name a commit with another
version. It stops when a tracked file has uncommitted changes.

If a check fails by chance, run it again and keep the tag. If it fails because of the code, the tag still exists only
on your machine. Delete it with `git tag -d v0.35.0`, commit the fix, and
tag that commit with `git tag -a v0.35.0 -m v0.35.0`: it is the release commit now. Push `main`, wait for the checks,
then push the tag. A tag already pushed is deleted only with the maintainer's approval.

`.github/workflows/release.yml` checks that the tag is on `main` and matches `package.json` and the
plugin's two files. It tests,
builds and packs the package in one job, publishes that package with provenance from another, and
creates the GitHub release. It holds no token: npm trusts the repository and that file name (trusted
publishing). The trust is set once, from an account with two-factor authentication:

```sh
npm trust github @jnerytech/rein --repo jnerytech/rein --file release.yml --allow-publish
```
