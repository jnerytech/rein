// Writes what the team does into `<run>/hub/status.json`, for `rein team status --json` and `rein mcp` (ADR 0020, section 3):
// the figures only the hub computes, so that nothing else opens a transcript. The fields are picked one by one. The account,
// the session names and errors stay out.

import type { EngineInterface } from 'claude-code'

import { HUB_STATUS_VERSION, parseHubStatus, RUN_NAME, type HubStatus } from '../shared/hub-status.js'
import type { HubSnapshot } from '../types'

/** What of a snapshot goes to the file. */
export function statusOf(s: HubSnapshot): HubStatus | undefined {
  // Read back as its readers read it, so the file holds nothing they would leave out.
  return parseHubStatus({
    version: HUB_STATUS_VERSION,
    run: s.run,
    at: s.at,
    sessions: s.rows.map(row => ({
      name: row.name,
      // The hub draws a session that waits for a person as `unknown`; the file says that it waits, so its time is shown.
      state: row.state === 'unknown' && row.rawStatus === 'waiting' ? 'waiting' : row.state,
      stateSince: row.stateSince,
      model: row.model,
      chosenModel: row.otherModel?.chosen,
      byHand: row.otherModel?.byHand,
      effort: row.effort,
      branch: row.branch,
      contextTokens: row.contextTokens,
      contextLimit: row.contextLimit,
      costUsd: row.costUsd,
      costUnknown: row.costUnknown,
      hasUnknownPrice: row.hasUnknownPrice,
    })),
  })
}

/**
 * Writes the file whole, by a temporary name of this session's and a rename, so that no reader finds half of it. A member can
 * put a link where the folder or the temporary file would be: neither is written through.
 */
export async function writeStatus($: EngineInterface, stateDir: string, s: HubSnapshot, sessionId: string): Promise<void> {
  if (!RUN_NAME.test(s.run)) return
  const status = statusOf(s)
  if (!status) return
  const dir = `${stateDir}/${s.run}/hub`
  const folder = await $.fs.stat(dir).catch(() => undefined)
  if (folder?.isLink) throw new Error('the hub folder of the run is a link')
  const temporary = `${dir}/status.${sessionId.replaceAll(/[^A-Za-z0-9-]/g, '')}.tmp`
  // Left by a write that failed. Removing takes a link away, not what it leads to.
  await $.fs.remove(temporary).catch(() => {})
  // `ifVersion: 0`: only a file that is not there, and never through a link.
  const written = await $.fs.write(temporary, `${JSON.stringify(status)}\n`, { ifVersion: 0 })
  if (!written.isSet) throw new Error('the status file of the run is being written by another')
  await $.fs.rename(temporary, `${dir}/status.json`)
}
