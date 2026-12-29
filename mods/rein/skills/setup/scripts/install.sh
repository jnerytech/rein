#!/usr/bin/env bash
# Puts one thing in place for rein (ADR 0033, section 8): `install.sh --show <row>` prints the command and what it
# changes, and runs nothing; `install.sh <row>` prints the same and runs it. The commands are here and nowhere else: who
# calls it names a row. Nothing runs with sudo, and nothing that came from the network runs before its hash is checked.
set -u
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$HERE/common.sh"

die() { printf 'install.sh: %s\n' "$1" >&2; exit "${2:-1}"; }

show=
if [ "${1:-}" = --show ]; then show=1; shift; fi
[ $# -eq 1 ] || die 'Usage: install.sh [--show] <row>, with a row that check.sh printed' 2
row=$1
# A manager of versions, and npm, read files of the folder they run in.
cd "$HOME" || exit 1

# What the row runs, one word each; what it changes; and whether it is the person who runs it.
command=()
says=
root=
new=
is_local=

package() {
  local by
  by=$(packager)
  case "$by" in
    apt-get) command=(apt-get install -y "$1") root=1 ;;
    dnf) command=(dnf install -y "$1") root=1 ;;
    pacman) command=(pacman -S --needed "$1") root=1 ;;
    zypper) command=(zypper install -y "$1") root=1 ;;
    apk) command=(apk add "$1") root=1 ;;
    brew) command=(brew install "$1") ;;
    winget) command=(winget install --exact --id "$2" --source winget) ;;
    *) die "there is no row for $1 on this system" ;;
  esac
  # Who is root already, as in a container, needs nobody else.
  [ "$(id -u)" = 0 ] && root=
  says="Installs $1 for the whole machine, with $by."
}

case "$row" in
  git) package git Git.Git ;;
  tmux)
    [ "$(system)" = windows ] && die 'there is no tmux on Windows, and rein does without it'
    package tmux ''
    ;;
  libatomic)
    # Arch has it in a package of the compiler's libraries.
    case "$(packager)" in
      apt-get | zypper) package libatomic1 '' ;;
      pacman) package gcc-libs '' ;;
      dnf | apk) package libatomic '' ;;
      *) die 'there is no row for libatomic on this system' ;;
    esac
    ;;
  node)
    [ "$(packager)" = winget ] || die 'the row node is for Windows'
    command=(winget install --exact --id OpenJS.NodeJS --source winget)
    says='Installs Node for the whole machine. It takes the place of the one that is there, for every project.'
    ;;
  rein-npm)
    has npm || die 'npm is not here'
    version=$(wanted_rein)
    [ -n "$version" ] || die 'the version of this skill cannot be read'
    prefix=$(npm prefix -g 2>/dev/null)
    command=(npm install -g --ignore-scripts "@jnerytech/rein@$version")
    says="Installs rein $version with npm, in $prefix."
    if [ "$(system)" != windows ] && { is_npm_local || ! { [ -w "$prefix/bin" ] && [ -w "$prefix/lib" ] && { [ ! -e "$prefix/lib/node_modules" ] || [ -w "$prefix/lib/node_modules" ]; }; }; }; then
      command=(npm install -g --ignore-scripts --prefix "$HOME/.local" "@jnerytech/rein@$version")
      says="Installs rein $version with npm in ~/.local, in your home folder. No setting of npm changes."
      is_local=1
      if { [ -e "$STARTER" ] || [ -L "$STARTER" ]; } && ! is_npm_local; then die 'there is a ~/.local/bin/rein that npm did not put there; move it away first'; fi
    fi
    ;;
  rein-own-node)
    build=$(node_build)
    [ -n "$build" ] || die 'there is no official archive of Node for this machine'
    version=$(wanted_rein)
    [ -n "$version" ] || die 'the version of this skill cannot be read'
    if { [ -e "$STARTER" ] || [ -L "$STARTER" ]; } && ! is_own_starter; then die 'there is a ~/.local/bin/rein that this setup did not write; move it away first'; fi
    command=(own_node "$build" "$version")
    says="Downloads https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-$build.tar.gz, checks its SHA-256, and unpacks it in ~/.local/share/rein-node, for rein alone. Installs rein $version there with its npm, and writes ~/.local/bin/rein, which starts it. No other Node, and nothing outside your home folder, changes. To remove it: delete those two."
    ;;
  *) die "there is no row called $(printf %s "$row" | tr -cd '0-9A-Za-z_-' | cut -c1-40)" 2 ;;
esac

# A word for the shell, between quotes when it needs them.
quoted() {
  case "$1" in
    '' | *[!0-9A-Za-z@%+=:,./_-]*) printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")" ;;
    *) printf %s "$1" ;;
  esac
}

fetch() {
  if has curl; then curl -fsSL --proto '=https' --max-time 900 -o "$2" "$1"
  elif has wget; then wget -q -T 60 -O "$2" "$1"
  else die 'it needs curl or wget to download'; fi
}

sha_of() {
  if has sha256sum; then sha256sum "$1"; elif has shasum; then shasum -a 256 "$1"; else die 'it needs sha256sum or shasum to check the download'; fi | cut -d' ' -f1
}

own_node() {
  local build=$1 version=$2 name="node-v$NODE_VERSION-$1" home said
  home="$OWN_DIR/$name"
  # A link here would send what follows somewhere else.
  for place in "$HOME/.local" "$HOME/.local/share" "$HOME/.local/bin"; do [ ! -e "$place" ] || [ -d "$place" ] || die "$place is not a folder"; done
  [ ! -L "$OWN_DIR" ] || die "$OWN_DIR is a link"
  mkdir -p "$OWN_DIR" "$HOME/.local/bin" || exit 1
  new=$(mktemp -d "$OWN_DIR/.new-XXXXXX") || exit 1
  # Not local: it goes away when the script ends, after this function.
  trap 'rm -rf "$new"' EXIT
  if [ "$("$home/bin/node" --version 2>/dev/null)" != "v$NODE_VERSION" ]; then
    fetch "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.gz" "$new/node.tar.gz" || die 'the download of Node failed; nothing changed'
    [ "$(sha_of "$new/node.tar.gz")" = "$(node_sha "$build")" ] || die 'what was downloaded is not the Node this rein knows; nothing changed'
    tar -xzf "$new/node.tar.gz" -C "$new" || die 'the archive of Node could not be unpacked; nothing changed'
    said=$("$new/$name/bin/node" --version 2>&1)
    [ "$said" = "v$NODE_VERSION" ] || die "the official Node does not run on this machine; nothing changed. It says: $(printf %s "$said" | head -n 1 | tr -cd '[:print:]' | sed 's/^.*bin\/node: //' | cut -c1-160)"
    # One that is there and does not start goes away with the rest of the new folder.
    [ ! -e "$home" ] || mv "$home" "$new/broken" || die 'the Node that is there could not be replaced'
    mv "$new/$name" "$home" || die 'Node could not be put in its place'
  fi
  PATH="$home/bin:$PATH" npm_config_prefix= NPM_CONFIG_PREFIX= "$home/bin/node" "$home/lib/node_modules/npm/bin/npm-cli.js" install -g --ignore-scripts --no-fund --no-audit --no-update-notifier --prefix "$home" "@jnerytech/rein@$version" ||
    die 'npm could not install rein; Node is in its place, and rein is not'
  local node cli bin
  node=$(quoted "$home/bin/node") cli=$(quoted "$home/lib/node_modules/@jnerytech/rein/dist/cli.js") bin=$(quoted "$home/bin")
  # Last in the path: a session finds this node only where there is no other.
  printf '%s\n' '#!/bin/sh' "$STARTER_MARK" '# To remove rein: delete this file and ~/.local/share/rein-node.' "PATH=\"\$PATH:\"$(quoted "$HOME/.local/bin"):$bin" 'export PATH' "exec $node $cli \"\$@\"" >"$new/rein" || exit 1
  chmod 755 "$new/rein" && mv -f "$new/rein" "$STARTER" || die '~/.local/bin/rein could not be written'
  "$STARTER" --version >/dev/null || die 'rein was installed and does not start'
  # Older ones stay: a session that is open may be running on them.
  printf 'rein %s is in place.\n' "$version"
}

# How to start what is in ~/.local/bin, when this terminal does not look there.
say_path() {
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) printf 'This terminal does not look in ~/.local/bin. Here, type ~/.local/bin/rein. For new terminals, add to the start file of your shell: export PATH="$HOME/.local/bin:$PATH"\n' ;;
  esac
}

if [ "${command[0]}" = own_node ]; then
  printf 'Command: install.sh rein-own-node\n'
else
  printf 'Command:%s' "${root:+ sudo}"
  for word in "${command[@]}"; do printf ' %s' "$(quoted "$word")"; done
  printf '\n'
fi
printf 'What it does: %s\n' "$says"
if [ -n "$root" ]; then
  printf 'It needs sudo, so the person runs that line in a terminal of theirs.\n'
  [ -n "$show" ] || exit 3
fi
[ -z "$show" ] || exit 0
"${command[@]}" || exit
if [ -n "$is_local" ] || [ "$row" = rein-own-node ]; then say_path; fi
if [ "$(system)" = windows ]; then printf 'This terminal may not find it yet: open a new one.\n'; fi
