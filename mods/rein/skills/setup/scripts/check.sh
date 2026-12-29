#!/usr/bin/env bash
# What this machine has for rein (ADR 0033, section 8). It only reads. One line for each thing, between tabs:
# name, ok | old | missing, version or -, a remark or -, and the row of install.sh that puts it in place, or -.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$HERE/common.sh"

# The version of Node the project asks for: read as text, a few plain characters and no more.
pin=
if [ -f .nvmrc ] && [ ! -L .nvmrc ]; then
  pin=$(head -c 200 .nvmrc | head -n 1 | tr -cd '0-9A-Za-z.*/-' | cut -c1-40)
fi
# A commit needs both, from the project's own settings too. What they are is never printed.
lacks_name=
if has git && ! is_git_stub; then
  [ -n "${GIT_AUTHOR_NAME:-$(git config user.name 2>/dev/null)}" ] || lacks_name='git config --global user.name "THEIR NAME"'
  [ -n "${GIT_AUTHOR_EMAIL:-$(git config user.email 2>/dev/null)}" ] || lacks_name="${lacks_name:+$lacks_name and }git config --global user.email THEIR@EMAIL"
fi
# Managers of versions read files of the folder they run in.
cd "$HOME" || exit 1

line() { printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "${3:--}" "${4:--}" "${5:--}"; }

# $1 the program, $2 its remark when it is missing.
packaged() {
  local version= row=- remark=$2
  # The one that would open a window is not run: this script only reads.
  if [ "$1" = git ] && is_git_stub; then remark="$2; here it comes with xcode-select --install, which opens a window of macOS"
  elif [ "$1" = tmux ]; then version=$(tmux -V 2>/dev/null | version_in)
  else version=$("$1" --version 2>/dev/null | version_in); fi
  if [ -n "$version" ]; then
    line "$1" ok "$version"
    return
  fi
  if [ -n "$(packager)" ]; then row=$1; fi
  line "$1" missing - "$remark" "$row"
}

os=$(system)
line system ok - "$os $(uname -m 2>/dev/null | tr -cd '0-9A-Za-z_-')"

rein_place=$(rein_row)
node=$(command -v node 2>/dev/null)
remark=
if [ -n "$node" ]; then
  version=$(node --version 2>/dev/null | version_in)
  by=$(manager_of "$node")
  remark="${by:+managed by $by}${pin:+${by:+; }this project asks for $pin}"
  if at_least "${version:-0}" "$NODE_NEEDS"; then
    line node ok "$version" "$remark"
  elif is_own_starter; then
    line node ok "$version" "rein has a Node of its own${remark:+; $remark}"
  elif [ "$os" = windows ]; then
    line node old "$version" "rein needs $NODE_NEEDS or later; the new one takes the place of this one for every project${remark:+; $remark}" "$(if has winget; then echo node; else echo -; fi)"
  else
    line node old "$version" "rein needs $NODE_NEEDS or later; it gets one of its own and this one stays${remark:+; $remark}" "$rein_place"
  fi
elif is_own_starter; then
  line node ok - "rein has a Node of its own"
elif [ "$os" = windows ]; then
  line node missing - "rein needs $NODE_NEEDS or later: https://nodejs.org/en/download" "$(if has winget; then echo node; else echo -; fi)"
elif [ "$rein_place" = - ]; then
  line node missing - "rein needs $NODE_NEEDS or later, and there is no official archive for this machine: https://nodejs.org/en/download"
else
  line node missing - "rein needs $NODE_NEEDS or later, and gets one of its own" "$rein_place"
fi

if [ "$rein_place" = rein-own-node ] && ! is_own_starter && lacks_libatomic; then
  line libatomic missing - "a small library that Node needs; put it in place before Node" "$(if [ -n "$(packager)" ]; then echo libatomic; else echo -; fi)"
fi
packaged git "it keeps the history, and gives each member a folder of its own"
if [ -n "$lacks_name" ]; then line git-identity missing - "a commit fails without it; the person runs, with their own values: $lacks_name"; fi
if [ "$os" = windows ]; then
  line tmux missing - "not on Windows: rein runs a team there without it"
else
  packaged tmux "a team needs it; one session does not"
fi

wanted=$(wanted_rein)
rein=$(command -v rein 2>/dev/null)
outside=
if [ -z "$rein" ] && { is_own_starter || is_npm_local; }; then
  rein=$STARTER
  outside="it is in ~/.local/bin, which this terminal does not look in"
fi
if [ -z "$rein" ]; then
  line rein missing - "$(if [ "$rein_place" = - ]; then echo 'after Node, in a new terminal'; fi)" "$rein_place"
else
  version=$("$rein" --version 2>/dev/null | version_in)
  if [ -n "$version" ] && at_least "$version" "${wanted:-0}"; then
    line rein ok "$version" "$outside"
  elif is_own_starter && [ "$rein" -ef "$STARTER" ]; then
    line rein old "$version" "this skill is of rein $wanted${outside:+; $outside}" rein-own-node
  elif is_npm_local && [ "$rein" -ef "$STARTER" ]; then
    line rein old "$version" "this skill is of rein $wanted${outside:+; $outside}" rein-npm
  elif has npm && [ "$rein" -ef "$(npm prefix -g 2>/dev/null)/bin/rein" ]; then
    line rein old "$version" "this skill is of rein $wanted" rein-npm
  else
    line rein old "$version" "this skill is of rein $wanted; update it the way it was installed: ${rein/#"$HOME"/~}"
  fi
fi

line claude "$(if has claude; then echo ok; else echo missing; fi)" "$(claude --version 2>/dev/null | version_in)"
