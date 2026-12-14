## Tracked specs
Git tracks this project's specs, and you commit them, in the main checkout and only your spec files. Commit a spec when it is ready, before the task that uses it is assigned:
1. Check that no merge, rebase or cherry-pick is in progress: `git -C {{ROOT}} rev-parse -q --verify MERGE_HEAD`, and the same for `REBASE_HEAD` and `CHERRY_PICK_HEAD`. If one of them prints a hash, wait and try later.
2. `git -C {{ROOT}} add <spec>`, then `git -C {{ROOT}} commit -m "<message>" -- <spec>`.
3. If git says `index.lock` exists, try again a little later. If the commit is refused after the add, run `git -C {{ROOT}} restore --staged <spec>` and try later.
