import type { Download, DownloadAction } from '../shared/api'
import { call, on } from './bridge'
import { readJson, Saver } from './files'
import { onShared, share } from './share'

const KEEP = 200

/** What the app tells of a download: while it runs, and once when it is over. */
interface Progress {
  /** Its name in the app, for this run of it only. */
  id: string
  /** It began in this window. */
  here: boolean
  url: string
  path: string
  state: Download['state']
  received: number
  total: number
}

type Entry = Download & { app?: string }

const nameOf = (path: string, url: string): string => path.split('\\').pop() || decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') || url

/** The downloads list: the ones running in the app, and the finished ones from before. */
export class Downloads {
  private list: Entry[] = []
  /** The app's names of those heard of, also when they are off the list. */
  private readonly known = new Set<string>()
  private nextId = 1
  private readonly saver: Saver

  constructor(
    run: string,
    private readonly onChange: (list: Download[], started: boolean) => void
  ) {
    const data = readJson('downloads.json') as { list?: unknown } | null
    if (Array.isArray(data?.list)) {
      // Downloads cut off by closing cannot go on; those of another window do.
      this.list = data.list.filter(isDownload).map((d: Entry) => ((d.state === 'progressing' || d.state === 'paused') && !d.app?.startsWith(`${run}-`) ? { ...d, state: 'interrupted' } : d))
    }
    this.nextId = this.list.reduce((max, d) => Math.max(max, d.id), 0) + 1
    this.saver = new Saver('downloads.json', () => ({ list: this.list.slice(0, KEEP) }))
    for (const d of this.list) if (d.app) this.known.add(d.app)
    on('download', (p: Progress) => this.progress(p))
    onShared('downloads', (list: Entry[]) => {
      this.list = list
      this.nextId = list.reduce((max, d) => Math.max(max, d.id), this.nextId - 1) + 1
      this.onChange(this.list, false)
    })
  }

  private progress(p: Progress): void {
    const old = this.list.find((d) => d.app === p.id)
    const now: Entry = { id: old?.id ?? this.nextId++, app: p.id, url: p.url, filename: nameOf(p.path, p.url), path: p.path, state: p.state, received: p.received, total: p.total, started: old?.started ?? Date.now() }
    const started = !this.known.has(p.id)
    // Taken off the list while it ran: its last word changes nothing.
    if (!old && !started) return
    this.known.add(p.id)
    this.list = old ? this.list.map((d) => (d === old ? now : d)) : [now, ...this.list]
    this.changed(started && p.here)
  }

  all(): Download[] {
    return this.list
  }

  async act(id: number, action: DownloadAction): Promise<void> {
    const d = this.list.find((x) => x.id === id)
    if (!d) return
    const tell = async (what: string): Promise<void> => void (d.app && (await call('download.do', d.app, what)))
    if (action === 'pause' || action === 'resume' || action === 'cancel') return tell(action)
    if (action === 'open') return void (d.state === 'completed' && (await call('download.open', d.path, false)))
    if (action === 'show') return void (d.path && (await call('download.open', d.path, true)))
    this.list = this.list.filter((x) => x !== d)
    share('downloads', this.list)
    this.changed(false)
    if (action === 'retry') await call('download.start', d.url, '')
    else await tell('cancel')
  }

  /** Forgets finished downloads (the files stay). */
  clear(): void {
    this.list = this.list.filter((d) => d.state === 'progressing' || d.state === 'paused')
    share('downloads', this.list)
    this.changed(false)
  }

  private changed(started: boolean): void {
    this.saver.schedule()
    this.onChange(this.list, started)
  }
}

function isDownload(d: unknown): d is Download {
  const x = d as Download
  return !!x && typeof x.id === 'number' && typeof x.url === 'string' && typeof x.filename === 'string' && typeof x.path === 'string' && typeof x.state === 'string'
}
