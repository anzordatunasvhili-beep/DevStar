import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Reads a JSON file at start; null when it is missing or broken. */
export function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Saves data to a JSON file a little after it changes, so a burst of changes
 * is one write. Every write goes to a temporary file that then replaces the
 * real one, so a write cut short (the app quitting, a crash) never leaves an
 * empty or half-written file behind.
 */
export class Saver {
  private timer: NodeJS.Timeout | null = null
  private dirty = false
  /** A delayed write is under way (its data may not be on disk yet). */
  private writing = false

  constructor(
    private readonly file: string,
    private readonly data: () => unknown,
    private readonly delay = 1000
  ) {}

  schedule(): void {
    this.dirty = true
    if (!this.timer) this.timer = setTimeout(() => void this.flush().catch(() => undefined), this.delay)
  }

  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.dirty = false
    // Its own temporary name: a write on quit may run while this one is still going.
    const tmp = `${this.file}.saving`
    this.writing = true
    try {
      await mkdir(dirname(this.file), { recursive: true })
      await writeFile(tmp, JSON.stringify(this.data()), 'utf8')
      await rename(tmp, this.file)
    } finally {
      this.writing = false
    }
  }

  /** Writes now, before returning: for quitting, when there is no time to wait. Only if something changed or a write is still going. */
  flushSync(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.dirty && !this.writing) return
    this.dirty = false
    const tmp = `${this.file}.tmp`
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(tmp, JSON.stringify(this.data()), 'utf8')
    renameSync(tmp, this.file)
  }
}
