import { call } from './bridge'

/* The browser's data files. They are read once, before anything else starts. */

const loaded = new Map<string, unknown>()
const savers = new Set<Saver>()

export async function loadFiles(names: string[]): Promise<void> {
  await Promise.all(
    names.map(async (name) => {
      const text = await call<string | null>('file.read', name)
      try {
        loaded.set(name, JSON.parse(text ?? 'null'))
      } catch {
        loaded.set(name, null)
      }
    })
  )
}

/** A data file as it was at start; null when it is missing or broken. */
export const readJson = (name: string): unknown => loaded.get(name) ?? null

/** Saves data a little after it changes, so a burst of changes is one write. */
export class Saver {
  private timer = 0

  constructor(
    private readonly name: string,
    private readonly data: () => unknown,
    private readonly delay = 1000
  ) {
    savers.add(this)
  }

  schedule(): void {
    if (!this.timer) this.timer = window.setTimeout(() => void this.flush().catch((e: Error) => console.error(`Could not save ${this.name}: ${e.message}`)), this.delay)
  }

  async flush(): Promise<void> {
    window.clearTimeout(this.timer)
    this.timer = 0
    await call('file.write', this.name, JSON.stringify(this.data()))
  }

  async flushIfWaiting(): Promise<void> {
    if (this.timer) await this.flush()
  }
}

/** Writes everything that still waits, for closing the window. */
export async function flushAll(): Promise<void> {
  await Promise.allSettled([...savers].map((s) => s.flushIfWaiting()))
}
