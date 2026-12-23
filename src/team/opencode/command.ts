/** `rein opencode ...`: what a person does for the opencode members of the project they are in (ADR 0021, section 6). */
import { UsageError } from '../../args.js';
import { loginOpencode, type LoginOptions } from './login.js';

export const OPENCODE_USAGE = 'Usage: rein opencode login <provider>';

export async function runOpencode(
  argv: readonly string[],
  lang: string | undefined,
  here: Pick<LoginOptions, 'cwd' | 'env' | 'terminal'>,
  login: (options: LoginOptions) => Promise<void> = loginOpencode,
): Promise<void> {
  const [command, provider, ...more] = argv;
  if (command !== 'login' || provider === undefined || more.length > 0) throw new UsageError(OPENCODE_USAGE);
  await login({ ...here, provider, lang });
}
