import { shell, type DownloadItem, type Session } from 'electron'
import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { Download, DownloadAction } from '../shared/api'
import { readJson, Saver } from './jsonFile'

const KEEP = 200

/**
 * Downloads: the ones running (with their Electron items) and the finished
 * ones from before, kept in a JSON file for the downloads panel.
 */
export class Downloads {
  private list: Download[] = []
  private readonly items = new Map<number, DownloadItem>()
  private nextId = 1
  private readonly saver: Saver
  private notifyTimer: NodeJS.Timeout | null = null

  constructor(
    file: string,
    private readonly session: () => Session,
    /** Where to save, or null to ask. */
    private readonly saveDir: () => string | null,
    private readonly onChange: (list: Download[], started: boolean) => void
  ) {
    const data = readJson(file) as { list?: unknown } | null
    if (Array.isArray(data?.list)) {
      // Downloads cut off by quitting cannot go on.
      this.list = data.list.filter(isDownload).map((d) => (d.state === 'progressing' || d.state === 'paused' ? { ...d, state: 'interrupted' } : d))
    }
    this.nextId = this.list.reduce((max, d) => Math.max(max, d.id), 0) + 1
    this.saver = new Saver(file, () => ({ list: this.list.slice(0, KEEP) }))
  }

  /** Called from the session's will-download. */
  track(item: DownloadItem): void {
    const dir = this.saveDir()
    if (dir) item.setSavePath(freePath(dir, item.getFilename()))
    const d: Download = {
      id: this.nextId++,
      url: item.getURL(),
      filename: item.getFilename(),
      path: item.getSavePath(),
      state: 'progressing',
      received: 0,
      total: item.getTotalBytes(),
      started: Date.now()
    }
    this.list.unshift(d)
    this.items.set(d.id, item)
    const sync = (): void => {
      d.path = item.getSavePath() || d.path
      if (d.path) d.filename = basename(d.path)
      d.received = item.getReceivedBytes()
      d.total = item.getTotalBytes()
    }
    item.on('updated', (_e, state) => {
      sync()
      d.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing'
      this.changed(false)
    })
    item.once('done', (_e, state) => {
      sync()
      d.state = state
      this.items.delete(d.id)
      // Cancelled in the save dialog: nothing to keep.
      if (state === 'cancelled' && !d.path) this.list = this.list.filter((x) => x !== d)
      this.changed(false, true)
    })
    this.changed(true, true)
  }

  all(): Download[] {
    return this.list
  }

  act(id: number, action: DownloadAction): void {
    const d = this.list.find((x) => x.id === id)
    if (!d) return
    const item = this.items.get(id)
    switch (action) {
      case 'pause':
        item?.pause()
        break
      case 'resume':
        if (item?.canResume()) item.resume()
        break
      case 'cancel':
        item?.cancel()
        break
      case 'open':
        if (d.state === 'completed' && existsSync(d.path)) void shell.openPath(d.path)
        break
      case 'show':
        if (d.path && existsSync(d.path)) shell.showItemInFolder(d.path)
        else if (d.path) void shell.openPath(join(d.path, '..'))
        break
      case 'retry':
        this.list = this.list.filter((x) => x !== d)
        this.session().downloadURL(d.url)
        break
      case 'remove':
        if (item) item.cancel()
        this.list = this.list.filter((x) => x !== d)
        this.changed(false, true)
        return
    }
    this.changed(false)
  }

  /** Forgets finished downloads (the files stay). */
  clear(): void {
    this.list = this.list.filter((d) => this.items.has(d.id))
    this.changed(false, true)
  }

  flush(): Promise<void> {
    return this.saver.flush()
  }

  /** Writes now (on quit). */
  flushSync(): void {
    this.saver.flushSync()
  }

  /** Progress arrives many times a second: the window hears it at most every 250 ms. */
  private changed(started: boolean, now = false): void {
    this.saver.schedule()
    if (started || now) {
      if (this.notifyTimer) clearTimeout(this.notifyTimer)
      this.notifyTimer = null
      this.onChange(this.list, started)
      return
    }
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = null
      this.onChange(this.list, false)
    }, 250)
  }
}

/** A file name in `dir` that is not taken yet: "report.pdf", then "report (1).pdf"… */
export function freePath(dir: string, name: string): string {
  const ext = extname(name)
  const stem = basename(name, ext) || 'download'
  let path = join(dir, name || 'download')
  for (let n = 1; existsSync(path); n++) path = join(dir, `${stem} (${n})${ext}`)
  return path
}

function isDownload(d: unknown): d is Download {
  const x = d as Download
  return !!x && typeof x.id === 'number' && typeof x.url === 'string' && typeof x.filename === 'string' && typeof x.path === 'string' && typeof x.state === 'string'
}
