/**
 * The command that runs a program where the user's logins cannot be seen (ADR 0021, section 5, item 6): `unshare` of
 * util-linux, with no root. A mount, process, IPC and user namespace, in which this script mounts a list into an empty
 * root, then a second user namespace, which gives back the plain user and locks the mounts. It checks the view before the
 * program starts, and ends with it. No path is ever part of a script's text: each one is an argument of its own. The filter of
 * sockets (`seccomp.ts`) comes before the script, so all that runs in it is under it, the first process too. With a network of its own (`network.ts`), there is a network
 * namespace too, and the relay of `relay.ts` is started in it.
 */
import { realpathSync } from 'node:fs';
import { RELAY, type Forward } from './relay.js';
import { socketFilter } from './seccomp.js';

export type JailEntry =
  /** `src` of the system, shown at `dst` with what is mounted under it. */
  | { kind: 'ro' | 'rw'; src: string; dst?: string }
  /** A link at `dst`, to `target`. */
  | { kind: 'link'; dst: string; target: string }
  /** A copy of the file `src`, at `dst`. */
  | { kind: 'copy'; src: string; dst: string }
  /** A device of the system. */
  | { kind: 'dev'; src: string }
  /**
   * An empty folder that lasts as long as the program: anyone's, like `/tmp`, unless `mode` says otherwise. A folder of
   * devices is not: the kernel refuses to open one there.
   */
  | { kind: 'tmp'; dst: string; mode?: '755' }
  /** `pts`: terminals of its own. `proc`: its own processes. */
  | { kind: 'pts' | 'proc'; dst: string };

/** What the program must find before it starts, else nothing starts. */
export type JailCheck =
  /** `absent`: no such path. `frozen`: a write there is refused. */
  | { kind: 'absent' | 'frozen'; path: string }
  /** The folder holds no name but these. */
  | { kind: 'only'; path: string; names: readonly string[] };

export interface JailPlan {
  /** An empty folder of rein's that the new root is made on. */
  root: string;
  /** In the order they are mounted: a folder before what is mounted inside it. */
  entries: readonly JailEntry[];
  /** Links made once the view is up, in a folder the program can write: `at`, below `under`, leads to `target`. */
  links: readonly { at: string; under: string; target: string }[];
  checks: readonly JailCheck[];
}

export interface JailedCommand {
  /** The folder it starts in. */
  cwd: string;
  bin: string;
  args: readonly string[];
  /** The `PATH` of the program; the isolation is made with the system's own. */
  path: string;
  /** No terminal: for a program that runs commands, so none of them can reach the pane's. */
  detached?: boolean;
  /** Without the network: only for what has no use for it. */
  offline?: boolean;
  /**
   * A network of its own, with its own `127.0.0.1` alone, led out of by these forwards. `sockets` is the folder of the
   * socket files in the view: the relay makes its own there, and then the folder is made read-only.
   */
  network?: { forwards: readonly Forward[]; sockets: string };
  ids: { uid: number; gid: number };
}

/** How the outer process of an isolation is told apart, in its arguments, from any other `unshare`. */
export const JAIL_MARK = 'rein-jail';

/** The exit code of a view that could not be built or did not pass its check. */
export const JAIL_FAILED = 97;

export const UNSHARE = '/usr/bin/unshare';

/**
 * The shell function that makes the mount at a folder, and every mount under it, read-only; the script that holds it has
 * a \`fail\`. One by one, and then looked at in the kernel's table: the \`mount\` of some systems takes \`ro=recursive\`,
 * ends well and leaves the mounts under the folder writable.
 */
export const FREEZE = String.raw`
freeze() {
  # The table names a mount by its real path.
  top=$(readlink -f "$1") found=
  for step in remount look; do
    while read -r _ _ _ _ point flags _; do
      case $point in *\\*) point=$(printf '%b' "$point");; esac
      case $point in
        "$top"|"$top"/*)
          found=1
          if [ $step = remount ]; then
            mount -n -o remount,bind,ro none "$point" || fail "$point cannot be made read-only"
          else
            case ,$flags, in *,ro,*) ;; *) fail "$point can be written";; esac
          fi;;
      esac
    done < /proc/self/mountinfo
  done
  [ -n "$found" ] || fail "$1 is not in the table of mounts"
}
`;

const BUILD = `
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
fail() { printf 'rein: the isolation could not be made: %s\\n' "$1" >&2; exit ${JAIL_FAILED}; }
${FREEZE}
uid=$1 gid=$2 cwd=$3 root=$4 verify=$5 node=$6 relay=$7 forwards=$8 sockets=$9
shift 9
mount -n --make-rprivate / || fail "the mounts cannot be made private"
mount -n -t tmpfs -o mode=755 none "$root" || fail "the empty root cannot be made"

# No link on the way to a mount point: one left in a shown folder would lead the mount elsewhere.
plain() {
  p=$1
  while [ "$p" != "$root" ]; do
    [ ! -L "$p" ] || fail "\${p#"$root"} is a link"
    p=\${p%/*}
  done
}

n=$1; shift
while [ "$n" -gt 0 ]; do
  kind=$1 src=$2 dst=$3; shift 3; n=$((n-1))
  at=$root$dst
  plain "\${at%/*}"
  mkdir -p "\${at%/*}" || fail "no place for $dst"
  case $kind in
    link) ln -s "$src" "$at" || fail "no link at $dst";;
    copy) cp "$src" "$at" || fail "$src cannot be copied";;
    tmp) plain "$at"; mkdir -p "$at"; mount -n -t tmpfs -o mode="$src" none "$at" || fail "no empty $dst";;
    pts) plain "$at"; mkdir -p "$at"; mount -n -t devpts -o newinstance,ptmxmode=0666,mode=620 none "$at" || fail "no terminals of its own";;
    proc) plain "$at"; mkdir -p "$at"; mount -n -t proc proc "$at" || fail "no processes of its own";;
    dev) plain "$at"; : > "$at"; mount -n --bind "$src" "$at" || fail "$src cannot be shown";;
    ro|rw)
      plain "$at"
      # Looked at right before the mount: the path must still be the one asked for.
      [ "$(readlink -f "$src")" = "$src" ] || fail "$src is a link"
      if [ -d "$src" ]; then mkdir -p "$at"; elif [ ! -e "$at" ]; then : > "$at"; fi
      mount -n --rbind "$src" "$at" || fail "$src cannot be shown"
      if [ "$kind" = ro ]; then freeze "$at"; fi;;
  esac
done

cd "$root"
mkdir .old
pivot_root . .old || fail "the root cannot be changed"
umount -n -l /.old || fail "the old root cannot be taken away"
rmdir /.old
# With a source named, mount does not look the folder up in /etc/fstab, whose device is not in the view.
mount -n -o remount,bind,ro none / || fail "the root cannot be made read-only"
cd "$cwd" || fail "$cwd cannot be entered"
if [ -n "$forwards" ]; then
  ip link set lo up || fail "its own network cannot be set up"
  # Nothing of the system's network: no way but lo, and no socket that is not a file.
  [ "$(sed -n 's/^ *\\([^ :]*\\):.*/\\1/p' /proc/net/dev)" = lo ] || fail "its network is not its own"
  if grep -q ' @' /proc/net/unix; then fail "a socket of the system is seen"; fi
  mkfifo /run/rein-relay || fail "the relay cannot be started"
  # A process group of its own, so the pane's signals do not reach it; it ends with the isolation.
  NODE_OPTIONS= /usr/bin/setsid "$node" -e "$relay" "$forwards" </dev/null >/run/rein-relay 2>/dev/null &
  said=
  read -r said < /run/rein-relay || :
  [ "$said" = ready ] || fail "the relay did not start"
  rm -f /run/rein-relay
  freeze "$sockets"
fi
# Not \`exec\`: this shell stays the first process inside, which collects the children that end.
/usr/bin/unshare --user --map-user="$uid" --map-group="$gid" -- /bin/sh -c "$verify" ${JAIL_MARK} "$@"
exit $?
`;

const VERIFY = `
set -eu
fail() { printf 'rein: the isolation did not pass its own check: %s\\n' "$1" >&2; exit ${JAIL_FAILED}; }
n=$1; shift
while [ "$n" -gt 0 ]; do
  at=$1 under=$2 target=$3; shift 3; n=$((n-1))
  rest=\${at#"$under"/}
  part=$under
  # The folders on the way are made again where the program left something else, a link above all.
  while [ "\${rest#*/}" != "$rest" ]; do
    part=$part/\${rest%%/*}
    rest=\${rest#*/}
    if [ -L "$part" ] || [ ! -d "$part" ]; then rm -f -- "$part"; mkdir -- "$part"; fi
  done
  rm -rf -- "$at"
  ln -s -- "$target" "$at" || fail "no link at $at"
done
n=$1; shift
while [ "$n" -gt 0 ]; do
  kind=$1 path=$2 names=$3; shift 3; n=$((n-1))
  case $kind in
    absent) if [ -e "$path" ] || [ -L "$path" ]; then fail "$path is seen"; fi;;
    only)
      for entry in "$path"/* "$path"/.[!.]* "$path"/..?*; do
        [ -e "$entry" ] || [ -L "$entry" ] || continue
        case "/$names/" in *"/\${entry##*/}/"*) ;; *) fail "$entry is there";; esac
      done;;
    frozen)
      if [ -d "$path" ]; then
        if mkdir "$path/.rein-check" 2>/dev/null; then rmdir "$path/.rein-check"; fail "$path can be written"; fi
      elif ( : >> "$path" ) 2>/dev/null; then fail "$path can be written"; fi;;
  esac
done
detached=$1
PATH=$2; export PATH
shift 2
if [ "$detached" = 1 ]; then exec /usr/bin/setsid "$@"; fi
exec "$@"
`;

/** `word` as one word of a shell's command. */
export const quoted = (word: string): string => {
  const inside = word.replaceAll("'", String.raw`'\''`);
  return `'${inside}'`;
};

/** `command`, run in the view of `plan`. */
export function jailCommand(plan: JailPlan, command: JailedCommand): { file: string; args: string[] } {
  const { network } = command;
  const filter = socketFilter();
  // `isolationReasons` says so before anything gets here.
  if (!filter) throw new Error(`no filter of sockets for ${process.arch}`);
  const relay = network ? [realpathSync(process.execPath), RELAY, JSON.stringify(network.forwards), network.sockets] : ['', '', '', ''];
  const entries = plan.entries.flatMap((entry) => {
    switch (entry.kind) {
      case 'link':
        return [entry.kind, entry.target, entry.dst];
      case 'ro':
      case 'rw':
        return [entry.kind, entry.src, entry.dst ?? entry.src];
      case 'copy':
        return [entry.kind, entry.src, entry.dst];
      case 'dev':
        return [entry.kind, entry.src, entry.src];
      case 'tmp':
        return [entry.kind, entry.mode ?? '1777', entry.dst];
      default:
        return [entry.kind, '', entry.dst];
    }
  });
  const links = plan.links.flatMap((link) => [link.at, link.under, link.target]);
  const checks = plan.checks.flatMap((check) => [check.kind, check.path, check.kind === 'only' ? check.names.join('/') : '']);
  return {
    file: UNSHARE,
    args: [
      ...['--user', '--map-root-user', '--mount', '--pid', '--ipc', ...(command.offline || network ? ['--net'] : []), '--fork', '--kill-child', '--', ...filter, '/bin/sh', '-c', BUILD, JAIL_MARK],
      ...[String(command.ids.uid), String(command.ids.gid), command.cwd, plan.root, VERIFY, ...relay],
      ...[String(plan.entries.length), ...entries, String(plan.links.length), ...links, String(plan.checks.length), ...checks],
      ...[command.detached ? '1' : '0', command.path, command.bin, ...command.args],
    ],
  };
}
