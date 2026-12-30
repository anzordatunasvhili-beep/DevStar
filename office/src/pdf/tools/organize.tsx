import type { PDFDocument, PDFEmbeddedPage, PDFPage } from '@cantoo/pdf-lib'
import { useEffect, useMemo, useState } from 'react'
import { baseName } from '../../shared/files'
import { Button, Field, NumberInput, Segmented, Select, TextInput, Toggle } from '../../shared/ui'
import { FILE_TINTS, FileGrid, PageGrid, picksOf } from '../common'
import { newPdf, PAPER, parseRangeGroups, parseRanges, pdflib, savePdf } from '../engine'
import { each, embedPicture, libDoc, outName, prune, setOutline, type OutlineItem } from '../ops'
import type { InFile, Output, PagePick, Progress, ToolContext, ToolDef } from '../types'

/* Merge, split, take pages out, put them in order, turn them, several on a sheet, page sizes. */

const PDF_ONLY = ['.pdf']
const pageCount = (files: InFile[]): number => files.reduce((n, f) => n + (f.pages ?? (f.kind === 'image' ? 1 : 0)), 0)

/** One file's pages, with keys that stay the same. */
const pagesOf = (f: InFile | undefined): PagePick[] => (f ? Array.from({ length: f.pages ?? 0 }, (_, i) => ({ key: `p${i + 1}`, file: f.id, page: i + 1, rotation: 0 })) : [])

/** Copies pages from documents into `out` in the order given; one copy per source keeps shared fonts shared. */
export async function assemble(out: PDFDocument, picks: PagePick[], sources: Record<string, PDFDocument>, progress?: Progress): Promise<PDFPage[]> {
  const lib = await pdflib()
  const queues = new Map<string, PDFPage[]>()
  const ids = [...new Set(picks.filter((p) => p.page > 0).map((p) => p.file))]
  for (const [k, id] of ids.entries()) {
    progress?.((k / Math.max(1, ids.length)) * 0.8, 'Copying pages')
    const indices = picks.filter((p) => p.file === id && p.page > 0).map((p) => p.page - 1)
    queues.set(id, await out.copyPages(sources[id], indices))
  }
  const added: PDFPage[] = []
  let last: [number, number] = PAPER.A4
  for (const p of picks) {
    if (p.page === 0) {
      added.push(out.addPage(last))
      continue
    }
    const page = queues.get(p.file)!.shift()!
    if (p.rotation) page.setRotation(lib.degrees((((page.getRotation().angle + p.rotation) % 360) + 360) % 360))
    out.addPage(page)
    last = [page.getWidth(), page.getHeight()]
    added.push(page)
  }
  return added
}

async function sourcesOf(files: InFile[]): Promise<Record<string, PDFDocument>> {
  const out: Record<string, PDFDocument> = {}
  for (const f of files) if (f.kind === 'pdf') out[f.id] = await libDoc(f)
  return out
}

const docsOf = (files: InFile[]): Record<string, InFile['doc']> => Object.fromEntries(files.map((f) => [f.id, f.doc]))

/** A picture as a page: as large as A4 on its long side. */
async function picturePage(out: PDFDocument, f: InFile): Promise<PDFPage> {
  const { image, width, height } = await embedPicture(out, f.bytes, f.name)
  const s = 842 / Math.max(width, height)
  const page = out.addPage([width * s, height * s])
  page.drawImage(image, { x: 0, y: 0, width: width * s, height: height * s })
  return page
}

/* ---------------- Merge ---------------- */

export const merge: ToolDef<{ bookmarks: boolean; blankOdd: boolean }> = {
  id: 'merge',
  name: 'Merge PDF',
  desc: 'Join PDFs and pictures into one PDF, in the order you choose.',
  icon: 'call_merge',
  cat: 'Organize',
  action: 'Merge',
  accept: ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'],
  multiple: true,
  min: 2,
  keywords: 'combine join append',
  defaults: { bookmarks: false, blankOdd: false },
  Options: ({ options, set, files, setFiles }) => (
    <>
      <p className="muted">
        Drag the files into order. {files.length} files, {pageCount(files)} pages in all.
      </p>
      <div className="row-gap">
        <Button small icon="sort_by_alpha" onClick={() => setFiles([...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })))}>
          Sort by name
        </Button>
        <Button small icon="swap_vert" onClick={() => setFiles([...files].reverse())}>
          Reverse
        </Button>
      </div>
      <Toggle label="A bookmark for each file" hint="The merged PDF gets a table of contents with the file names." value={options.bookmarks} onChange={(v) => set({ bookmarks: v })} />
      <Toggle label="Even pages per file" hint="A blank page after files with an odd number of pages, so each starts on a front side when printed on both sides." value={options.blankOdd} onChange={(v) => set({ blankOdd: v })} />
    </>
  ),
  async run({ files, options }, progress) {
    const out = await newPdf()
    const marks: OutlineItem[] = []
    await each(
      files,
      progress,
      async (f) => {
        let first: PDFPage | undefined
        let count = 1
        if (f.kind === 'pdf') {
          const src = await libDoc(f)
          const pages = await out.copyPages(src, src.getPageIndices())
          pages.forEach((p) => out.addPage(p))
          first = pages[0]
          count = pages.length
        } else first = await picturePage(out, f)
        if (options.blankOdd && count % 2 === 1) {
          const lastPage = out.getPage(out.getPageCount() - 1)
          out.addPage([lastPage.getWidth(), lastPage.getHeight()])
        }
        if (first && options.bookmarks) marks.push({ title: baseName(f.name), page: first })
      },
      (f) => `Adding ${f.name}`
    )
    if (marks.length) await setOutline(out, marks)
    return [{ name: 'merged.pdf', data: await savePdf(out), note: `${out.getPageCount()} pages` }]
  }
}

/* ---------------- Split ---------------- */

type SplitMode = 'ranges' | 'every' | 'all' | 'chapters'
interface SplitOptions {
  mode: SplitMode
  ranges: string
  every: number
  together: boolean
  chapters: { title: string; page: number }[] | null
}

function splitGroups(o: SplitOptions, count: number): { pages: number[]; label: string }[] {
  if (o.mode === 'all') return Array.from({ length: count }, (_, i) => ({ pages: [i + 1], label: `page-${i + 1}` }))
  if (o.mode === 'every') {
    const n = Math.max(1, o.every)
    const out: { pages: number[]; label: string }[] = []
    for (let a = 1; a <= count; a += n) {
      const pages = Array.from({ length: Math.min(n, count - a + 1) }, (_, i) => a + i)
      out.push({ pages, label: pages.length === 1 ? `page-${a}` : `${a}-${pages[pages.length - 1]}` })
    }
    return out
  }
  if (o.mode === 'chapters') {
    const starts = (o.chapters ?? []).filter((c) => c.page >= 1 && c.page <= count).sort((a, b) => a.page - b.page)
    const out: { pages: number[]; label: string }[] = []
    if (starts.length && starts[0].page > 1) out.push({ pages: Array.from({ length: starts[0].page - 1 }, (_, i) => i + 1), label: 'start' })
    starts.forEach((c, i) => {
      const end = i + 1 < starts.length ? starts[i + 1].page - 1 : count
      if (end >= c.page) out.push({ pages: Array.from({ length: end - c.page + 1 }, (_, k) => c.page + k), label: c.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || `part-${i + 1}` })
    })
    return out
  }
  try {
    return parseRangeGroups(o.ranges, count).map((pages) => ({ pages, label: pages.length === 1 ? `page-${pages[0]}` : `${pages[0]}-${pages[pages.length - 1]}` }))
  } catch {
    return []
  }
}

function SplitCenter({ files, options }: ToolContext<SplitOptions>): React.JSX.Element {
  const f = files[0]
  const groups = splitGroups(options, f?.pages ?? 0)
  const partOf = new Map<number, number>()
  groups.forEach((g, i) => g.pages.forEach((p) => !partOf.has(p) && partOf.set(p, i)))
  return (
    <PageGrid
      items={pagesOf(f)}
      docs={docsOf(files)}
      size={130}
      mark={(p) => {
        const part = partOf.get(p.page)
        return part === undefined ? { crossed: true } : { text: options.together ? 'Kept' : `File ${part + 1}`, color: FILE_TINTS[part % FILE_TINTS.length] }
      }}
    />
  )
}

function SplitOptionsPanel({ files, options, set }: ToolContext<SplitOptions>): React.JSX.Element {
  const f = files[0]
  const count = f?.pages ?? 0
  // The document's chapters (its top bookmarks), once.
  useEffect(() => {
    if (!f?.doc || options.chapters) return
    void (async () => {
      const outline = (await f.doc!.getOutline()) ?? []
      const list: { title: string; page: number }[] = []
      for (const item of outline) {
        try {
          const dest = typeof item.dest === 'string' ? await f.doc!.getDestination(item.dest) : item.dest
          if (dest && typeof dest[0] === 'object') list.push({ title: item.title, page: (await f.doc!.getPageIndex(dest[0])) + 1 })
          else if (dest && typeof dest[0] === 'number') list.push({ title: item.title, page: dest[0] + 1 })
        } catch {
          // A bookmark pointing nowhere.
        }
      }
      set({ chapters: list })
    })()
  }, [f, options.chapters, set])
  const groups = splitGroups(options, count)
  return (
    <>
      <Field label="Split">
        <Select
          value={options.mode}
          onChange={(mode) => set({ mode })}
          options={[
            { value: 'ranges', label: 'By page ranges' },
            { value: 'every', label: 'Every few pages' },
            { value: 'all', label: 'Every page into its own PDF' },
            { value: 'chapters', label: `By chapters (bookmarks)${options.chapters ? ` · ${options.chapters.length}` : ''}` }
          ]}
        />
      </Field>
      {options.mode === 'ranges' && (
        <>
          <Field label="Ranges" hint={`One file per range, separated by commas. This PDF has ${count} pages.`}>
            <TextInput value={options.ranges} onChange={(e) => set({ ranges: e.target.value })} placeholder="1-3, 4-8, 9-" />
          </Field>
          <Toggle label="Put all ranges in one PDF" value={options.together} onChange={(v) => set({ together: v })} />
        </>
      )}
      {options.mode === 'every' && (
        <Field label="Pages in each file" row>
          <NumberInput value={options.every} min={1} max={Math.max(1, count)} onChange={(every) => set({ every })} />
        </Field>
      )}
      {options.mode === 'chapters' && options.chapters && !options.chapters.length && <p className="muted small">This PDF has no bookmarks to split by.</p>}
      <p className="muted small">
        {groups.length ? `${options.together && options.mode === 'ranges' ? 1 : groups.length} PDF${groups.length === 1 || (options.together && options.mode === 'ranges') ? '' : 's'} will be made.` : 'Nothing to split yet.'}
      </p>
    </>
  )
}

export const split: ToolDef<SplitOptions> = {
  id: 'split',
  name: 'Split PDF',
  desc: 'Cut a PDF into several: by ranges, every few pages, each page or its chapters.',
  icon: 'call_split',
  cat: 'Organize',
  action: 'Split',
  accept: PDF_ONLY,
  keywords: 'separate divide cut chapters',
  defaults: { mode: 'ranges', ranges: '', every: 1, together: false, chapters: null },
  Center: SplitCenter,
  Options: (p) => {
    const count = p.files[0]?.pages ?? 0
    // A sensible first range: the two halves.
    useEffect(() => {
      if (!p.options.ranges && count) p.set({ ranges: count > 1 ? `1-${Math.ceil(count / 2)}, ${Math.ceil(count / 2) + 1}-${count}` : '1' })
    }, [count, p])
    return <SplitOptionsPanel {...p} />
  },
  ready: ({ files, options }) => (files.length ? (splitGroups(options, files[0].pages ?? 0).length ? null : 'Enter the pages to split.') : 'Add a PDF.'),
  async run({ files, options }, progress) {
    const f = files[0]
    const src = await libDoc(f)
    const groups = splitGroups(options, src.getPageCount())
    if (options.mode === 'ranges' && options.together) {
      const out = await newPdf()
      const pages = await out.copyPages(src, groups.flatMap((g) => g.pages.map((p) => p - 1)))
      pages.forEach((p) => out.addPage(p))
      return [{ name: outName(f.name, 'extract'), data: await savePdf(out) }]
    }
    const outputs: Output[] = []
    await each(groups, progress, async (g) => {
      const out = await newPdf()
      const pages = await out.copyPages(src, g.pages.map((p) => p - 1))
      pages.forEach((p) => out.addPage(p))
      outputs.push({ name: outName(f.name, g.label), data: await savePdf(out), note: `${g.pages.length} page${g.pages.length === 1 ? '' : 's'}` })
    }, (_, i) => `File ${i + 1} of ${groups.length}`)
    return outputs
  }
}

/* ---------------- Remove and extract pages ---------------- */

interface PickOptions {
  picked: number[]
  each: boolean
}

function PickCenter({ files, options, set, cross }: ToolContext<PickOptions> & { cross: boolean }): React.JSX.Element {
  const f = files[0]
  const selected = useMemo(() => new Set(options.picked.map((n) => `p${n}`)), [options.picked])
  return (
    <PageGrid
      items={pagesOf(f)}
      docs={docsOf(files)}
      selected={selected}
      size={140}
      onSelect={(keys) => set({ picked: [...keys].map((k) => Number(k.slice(1))).sort((a, b) => a - b) })}
      mark={cross ? (p) => (selected.has(p.key) ? { crossed: true } : null) : undefined}
    />
  )
}

/** Page numbers as short text: "1-3, 7". */
export function rangesText(pages: number[]): string {
  const parts: string[] = []
  for (let i = 0; i < pages.length; i++) {
    let j = i
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++
    parts.push(j > i ? `${pages[i]}-${pages[j]}` : String(pages[i]))
    i = j
  }
  return parts.join(', ')
}

function PickOptionsPanel({ files, options, set, verb, withEach }: ToolContext<PickOptions> & { verb: string; withEach?: boolean }): React.JSX.Element {
  const count = files[0]?.pages ?? 0
  const [text, setText] = useState(rangesText(options.picked))
  const [bad, setBad] = useState(false)
  useEffect(() => setText(rangesText(options.picked)), [options.picked])
  return (
    <>
      <p className="muted">Click the pages to {verb}, or type them. Shift-click picks a run of pages.</p>
      <Field label={`Pages to ${verb}`} hint={bad ? 'Use page numbers and ranges, like 2, 5-7.' : `${options.picked.length} of ${count} picked.`}>
        <TextInput
          value={text}
          placeholder="e.g. 2, 5-7"
          onChange={(e) => {
            setText(e.target.value)
            try {
              set({ picked: [...new Set(parseRanges(e.target.value, count))].sort((a, b) => a - b) })
              setBad(false)
            } catch {
              setBad(true)
            }
          }}
        />
      </Field>
      <div className="row-gap">
        <Button small onClick={() => set({ picked: Array.from({ length: count }, (_, i) => i + 1) })}>
          All
        </Button>
        <Button small onClick={() => set({ picked: Array.from({ length: count }, (_, i) => i + 1).filter((n) => n % 2 === 1) })}>
          Odd
        </Button>
        <Button small onClick={() => set({ picked: Array.from({ length: count }, (_, i) => i + 1).filter((n) => n % 2 === 0) })}>
          Even
        </Button>
        <Button small onClick={() => set({ picked: [] })}>
          None
        </Button>
      </div>
      {withEach && <Toggle label="A separate PDF for each page" value={options.each} onChange={(v) => set({ each: v })} />}
    </>
  )
}

export const remove: ToolDef<PickOptions> = {
  id: 'remove',
  name: 'Remove pages',
  desc: 'Take pages out of a PDF.',
  icon: 'delete_sweep',
  cat: 'Organize',
  action: 'Remove pages',
  accept: PDF_ONLY,
  keywords: 'delete pages',
  defaults: { picked: [], each: false },
  Center: (p) => <PickCenter {...p} cross />,
  Options: (p) => <PickOptionsPanel {...p} verb="remove" />,
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : !options.picked.length ? 'Pick the pages to remove.' : options.picked.length >= (files[0].pages ?? 0) ? 'At least one page has to stay.' : null),
  async run({ files, options }) {
    const src = await libDoc(files[0])
    for (const n of [...options.picked].sort((a, b) => b - a)) src.removePage(n - 1)
    await prune(src)
    return [{ name: outName(files[0].name, 'removed'), data: await savePdf(src), note: `${src.getPageCount()} pages left` }]
  }
}

export const extract: ToolDef<PickOptions> = {
  id: 'extract',
  name: 'Extract pages',
  desc: 'Make a new PDF from the pages you pick.',
  icon: 'file_export',
  cat: 'Organize',
  action: 'Extract',
  accept: PDF_ONLY,
  keywords: 'select pages copy',
  defaults: { picked: [], each: false },
  Center: (p) => <PickCenter {...p} cross={false} />,
  Options: (p) => <PickOptionsPanel {...p} verb="keep" withEach />,
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : !options.picked.length ? 'Pick the pages to extract.' : null),
  async run({ files, options }, progress) {
    const f = files[0]
    const src = await libDoc(f)
    if (!options.each) {
      const out = await newPdf()
      ;(await out.copyPages(src, options.picked.map((n) => n - 1))).forEach((p) => out.addPage(p))
      return [{ name: outName(f.name, 'extract'), data: await savePdf(out), note: `${options.picked.length} pages` }]
    }
    const outputs: Output[] = []
    await each(options.picked, progress, async (n) => {
      const out = await newPdf()
      out.addPage((await out.copyPages(src, [n - 1]))[0])
      outputs.push({ name: outName(f.name, `page-${n}`), data: await savePdf(out) })
    })
    return outputs
  }
}

/* ---------------- Organize ---------------- */

interface OrganizeOptions {
  order: PagePick[] | null
  selected: string[]
}

function OrganizeCenter({ files, options, set, addFiles }: ToolContext<OrganizeOptions>): React.JSX.Element {
  // New files add their pages at the end.
  useEffect(() => {
    const have = new Set((options.order ?? []).map((p) => p.file))
    const fresh = files.filter((f) => !have.has(f.id))
    if (!options.order || fresh.length) set({ order: [...(options.order ?? []), ...picksOf(options.order ? fresh : files)] })
  }, [files, options.order, set])
  const order = options.order ?? []
  const selected = new Set(options.selected)
  const tints = Object.fromEntries(files.map((f, i) => [f.id, FILE_TINTS[i % FILE_TINTS.length]]))
  const update = (list: PagePick[]): void => set({ order: list })
  const sel = (fn: (p: PagePick) => PagePick | null | PagePick[]): void =>
    update(order.flatMap((p) => (selected.size === 0 || selected.has(p.key) ? fn(p) ?? [] : [p])))
  const turn = (by: number) => (p: PagePick) => ({ ...p, rotation: (p.rotation + by + 360) % 360 })
  const blank = (): PagePick => ({ key: `b${Math.random().toString(36).slice(2)}`, file: '', page: 0, rotation: 0 })
  return (
    <div className="organize">
      <div className="organize-bar">
        <span className="muted small">{selected.size ? `${selected.size} picked` : `${order.length} pages`} ·</span>
        <Button small kind="ghost" icon="rotate_left" onClick={() => sel(turn(-90))}>
          Left
        </Button>
        <Button small kind="ghost" icon="rotate_right" onClick={() => sel(turn(90))}>
          Right
        </Button>
        <Button small kind="ghost" icon="content_copy" onClick={() => sel((p) => [p, { ...p, key: `${p.key}c${Math.random().toString(36).slice(2, 6)}` }])}>
          Duplicate
        </Button>
        <Button small kind="ghost" icon="delete" disabled={!selected.size} onClick={() => (update(order.filter((p) => !selected.has(p.key))), set({ selected: [] }))}>
          Delete
        </Button>
        <Button small kind="ghost" icon="note_add" onClick={() => update(selected.size ? order.flatMap((p) => (selected.has(p.key) ? [p, blank()] : [p])) : [...order, blank()])}>
          Blank page
        </Button>
        <Button small kind="ghost" icon="swap_vert" onClick={() => update([...order].reverse())}>
          Reverse
        </Button>
        <span className="spacer" />
        <Button small kind="ghost" onClick={() => set({ selected: selected.size === order.length ? [] : order.map((p) => p.key) })}>
          {selected.size === order.length && order.length ? 'Pick none' : 'Pick all'}
        </Button>
        <Button small icon="add" onClick={() => void addFiles()}>
          Add a PDF
        </Button>
      </div>
      <PageGrid
        items={order}
        docs={docsOf(files)}
        selected={selected}
        onSelect={(keys) => set({ selected: [...keys] })}
        onReorder={update}
        size={140}
        tint={files.length > 1 ? (p) => tints[p.file] : undefined}
        actions={[
          { icon: 'rotate_right', label: 'Turn right', onClick: (i) => update(order.map((p, k) => (k === i ? turn(90)(p) : p))) },
          { icon: 'delete', label: 'Delete', onClick: (i) => update(order.filter((_, k) => k !== i)) }
        ]}
      />
    </div>
  )
}

export const organize: ToolDef<OrganizeOptions> = {
  id: 'organize',
  name: 'Organize PDF',
  desc: 'Put pages in order, turn, copy and delete them, add blank pages and pages from other PDFs.',
  icon: 'view_module',
  cat: 'Organize',
  action: 'Save PDF',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'reorder sort arrange move pages insert reverse duplicate',
  defaults: { order: null, selected: [] },
  Center: OrganizeCenter,
  Options: ({ files, options }) => (
    <>
      <p className="muted">Drag pages to move them. Click to pick pages, then use the bar above them. Hover a page for quick actions.</p>
      <p className="muted small">
        {(options.order ?? []).length} pages from {files.length} file{files.length === 1 ? '' : 's'}.
      </p>
    </>
  ),
  ready: ({ options }) => ((options.order ?? []).length ? null : 'There are no pages left.'),
  async run({ files, options }, progress) {
    const out = await newPdf()
    await assemble(out, options.order ?? [], await sourcesOf(files), progress)
    return [{ name: outName(files[0].name, 'organized'), data: await savePdf(out), note: `${out.getPageCount()} pages` }]
  }
}

/* ---------------- Rotate ---------------- */

interface RotateOptions {
  turns: Record<number, number>
  selected: string[]
}

export const rotate: ToolDef<RotateOptions> = {
  id: 'rotate',
  name: 'Rotate PDF',
  desc: 'Turn pages the right way up: all of them or the ones you pick.',
  icon: 'rotate_right',
  cat: 'Organize',
  action: 'Rotate',
  accept: PDF_ONLY,
  keywords: 'turn orientation landscape portrait',
  defaults: { turns: {}, selected: [] },
  Center: ({ files, options, set }) => {
    const items = pagesOf(files[0]).map((p) => ({ ...p, rotation: options.turns[p.page] ?? 0 }))
    const turn = (n: number, by: number): Record<number, number> => ({ ...options.turns, [n]: (((options.turns[n] ?? 0) + by) % 360 + 360) % 360 })
    return (
      <PageGrid
        items={items}
        docs={docsOf(files)}
        size={150}
        selected={new Set(options.selected)}
        onSelect={(keys) => set({ selected: [...keys] })}
        actions={[
          { icon: 'rotate_left', label: 'Turn left', onClick: (i) => set({ turns: turn(i + 1, -90) }) },
          { icon: 'rotate_right', label: 'Turn right', onClick: (i) => set({ turns: turn(i + 1, 90) }) }
        ]}
      />
    )
  },
  Options: ({ files, options, set }) => {
    const count = files[0]?.pages ?? 0
    const targets = options.selected.length ? options.selected.map((k) => Number(k.slice(1))) : Array.from({ length: count }, (_, i) => i + 1)
    const all = (by: number): void => {
      const turns = { ...options.turns }
      for (const n of targets) turns[n] = (((turns[n] ?? 0) + by) % 360 + 360) % 360
      set({ turns })
    }
    return (
      <>
        <p className="muted">{options.selected.length ? `Turns the ${options.selected.length} picked pages.` : 'Turns every page. Click pages to turn only those.'}</p>
        <div className="row-gap">
          <Button icon="rotate_left" onClick={() => all(-90)}>
            Left
          </Button>
          <Button icon="rotate_right" onClick={() => all(90)}>
            Right
          </Button>
          <Button icon="flip" onClick={() => all(180)}>
            Upside down
          </Button>
        </div>
        <Button small kind="ghost" icon="restart_alt" onClick={() => set({ turns: {}, selected: [] })}>
          Reset
        </Button>
      </>
    )
  },
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : Object.values(options.turns).some(Boolean) ? null : 'Turn some pages first.'),
  async run({ files, options }) {
    const lib = await pdflib()
    const doc = await libDoc(files[0])
    doc.getPages().forEach((page, i) => {
      const by = options.turns[i + 1]
      if (by) page.setRotation(lib.degrees((page.getRotation().angle + by) % 360))
    })
    return [{ name: outName(files[0].name, 'rotated'), data: await savePdf(doc) }]
  }
}

/* ---------------- Pages per sheet ---------------- */

/** Draws an embedded page turned as its /Rotate says, filling the box at (bx, by) with scale s. */
export async function drawTurned(target: PDFPage, page: PDFEmbeddedPage, rotation: number, bx: number, by: number, s: number): Promise<void> {
  const lib = await pdflib()
  const W = page.width * s
  const H = page.height * s
  const r = ((rotation % 360) + 360) % 360
  const at = r === 90 ? { x: bx, y: by + W } : r === 180 ? { x: bx + W, y: by + H } : r === 270 ? { x: bx + H, y: by } : { x: bx, y: by }
  target.drawPage(page, { ...at, xScale: s, yScale: s, rotate: lib.degrees(-r) })
}

/** Pages embedded as they are seen: their crop box, not the whole sheet behind it. */
export async function embedSeen(out: PDFDocument, src: PDFDocument): Promise<PDFEmbeddedPage[]> {
  const pages = src.getPages()
  return out.embedPages(
    pages,
    pages.map((p) => {
      const b = p.getCropBox()
      return { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height }
    })
  )
}

export const seenSize = (page: PDFPage): [number, number] => {
  const r = page.getRotation().angle % 180 !== 0
  const { width, height } = page.getCropBox()
  return r ? [height, width] : [width, height]
}

interface NupOptions {
  per: string
  paper: string
  orientation: 'auto' | 'portrait' | 'landscape'
  margin: number
  gap: number
  border: boolean
  order: 'rows' | 'cols'
}

export const nup: ToolDef<NupOptions> = {
  id: 'nup',
  name: 'Pages per sheet',
  desc: 'Print several pages on one sheet: 2, 4, 6, 9 or 16 to a page.',
  icon: 'grid_view',
  cat: 'Organize',
  action: 'Make sheets',
  accept: PDF_ONLY,
  keywords: 'n-up handout booklet multiple pages print',
  defaults: { per: '4', paper: 'A4', orientation: 'auto', margin: 18, gap: 10, border: true, order: 'rows' },
  Options: ({ options, set }) => (
    <>
      <Field label="Pages on each sheet">
        <Segmented value={options.per} onChange={(per) => set({ per })} full options={['2', '4', '6', '9', '16'].map((v) => ({ value: v, label: v }))} />
      </Field>
      <Field label="Sheet size">
        <Select value={options.paper} onChange={(paper) => set({ paper })} options={[...Object.keys(PAPER).map((k) => ({ value: k, label: k })), { value: 'same', label: 'Same as the first page' }]} />
      </Field>
      <Field label="Orientation">
        <Segmented value={options.orientation} onChange={(orientation) => set({ orientation })} full options={[{ value: 'auto', label: 'Best fit' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} />
      </Field>
      <Field label="Order">
        <Segmented value={options.order} onChange={(order) => set({ order })} full options={[{ value: 'rows', label: 'Across, then down', icon: 'arrow_forward' }, { value: 'cols', label: 'Down, then across', icon: 'arrow_downward' }]} />
      </Field>
      <Field label="Margin" row>
        <NumberInput value={options.margin} min={0} max={100} suffix="pt" onChange={(margin) => set({ margin })} />
      </Field>
      <Field label="Space between pages" row>
        <NumberInput value={options.gap} min={0} max={100} suffix="pt" onChange={(gap) => set({ gap })} />
      </Field>
      <Toggle label="A thin border around each page" value={options.border} onChange={(border) => set({ border })} />
    </>
  ),
  async run({ files, options }, progress) {
    const src = await libDoc(files[0])
    const out = await newPdf()
    const n = Number(options.per)
    const grids: Record<number, [number, number]> = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3], 16: [4, 4] }
    const pages = src.getPages()
    const [fw, fh] = seenSize(pages[0])
    const base: [number, number] = options.paper === 'same' ? [Math.min(fw, fh), Math.max(fw, fh)] : PAPER[options.paper]
    // The layout that makes the pages largest, unless an orientation is asked for.
    const layouts = (['portrait', 'landscape'] as const).map((o) => {
      const [W, H] = o === 'portrait' ? base : [base[1], base[0]]
      let [cols, rows] = grids[n]
      if (o === 'portrait' && cols > rows) [cols, rows] = [rows, cols]
      const cw = (W - 2 * options.margin - (cols - 1) * options.gap) / cols
      const ch = (H - 2 * options.margin - (rows - 1) * options.gap) / rows
      return { o, W, H, cols, rows, cw, ch, scale: Math.min(cw / fw, ch / fh) }
    })
    const L = options.orientation === 'auto' ? layouts.sort((a, b) => b.scale - a.scale)[0] : layouts.find((l) => l.o === options.orientation)!
    const embedded = await embedSeen(out, src)
    const black = (await pdflib()).rgb(0.75, 0.75, 0.75)
    for (let i = 0; i < pages.length; i += n) {
      progress(i / pages.length, `Sheet ${i / n + 1}`)
      const sheet = out.addPage([L.W, L.H])
      for (let k = 0; k < n && i + k < pages.length; k++) {
        const page = pages[i + k]
        const [pw, ph] = seenSize(page)
        const s = Math.min(L.cw / pw, L.ch / ph)
        const col = options.order === 'rows' ? k % L.cols : Math.floor(k / L.rows)
        const row = options.order === 'rows' ? Math.floor(k / L.cols) : k % L.rows
        const cx = options.margin + col * (L.cw + options.gap)
        const cy = L.H - options.margin - (row + 1) * L.ch - row * options.gap
        const bx = cx + (L.cw - pw * s) / 2
        const by = cy + (L.ch - ph * s) / 2
        await drawTurned(sheet, embedded[i + k], page.getRotation().angle, bx, by, s)
        if (options.border) sheet.drawRectangle({ x: bx, y: by, width: pw * s, height: ph * s, borderColor: black, borderWidth: 0.6 })
      }
    }
    return [{ name: outName(files[0].name, `${n}-up`), data: await savePdf(out), note: `${out.getPageCount()} sheet${out.getPageCount() === 1 ? '' : 's'}` }]
  }
}

/* ---------------- Alternate & mix ---------------- */

export const mix: ToolDef<{ reverseSecond: boolean; take: number }> = {
  id: 'mix',
  name: 'Alternate & mix',
  desc: 'Interleave the pages of two PDFs: fronts and backs of a scan, or two versions page by page.',
  icon: 'shuffle',
  cat: 'Organize',
  action: 'Mix',
  accept: PDF_ONLY,
  multiple: true,
  min: 2,
  keywords: 'interleave odd even double-sided scan collate',
  defaults: { reverseSecond: false, take: 1 },
  Center: ({ files, setFiles }) => <FileGrid files={files} onChange={setFiles} badge={(_, i) => <span className="file-badge">{String.fromCharCode(65 + i)}</span>} />,
  Options: ({ options, set }) => (
    <>
      <p className="muted">Takes pages from each file in turn: A1, B1, A2, B2… Drag the files to change which is first.</p>
      <Field label="Pages taken at a time" row>
        <NumberInput value={options.take} min={1} max={50} onChange={(take) => set({ take })} />
      </Field>
      <Toggle label="Second file backwards" hint="For backs scanned from the last page to the first." value={options.reverseSecond} onChange={(reverseSecond) => set({ reverseSecond })} />
    </>
  ),
  async run({ files, options }, progress) {
    const sources = await sourcesOf(files)
    const lists = files.map((f, i) => {
      const pages = pagesOf(f).map((p) => ({ ...p, key: `${f.id}${p.key}` }))
      return i === 1 && options.reverseSecond ? pages.reverse() : pages
    })
    const picks: PagePick[] = []
    for (let k = 0; lists.some((l) => k < l.length); k += options.take) for (const l of lists) picks.push(...l.slice(k, k + options.take))
    const out = await newPdf()
    await assemble(out, picks, sources, progress)
    return [{ name: 'mixed.pdf', data: await savePdf(out), note: `${out.getPageCount()} pages` }]
  }
}

/* ---------------- Page size ---------------- */

interface ResizeOptions {
  paper: string
  width: number
  height: number
  orientation: 'keep' | 'portrait' | 'landscape'
  fit: 'fit' | 'fill'
  margin: number
}

export const resize: ToolDef<ResizeOptions> = {
  id: 'resize',
  name: 'Page size',
  desc: 'Change every page to A4, Letter or a size of your own, the content scaled to fit.',
  icon: 'aspect_ratio',
  cat: 'Organize',
  action: 'Resize',
  accept: PDF_ONLY,
  keywords: 'resize scale a4 letter paper size',
  defaults: { paper: 'A4', width: 210, height: 297, orientation: 'keep', fit: 'fit', margin: 0 },
  Options: ({ options, set }) => (
    <>
      <Field label="New size">
        <Select value={options.paper} onChange={(paper) => set({ paper })} options={[...Object.keys(PAPER).map((k) => ({ value: k, label: k })), { value: 'custom', label: 'My own size' }]} />
      </Field>
      {options.paper === 'custom' && (
        <div className="row-gap">
          <Field label="Width">
            <NumberInput value={options.width} min={20} max={2000} suffix="mm" onChange={(width) => set({ width })} />
          </Field>
          <Field label="Height">
            <NumberInput value={options.height} min={20} max={2000} suffix="mm" onChange={(height) => set({ height })} />
          </Field>
        </div>
      )}
      <Field label="Orientation">
        <Segmented value={options.orientation} onChange={(orientation) => set({ orientation })} full options={[{ value: 'keep', label: 'As each page' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} />
      </Field>
      <Field label="Content">
        <Segmented value={options.fit} onChange={(fit) => set({ fit })} full options={[{ value: 'fit', label: 'Fit inside' }, { value: 'fill', label: 'Fill (may cut edges)' }]} />
      </Field>
      <Field label="Margin" row>
        <NumberInput value={options.margin} min={0} max={50} suffix="mm" onChange={(margin) => set({ margin })} />
      </Field>
      <p className="muted small">Links and form fields do not survive a change of size.</p>
    </>
  ),
  async run({ files, options }, progress) {
    const src = await libDoc(files[0])
    const out = await newPdf()
    const mm = 72 / 25.4
    const base: [number, number] = options.paper === 'custom' ? [options.width * mm, options.height * mm] : PAPER[options.paper]
    const embedded = await embedSeen(out, src)
    const pages = src.getPages()
    for (let i = 0; i < pages.length; i++) {
      progress(i / pages.length)
      const [pw, ph] = seenSize(pages[i])
      const landscape = options.orientation === 'landscape' || (options.orientation === 'keep' && pw > ph)
      const [W, H] = landscape ? [Math.max(...base), Math.min(...base)] : [Math.min(...base), Math.max(...base)]
      const m = options.margin * mm
      const s = options.fit === 'fit' ? Math.min((W - 2 * m) / pw, (H - 2 * m) / ph) : Math.max((W - 2 * m) / pw, (H - 2 * m) / ph)
      const sheet = out.addPage([W, H])
      await drawTurned(sheet, embedded[i], pages[i].getRotation().angle, (W - pw * s) / 2, (H - ph * s) / 2, s)
    }
    return [{ name: outName(files[0].name, options.paper === 'custom' ? 'resized' : options.paper.toLowerCase()), data: await savePdf(out) }]
  }
}
