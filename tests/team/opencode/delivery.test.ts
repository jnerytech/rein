import { describe, expect, it, vi } from 'vitest';
import { startDelivery } from '../../../src/team/opencode/delivery.js';
import { newMailId, writeMail } from '../../../src/team/mail.js';
import { tmpDir } from '../../fakes/tmp.js';

describe('the messages of a member on opencode, while the guards hold them', () => {
  it('say once why they are held, and once why the lead could not be told', async () => {
    const env = { XDG_STATE_HOME: tmpDir('rein-state-') };
    writeMail('shop-01', 'reviewer-01', { id: newMailId(Date.now()), at: Date.now(), from: { member: 'lead' }, text: 'hi' }, env);
    const said: string[] = [];
    let looked = 0;
    const delivery = startDelivery({
      api: { call: async () => undefined } as never,
      session: 'ses_1',
      run: 'shop-01',
      member: 'reviewer-01',
      env,
      watch: { takesMessages: () => true } as never,
      guards: { check: () => (looked++, 'a push is open') },
      notify: () => {
        throw new Error('the disk is full');
      },
      say: (line) => said.push(line),
      everyMs: 5,
      holds: () => false,
    });
    await vi.waitFor(() => expect(looked).toBeGreaterThan(3));
    await delivery.stop();
    expect(said).toEqual(['rein: messages for reviewer-01 are held: a push is open', 'rein: the lead could not be told: the disk is full']);
  });
});
