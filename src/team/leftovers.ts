/**
 * Ends what members on another program left running (ADR 0021, section 1). One path for `rein team stop`, `remove` and
 * the brake of the quota (ADR 0013): a server whose supervisor is gone, and a supervisor that is stuck, its session
 * gone and its server still running.
 */
import { recordedTexts } from '../menu-language.js';
import { saidIn } from '../say.js';
import { availableHost } from './member-row.js';
import { endLeftover } from './opencode/leftover.js';
import { realPorts, type TeamPorts } from './ports.js';
import type { MemberProgram } from './program.js';
import type { RunMember, TeamRun } from './registry.js';

const LEFTOVER_POLL_MS = 200;
/** The one other program is opencode. */
const opencode: Pick<MemberProgram, 'endLeftover'> = { endLeftover: (run, member, env, options) => endLeftover(run.run, member.name, env, options) };

/**
 * Looks at each of `members`. A server whose keeper still runs is left to it, which ends it with its session: `waitMs`
 * gives it the time after a stop. Where the session is gone, a keeper that holds on is ended with what it keeps.
 */
export async function endLeftoverServers(
  run: TeamRun,
  members: readonly RunMember[],
  ports: TeamPorts = realPorts(),
  { waitMs = 0, program = opencode }: { waitMs?: number; program?: Pick<MemberProgram, 'endLeftover'> } = {},
): Promise<void> {
  for (const member of members.filter((m) => m.program !== undefined)) {
    try {
      // A session that could not be closed, or one under its name that is not rein's, is not gone.
      const gone = (): boolean => availableHost(member, ports)?.probe(member.host.id) === 'absent';
      const look = () => {
        const seen = availableHost(member, ports)?.probe(member.host.id);
        return program.endLeftover(run, member, ports.env, { closed: seen === 'absent', open: seen === 'running' });
      };
      const started = ports.now().getTime();
      let left = await look();
      // A look itself may wait for the keeper: its time counts too, or a stuck one would be waited for again and again.
      for (let slept = 0; left.running && Math.max(slept, ports.now().getTime() - started) < waitMs; slept += LEFTOVER_POLL_MS) {
        ports.sleep(LEFTOVER_POLL_MS);
        left = await look();
      }
      if (left.kept && (!left.running || waitMs > 0 || gone())) ports.out.warn(`rein: ${member.name}: ${left.kept}`);
    } catch (err) {
      // A stop and a removal must work.
      const texts = recordedTexts(run.options);
      ports.out.warn(`rein: ${texts.removeMember.notLookedFor(member.name, saidIn(err, texts))}`);
    }
  }
}
