Your id is a fingerprint of your diff, plus the files you changed or deleted (paths from the repository root; new files listed apart). This gives the same result from any folder:

```sh
( cd "$(git rev-parse --show-toplevel)" &&
  { git diff-index -p HEAD -- '<changed file>' …
    for f in '<new file>' …; do printf '%s\n' "$f"; git hash-object -- "$f"; done; } ) |
  git hash-object --stdin
```

`e69de29bb2d1d6434b8b29ae775ad8c2e48c5391` is the hash of empty input: the diff came out empty, so that id is wrong. Each verifier recomputes the id before verifying and repeats it in its verdict; devops recomputes it before committing. A different id means the files changed after the handoff: back to "ready".
