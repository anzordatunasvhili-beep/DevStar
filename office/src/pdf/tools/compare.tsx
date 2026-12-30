import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../shared/Icon'
import { Busy, Button, Segmented } from '../../shared/ui'
import { PageCanvas } from '../PageCanvas'
import { pdfjs, PageFrame, rgbOf, savePdf } from '../engine'
import { libDoc, outName } from '../ops'
import type { InFile, ToolDef, WorkspaceProps } from '../types'

/* Two versions of a PDF side by side: words taken out in red, words put in in green, or the
   pages laid over each other. */

interface Word {
  t: string
  page: number
  x: number
  y: number
  w: number
  h: number
}

async function wordsOf(doc: PDFDocumentProxy, progress: (n: number) => void): Promise<Word[]> {
  const lib = await pdfjs()
  const out: Word[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    progress(n / doc.numPages)
    const page = await doc.getPage(n)
    const vp = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      const m = lib.Util.transform(vp.transform, item.transform) as number[]
      const size = Math.hypot(m[2], m[3])
      const len = item.str.length
      const re = /\S+/g
      let match: RegExpExecArray | null
      while ((match = re.exec(item.str))) {
        const s = match.index
        const e = s + match[0].length
        out.push({ t: match[0], page: n, x: m[4] + (item.width * s) / len, y: m[5] - size * 0.85, w: (item.width * (e - s)) / len, h: size * 1.1 })
      }
    }
  }
  return out
}

/** Myers' difference of two word lists: which of A were taken out and which of B put in. Null when they differ too much. */
function diff(a: string[], b: string[], maxD = 3000): { removed: Set<number>; added: Set<number> } | null {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const A = a.slice(start, endA)
  const B = b.slice(start, endB)
  const N = A.length
  const M = B.length
  const removed = new Set<number>()
  const added = new Set<number>()
  if (!N && !M) return { removed, added }
  const max = Math.min(N + M, maxD)
  const off = max + 1
  let v = new Int32Array(2 * max + 3)
  const trace: Int32Array<ArrayBuffer>[] = []
  let found = -1
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1
      let y = x - k
      while (x < N && y < M && A[x] === B[y]) {
        x++
        y++
      }
      v[off + k] = x
      if (x >= N && y >= M) {
        found = d
        break
      }
    }
    if (found >= 0) break
  }
  if (found < 0) return null
  trace.push(v.slice())
  // Back from the end: each step is one word taken out or put in.
  let x = N
  let y = M
  for (let d = found; d > 0; d--) {
    v = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? k + 1 : k - 1
    const prevX = v[off + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      x--
      y--
    }
    if (x === prevX) added.add(start + prevY)
    else removed.add(start + prevX)
    x = prevX
    y = prevY
  }
  return { removed, added }
}

interface Change {
  id: number
  pageA?: number
  pageB?: number
  removed: string
  added: string
}

function CompareWorkspace({ files, addFiles, back, done }: WorkspaceProps): React.JSX.Element {
  const [swap, setSwap] = useState(false)
  const [mode, setMode] = useState<'text' | 'overlay'>('text')
  const [words, setWords] = useState<{ a: Word[]; b: Word[] } | null>(null)
  const [progress, setProgress] = useState(0)
  const [scale, setScale] = useState(0.8)
  const rows = useRef<HTMLDivElement>(null)
  const [A, B] = swap ? [files[1], files[0]] : [files[0], files[1]]

  useEffect(() => {
    if (!A?.doc || !B?.doc) return
    let live = true
    setWords(null)
    void (async () => {
      const a = await wordsOf(A.doc!, (p) => live && setProgress(p / 2))
      const b = await wordsOf(B.doc!, (p) => live && setProgress(0.5 + p / 2))
      if (live) setWords({ a, b })
    })()
    return () => {
      live = false
    }
  }, [A, B])

  const result = useMemo(() => (words ? diff(words.a.map((w) => w.t), words.b.map((w) => w.t)) : null), [words])

  const changes = useMemo(() => {
    if (!words || !result) return []
    const list: Change[] = []
    // Walk both lists together, gathering runs of changes.
    let i = 0
    let j = 0
    let id = 0
    while (i < words.a.length || j < words.b.length) {
      if (!result.removed.has(i) && !result.added.has(j)) {
        i++
        j++
        continue
      }
      const ch: Change = { id: id++, removed: '', added: '' }
      while (i < words.a.length && result.removed.has(i)) {
        ch.pageA ??= words.a[i].page
        ch.removed += `${words.a[i].t} `
        i++
      }
      while (j < words.b.length && result.added.has(j)) {
        ch.pageB ??= words.b[j].page
        ch.added += `${words.b[j].t} `
        j++
      }
      ch.pageA ??= words.a[Math.min(i, words.a.length - 1)]?.page
      ch.pageB ??= words.b[Math.min(j, words.b.length - 1)]?.page
      list.push(ch)
    }
    return list
  }, [words, result])

  if (files.length < 2)
    return (
      <div className="tool-pick">
        <div className="tool-pick-inner">
          <Icon name="compare" size={48} className="muted" />
          <h1>Add the second PDF</h1>
          <p className="muted">Compare needs two versions: {files[0]?.name} and another. Drop it here or choose it.</p>
          <Button kind="primary" icon="add" onClick={() => void addFiles()}>
            Choose the other PDF
          </Button>
          <Button kind="ghost" onClick={back}>
            Start again
          </Button>
        </div>
      </div>
    )

  const pagesMax = Math.max(A.pages ?? 0, B.pages ?? 0)
  const marks = (list: Word[] | undefined, set: Set<number> | undefined, page: number): Word[] => (list && set ? list.filter((w, i) => w.page === page && set.has(i)) : [])

  const saveMarked = async (): Promise<void> => {
    if (!words || !result) return
    const mark = async (f: InFile, list: Word[], set: Set<number>, hex: string): Promise<Uint8Array> => {
      const doc = await libDoc(f)
      const color = await rgbOf(hex)
      for (const [i, w] of list.entries()) {
        if (!set.has(i)) continue
        const page = doc.getPage(w.page - 1)
        const r = new PageFrame(page).rect(w.x, w.y, w.w, w.h)
        page.drawRectangle({ ...r, color, opacity: 0.35 })
      }
      return savePdf(doc)
    }
    done([
      { name: outName(A.name, 'removed-marked'), data: await mark(A, words.a, result.removed, '#ff4d4f'), note: 'Words taken out, in red' },
      { name: outName(B.name, 'added-marked'), data: await mark(B, words.b, result.added, '#22c55e'), note: 'Words put in, in green' }
    ])
  }

  return (
    <div className="compare">
      <div className="compare-bar">
        <span className="compare-file a ellipsis" title={A.name}>
          <span className="dot" /> {A.name}
        </span>
        <Button small kind="ghost" icon="swap_horiz" onClick={() => setSwap(!swap)} aria-label="Swap the files" />
        <span className="compare-file b ellipsis" title={B.name}>
          <span className="dot" /> {B.name}
        </span>
        <span className="spacer" />
        <Segmented value={mode} onChange={(v) => setMode(v as typeof mode)} options={[{ value: 'text', label: 'Text changes', icon: 'difference' }, { value: 'overlay', label: 'Laid over', icon: 'layers' }]} />
        <Button small kind="ghost" icon="zoom_out" aria-label="Smaller" onClick={() => setScale(Math.max(0.3, scale - 0.15))} />
        <Button small kind="ghost" icon="zoom_in" aria-label="Larger" onClick={() => setScale(Math.min(2, scale + 0.15))} />
        <Button small icon="download" disabled={!result} onClick={() => void saveMarked()}>
          Save marked copies
        </Button>
      </div>
      <div className="compare-body">
        <div className="compare-rows scroll" ref={rows}>
          {Array.from({ length: pagesMax }, (_, i) => i + 1).map((n) => (
            <div key={n} className="compare-row" data-page={n}>
              {mode === 'text' ? (
                <>
                  <ComparePage file={A} n={n} scale={scale} words={marks(words?.a, result?.removed, n)} color="removed" />
                  <ComparePage file={B} n={n} scale={scale} words={marks(words?.b, result?.added, n)} color="added" />
                </>
              ) : (
                <Overlay a={A} b={B} n={n} scale={scale} />
              )}
            </div>
          ))}
        </div>
        <aside className="compare-list scroll">
          <h3 className="section-title">{!words ? 'Reading…' : !result ? 'Too different' : changes.length ? `${changes.length} change${changes.length === 1 ? '' : 's'}` : 'No differences'}</h3>
          {words && !result && <p className="muted small">The two PDFs have too little in common to compare word by word. “Laid over” still shows the differences.</p>}
          {words && result && !changes.length && <p className="muted small">The text of the two PDFs is the same. “Laid over” shows changes in pictures and layout.</p>}
          {changes.slice(0, 500).map((c) => (
            <button key={c.id} className="change" onClick={() => rows.current?.querySelector(`[data-page="${c.pageB ?? c.pageA}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              <span className="muted small">Page {c.pageB ?? c.pageA}</span>
              {c.removed && <span className="change-removed">{c.removed.trim().slice(0, 160)}</span>}
              {c.added && <span className="change-added">{c.added.trim().slice(0, 160)}</span>}
            </button>
          ))}
        </aside>
      </div>
      {!words && <Busy text="Reading both PDFs…" progress={progress} />}
    </div>
  )
}

function ComparePage({ file, n, scale, words, color }: { file: InFile; n: number; scale: number; words: Word[]; color: 'removed' | 'added' }): React.JSX.Element {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    if (!file.doc || n > (file.pages ?? 0)) return
    void file.doc.getPage(n).then((p) => {
      const v = p.getViewport({ scale: 1 })
      setSize({ w: v.width, h: v.height })
    })
  }, [file, n])
  if (n > (file.pages ?? 0)) return <div className="compare-missing muted">No page {n}</div>
  if (!size || !file.doc) return <div className="compare-missing" />
  return (
    <PageCanvas doc={file.doc} n={n} scale={scale} width={size.w} height={size.h}>
      {words.map((w, i) => (
        <span key={i} className={`diff-mark ${color}`} style={{ left: w.x * scale, top: w.y * scale, width: w.w * scale, height: w.h * scale }} />
      ))}
    </PageCanvas>
  )
}

function Overlay({ a, b, n, scale }: { a: InFile; b: InFile; n: number; scale: number }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const draw = async (f: InFile): Promise<ImageData | null> => {
        if (!f.doc || n > (f.pages ?? 0)) return null
        const page = await f.doc.getPage(n)
        const vp = page.getViewport({ scale: scale * 1.5 })
        const c = document.createElement('canvas')
        c.width = Math.floor(vp.width)
        c.height = Math.floor(vp.height)
        await page.render({ canvas: c, viewport: vp }).promise
        const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
        c.width = 0
        return data
      }
      const [da, db] = await Promise.all([draw(a), draw(b)])
      const canvas = ref.current
      if (!live || !canvas) return
      const w = Math.max(da?.width ?? 0, db?.width ?? 0)
      const h = Math.max(da?.height ?? 0, db?.height ?? 0)
      canvas.width = w
      canvas.height = h
      canvas.style.width = `${w / 1.5}px`
      const ctx = canvas.getContext('2d')!
      const out = ctx.createImageData(w, h)
      const lum = (d: ImageData | null, x: number, y: number): number => {
        if (!d || x >= d.width || y >= d.height) return 255
        const i = (y * d.width + x) * 4
        return d.data[i] * 0.299 + d.data[i + 1] * 0.587 + d.data[i + 2] * 0.114
      }
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const la = lum(da, x, y)
          const lb = lum(db, x, y)
          const i = (y * w + x) * 4
          // Only in the first: red. Only in the second: green. In both: dark grey.
          out.data[i] = lb
          out.data[i + 1] = la
          out.data[i + 2] = Math.min(la, lb)
          out.data[i + 3] = 255
        }
      ctx.putImageData(out, 0, 0)
    })()
    return () => {
      live = false
    }
  }, [a, b, n, scale])
  return (
    <div className="overlay-page">
      <canvas ref={ref} />
      <div className="overlay-key small">
        <span className="k-removed">only in {a.name}</span>
        <span className="k-added">only in {b.name}</span>
      </div>
    </div>
  )
}

export const compare: ToolDef<Record<string, never>> = {
  id: 'compare',
  name: 'Compare PDF',
  desc: 'See what changed between two versions of a PDF: text side by side, or pages laid over each other.',
  icon: 'difference',
  cat: 'Security',
  action: 'Compare',
  accept: ['.pdf'],
  multiple: true,
  min: 2,
  keywords: 'diff differences changes versions revision',
  defaults: {},
  Workspace: CompareWorkspace
}
