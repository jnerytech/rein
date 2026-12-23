import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeProgram } from '../../fakes/program.js';
import { tmpDir } from '../../fakes/tmp.js';

const SCRIPT = fileURLToPath(new URL('../../fakes/opencode.mjs', import.meta.url));

export interface FakeOpencode {
  bin: string;
  /** An environment whose PATH finds it, with the `FAKE_*` variables of the test. */
  env: NodeJS.ProcessEnv;
  dir: string;
  /** The lines the fake wrote: `start`, `ready`, `screen`, `prompt`. */
  lines(): string[];
}

/** The fake opencode installed in a folder of its own. `exec -a` gives the process the name `opencode`, as the real one has. */
export function fakeOpencode(vars: Record<string, string> = {}): FakeOpencode {
  const dir = tmpDir('rein-opencode-');
  const bin = fakeProgram(join(dir, 'opencode'), `#!/bin/bash\nexec -a "$0" "${process.execPath}" "${SCRIPT}" "$@"\n`);
  const log = join(dir, 'fake.log');
  return {
    bin,
    dir,
    env: { PATH: `${dir}:/usr/bin:/bin`, FAKE_LOG: log, ...vars },
    lines: () => {
      try {
        return readFileSync(log, 'utf8').split('\n').filter(Boolean);
      } catch {
        return [];
      }
    },
  };
}
