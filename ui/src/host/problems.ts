import { call } from './bridge'

/** Problems of the interface go to a file on this computer (Settings › About); never anywhere else. */
export function reportProblems(): void {
  let left = 10
  const report = (what: unknown): void => {
    if (left-- > 0) void call('app.crashed', (what instanceof Error ? (what.stack ?? what.message) : String(what)).slice(0, 4000)).catch(() => undefined)
  }
  addEventListener('error', (e) => report(e.error ?? e.message))
  addEventListener('unhandledrejection', (e) => report(e.reason))
}
