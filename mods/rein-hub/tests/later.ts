import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'

type Answer = (...args: unknown[]) => { value: number } | Promise<{ value: number }>

/**
 * The fake clock, and `skip`: time that goes by with no timer run. Advancing the clock runs every tick of the hub on the
 * way, one by one, and minutes of them take seconds of a real clock.
 */
export function clockThatSkips(on: On, now: number) {
  let skipped = 0
  const later = (answer: Answer): Answer => async (...args) => ({ value: (await answer(...args)).value + skipped })
  const register = on as unknown as (event: string, answer: Answer) => unknown
  const onLater = ((event: string, answer: Answer) => register(event, event === 'clock.now' ? later(answer) : answer)) as unknown as On
  const clock = mock.clock(onLater, { now })
  const skip = (ms: number): void => {
    skipped += ms
  }
  return { clock, skip }
}
