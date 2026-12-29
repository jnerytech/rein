# What check.sh and install.sh both know (ADR 0033, section 8). Read by them, never run. Bash 3.2, as macOS has it.

# The Node that rein gets for itself: one exact version of the official archive, with the SHA-256 of each file. At a
# release: https://nodejs.org/dist/v<version>/SHASUMS256.txt, and tests/setup/scripts.test.ts.
NODE_VERSION=26.15.1
NODE_NEEDS=26.15

node_sha() {
  case "$1" in
    linux-x64) echo 1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd ;;
    linux-arm64) echo 445cbe20f8dd106dabd470c81bcb0f7758684dac81dc2b68dffcb8af6de927b5 ;;
    linux-x64-musl) echo c73d3bc92ade871b5d7a1f325deb7ea411503b3b7094b71833f7562a5b7bf0dd ;;
    darwin-x64) echo e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32 ;;
    darwin-arm64) echo 61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515 ;;
  esac
}

has() { command -v "$1" >/dev/null 2>&1; }

# linux, macos, windows, or other.
system() {
  case "$(uname -s 2>/dev/null)" in
    Linux) echo linux ;;
    Darwin) echo macos ;;
    MINGW* | MSYS* | CYGWIN*) echo windows ;;
    *) echo other ;;
  esac
}

# The name of the archive for this machine, as in linux-x64; nothing when there is none.
node_build() {
  local os cpu libc=
  case "$(system)" in linux) os=linux ;; macos) os=darwin ;; *) return ;; esac
  case "$(uname -m)" in x86_64 | amd64) cpu=x64 ;; arm64 | aarch64) cpu=arm64 ;; *) return ;; esac
  if [ "$os" = linux ] && ! has apt-get && ls /lib/ld-musl-* >/dev/null 2>&1; then libc=-musl; fi
  [ -n "$(node_sha "$os-$cpu$libc")" ] && echo "$os-$cpu$libc"
}

# Whether a library the official Node of Linux needs is missing: small systems come without it.
lacks_libatomic() {
  [ "$(system)" = linux ] || return 1
  local file
  for file in /lib/libatomic.so.1 /usr/lib/libatomic.so.1 /lib64/libatomic.so.1 /usr/lib64/libatomic.so.1 /lib/*/libatomic.so.1 /usr/lib/*/libatomic.so.1; do
    [ -e "$file" ] && return 1
  done
  return 0
}

# The program that installs packages here; nothing when it is none of these.
packager() {
  local name
  case "$(system)" in
    linux) for name in apt-get dnf pacman zypper apk; do if has "$name"; then echo "$name"; return; fi; done ;;
    macos) if has brew; then echo brew; fi ;;
    windows) if has winget; then echo winget; fi ;;
  esac
}

# Whether version $1 is $2 or later, by its first three numbers.
at_least() {
  local a b i
  IFS=. read -r -a a <<<"$1"
  IFS=. read -r -a b <<<"$2"
  for i in 0 1 2; do
    [ "$((10#${a[i]:-0}))" -gt "$((10#${b[i]:-0}))" ] && return 0
    [ "$((10#${a[i]:-0}))" -lt "$((10#${b[i]:-0}))" ] && return 1
  done
  return 0
}

# The first version number in what a program says of itself; nothing else of it is printed.
version_in() { grep -oE '[0-9]{1,6}(\.[0-9]{1,6}){1,2}' | head -n 1; }

# The version of this skill's plugin, which is rein's.
wanted_rein() { sed -n 's/^ *"version": *"\([0-9][0-9.]*\)".*/\1/p' "$HERE/../../../.claude-plugin/plugin.json" | head -n 1; }

OWN_DIR="$HOME/.local/share/rein-node"
STARTER="$HOME/.local/bin/rein"
STARTER_MARK='# Written by the setup of rein (rein-own-node).'

# Whether the file at $STARTER is the one the setup writes.
is_own_starter() { [ -f "$STARTER" ] && [ ! -L "$STARTER" ] && [ "$(sed -n 2p "$STARTER" 2>/dev/null)" = "$STARTER_MARK" ]; }

# Whether the file at $STARTER is the one npm writes for `--prefix ~/.local`.
is_npm_local() {
  case "$(readlink "$STARTER" 2>/dev/null)" in ../lib/node_modules/@jnerytech/rein/*) return 0 ;; esac
  return 1
}

# Whether `git` is only the stand-in macOS has before its developer tools: to run it opens a window that offers them.
is_git_stub() { [ "$(system)" = macos ] && [ "$(command -v git)" = /usr/bin/git ] && ! xcode-select -p >/dev/null 2>&1; }

# The program that manages the Node found first, when one does: its global programs go with one version of Node.
manager_of() {
  case "$1" in
    */.nvm/* | */nvm/versions/*) echo nvm ;;
    */fnm_multishells/* | */fnm/*) echo fnm ;;
    */.volta/*) echo volta ;;
    */mise/*) echo mise ;;
    */.asdf/*) echo asdf ;;
  esac
}

# Which row puts rein in place here: with npm when the Node of the whole machine serves, else with a Node of its own.
rein_row() {
  local node
  node=$(command -v node 2>/dev/null)
  if [ -n "$node" ] && has npm && [ -z "$(manager_of "$node")" ] && ! is_own_starter; then
    if at_least "$(node --version 2>/dev/null | version_in)" "$NODE_NEEDS"; then echo rein-npm; return; fi
  fi
  if [ -n "$(node_build)" ]; then echo rein-own-node; else echo -; fi
}
