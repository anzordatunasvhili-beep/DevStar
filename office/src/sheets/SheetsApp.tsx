import { transformExcelToFortune, transformFortuneToExcel } from '@corbe30/fortune-excel'
import type { Cell, Sheet } from '@fortune-sheet/core'
import { Workbook, type WorkbookInstance } from '@fortune-sheet/react'
import '@fortune-sheet/react/dist/index.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addRecent, kv, newId } from '../shared/db'
import { baseName, download, extOf, openFiles, saveAs, writeTo, type FileRef, type OpenedFile } from '../shared/files'
import { Icon } from '../shared/Icon'
import { SheetsLogo } from '../shared/logos'
import { printHtml, printToPdf } from '../shared/native'
import { StartScreen, TemplateArt } from '../shared/Start'
import { Busy, Button, errorText, Field, MenuButton, Modal, Segmented, Select, toast, Toggle } from '../shared/ui'
import { useOffice } from '../state'
import { parseCsv, sheetToHtml } from '../pdf/convert/html'
import './sheets.css'
import { SHEET_TEMPLATES, type Built } from './templates'

/* Dev Star Sheets: spreadsheets with formulas, formatting, filters and sorting, kept on this
   computer as they are typed; Excel and CSV files opened and saved. */

interface KeptSheet {
  id: string
  name: string
  sheets: Sheet[]
  updated: number
  handle?: FileRef
  kind?: 'xlsx' | 'csv'
}
interface OpenDoc extends Omit<KeptSheet, 'updated'> {
  formulas?: Built['formulas']
}

const TOOLBAR = ['undo', 'redo', 'format-painter', 'clear-format', '|', 'currency-format', 'percentage-format', 'number-decrease', 'number-increase', 'format', '|', 'font', '|', 'font-size', '|', 'bold', 'italic', 'strike-through', 'underline', '|', 'font-color', 'background', 'border', 'merge-cell', '|', 'horizontal-align', 'vertical-align', 'text-wrap', 'text-rotation', '|', 'freeze', 'conditionFormat', 'filter', 'link', 'image', 'comment', 'quick-formula', 'dataVerification', 'splitColumn', 'locationCondition', 'search']

/** A cell's text as shown. */
function cellText(cell: Cell | null | undefined): string {
  if (!cell) return ''
  const rich = (cell.ct as { s?: { v?: string }[] } | undefined)?.s
  if (rich?.length) return rich.map((x) => x.v ?? '').join('')
  const v = cell.m ?? cell.v
  return v === undefined || v === null ? '' : String(v)
}

/** One sheet as CSV (what is shown in each cell). */
function csvOf(sheet: Sheet): string {
  const data = sheet.data ?? []
  let maxR = -1
  let maxC = -1
  data.forEach((row, r) =>
    row?.forEach((cell, c) => {
      if (cellText(cell)) {
        maxR = Math.max(maxR, r)
        maxC = Math.max(maxC, c)
      }
    })
  )
  const lines: string[] = []
  for (let r = 0; r <= maxR; r++) {
    const cells: string[] = []
    for (let c = 0; c <= maxC; c++) {
      const t = cellText(data[r]?.[c])
      cells.push(/[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)
    }
    lines.push(cells.join(','))
  }
  return lines.join('\r\n')
}

/** A CSV file as a sheet: numbers as numbers, the first row bold when it looks like headings. */
/** Sheets as the workbook takes them. Without a selection FortuneSheet picks one itself, half made ("A1:NaN" by the formula bar). */
function withSelection(sheets: Sheet[]): Sheet[] {
  return sheets.map((s) => (s.luckysheet_select_save?.length ? s : { ...s, luckysheet_select_save: [{ row: [0, 0], column: [0, 0], row_focus: 0, column_focus: 0 }] }))
}

function csvSheets(text: string, name: string): Sheet[] {
  const rows = parseCsv(text)
  const celldata: NonNullable<Sheet['celldata']> = []
  const widths: number[] = []
  const numeric = (s: string): number | null => {
    const t = s.trim()
    if (!/^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?([eE][-+]?\d+)?$/.test(t) || !/\d/.test(t)) return null
    const n = Number(t.replace(/,/g, ''))
    return Number.isFinite(n) ? n : null
  }
  const headings = rows.length > 1 && rows[0].every((c) => c.trim() && numeric(c) === null) && rows[1].some((c) => numeric(c) !== null)
  rows.forEach((row, r) =>
    row.forEach((raw, c) => {
      widths[c] = Math.max(widths[c] ?? 60, Math.min(320, raw.length * 7.5 + 16))
      if (raw === '') return
      const n = numeric(raw)
      const v: Cell = n !== null ? { v: n, m: raw.trim(), ct: { fa: 'General', t: 'n' } } : { v: raw, m: raw, ct: { fa: 'General', t: 'g' } }
      if (headings && r === 0) Object.assign(v, { bl: 1, bg: '#e8f5ee' })
      celldata.push({ r, c, v })
    })
  )
  return [
    {
      name: name.slice(0, 31) || 'Sheet1',
      id: `s${Math.random().toString(36).slice(2, 10)}`,
      order: 0,
      status: 1,
      celldata,
      row: Math.max(100, rows.length + 20),
      column: Math.max(26, (widths.length || 0) + 4),
      config: { columnlen: Object.fromEntries(widths.map((w, i) => [String(i), Math.round(w)])) },
      ...(headings ? { frozen: { type: 'row' } } : {})
    } as Sheet
  ]
}

export default function SheetsApp({ visible }: { visible: boolean }): React.JSX.Element {
  const [doc, setDoc] = useState<OpenDoc | null>(null)
  const [key, setKey] = useState(0)
  const [state, setState] = useState<'saved' | 'saving' | 'changed'>('saved')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    useOffice.getState().name('sheets', doc?.name)
    return () => useOffice.getState().name('sheets', null)
  }, [doc?.name])
  const [pdf, setPdf] = useState<{ paper: string; landscape: boolean; grid: boolean; which: 'this' | 'all' } | null>(null)
  const wb = useRef<WorkbookInstance>(null)
  const latest = useRef<Sheet[] | null>(null)
  const docRef = useRef<OpenDoc | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  docRef.current = doc
  const data = useMemo(() => (doc ? withSelection(doc.sheets) : []), [doc?.sheets])

  /* ----- Keeping the work ----- */

  const persist = useCallback(async (): Promise<void> => {
    const d = docRef.current
    if (!d) return
    setState('saving')
    try {
      const kept: KeptSheet = { id: d.id, name: d.name, sheets: latest.current ?? d.sheets, updated: Date.now(), handle: d.handle, kind: d.kind }
      await kv.set('sheets', d.id, kept)
      await addRecent({ id: d.id, app: 'sheets', name: d.name, local: true })
      setState('saved')
    } catch {
      setState('changed')
    }
  }, [])

  const onChange = useCallback(
    (data: Sheet[]) => {
      latest.current = data
      setState('changed')
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void persist(), 900)
    },
    [persist]
  )

  const start = (d: OpenDoc): void => {
    clearTimeout(timer.current)
    latest.current = d.sheets
    setDoc(d)
    setKey((k) => k + 1)
    setState('saved')
  }

  // Formulas of a template, typed in once the sheet is there.
  useEffect(() => {
    const f = doc?.formulas
    if (!f?.length) return
    const t = setTimeout(() => {
      for (const x of f) wb.current?.setCellValue(x.r, x.c, x.f)
      setDoc((d) => (d ? { ...d, formulas: undefined } : d))
    }, 80)
    return () => clearTimeout(t)
    // Once for each document opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Shown again after another app: the grid measures itself again.
  useEffect(() => {
    if (visible && doc) setTimeout(() => window.dispatchEvent(new Event('resize')), 30)
  }, [visible, doc])

  /* ----- Opening ----- */

  const fromTemplate = (id: string): void => {
    const t = SHEET_TEMPLATES.find((x) => x.id === id) ?? SHEET_TEMPLATES[0]
    const built = t.make()
    start({ id: newId('sheet'), name: t.id === 'blank' ? 'Untitled spreadsheet' : t.name, sheets: built.sheets, formulas: built.formulas })
  }

  const openFile = async (f: OpenedFile): Promise<void> => {
    const ext = extOf(f.name)
    if (ext === 'xls' || ext === 'ods') return toast('Old Excel (.xls) and OpenDocument (.ods) files can not be opened here. Save them as .xlsx in Excel or LibreOffice first.', 'error')
    setBusy(`Opening ${f.name}…`)
    try {
      let sheets: Sheet[]
      let kind: 'xlsx' | 'csv'
      if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
        sheets = csvSheets(new TextDecoder().decode(f.bytes), baseName(f.name))
        kind = 'csv'
      } else {
        const file = new File([f.bytes as BlobPart], f.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
        sheets = await new Promise<Sheet[]>((resolve, reject) => {
          transformExcelToFortune(file, (s: Sheet[]) => resolve(s), () => undefined, { current: null }).catch(reject)
        })
        kind = 'xlsx'
      }
      if (!sheets?.length) throw new Error('The file has no sheets.')
      start({ id: newId('sheet'), name: baseName(f.name), sheets, handle: f.handle, kind })
    } catch (e) {
      toast(`${f.name} could not be opened: ${errorText(e)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const openKept = async (id: string): Promise<void> => {
    const d = await kv.get<KeptSheet>('sheets', id)
    if (!d) return toast('That spreadsheet is no longer on this computer.', 'error')
    start({ id: d.id, name: d.name, sheets: d.sheets, handle: d.handle, kind: d.kind })
  }

  const pending = useOffice((s) => s.pending)
  useEffect(() => {
    if (pending?.app !== 'sheets') return
    const got = useOffice.getState().take('sheets')
    if (!got) return
    if (got.tool === 'new') fromTemplate('blank')
    else if (got.tool?.startsWith('local:')) void openKept(got.tool.slice(6))
    else if (got.files[0]) void openFile(got.files[0])
    // The functions above change with each render; this runs for each hand-over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending])

  /* ----- Saving ----- */

  const xlsx = async (only?: Sheet[]): Promise<Blob> => {
    const ref = only ? { current: { getAllSheets: () => only } } : wb
    return transformFortuneToExcel(ref, 'xlsx' as never, false)
  }
  const currentSheet = (): Sheet | undefined => {
    const all = wb.current?.getAllSheets() ?? []
    const id = (wb.current?.getSheet() as { id?: string } | undefined)?.id
    return all.find((s) => s.id === id) ?? all[0]
  }

  const saveAsXlsx = async (): Promise<void> => {
    if (!doc) return
    try {
      const r = await saveAs(await xlsx(), `${doc.name}.xlsx`, ['.xlsx'])
      if (!r) return
      if (r.handle) {
        setDoc({ ...doc, handle: r.handle, kind: 'xlsx', name: baseName(r.name) })
        docRef.current = { ...doc, handle: r.handle, kind: 'xlsx', name: baseName(r.name) }
        void persist()
      }
      toast(`Saved ${r.name}`, 'ok')
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const save = async (): Promise<void> => {
    if (!doc) return
    if (doc.handle) {
      const sheet = currentSheet()
      const data = doc.kind === 'csv' ? new Blob([csvOf(sheet ?? { name: '' } as Sheet)], { type: 'text/csv' }) : await xlsx()
      if (await writeTo(doc.handle, data)) {
        toast(doc.kind === 'csv' ? `${doc.handle.name} saved (the values of this sheet: CSV keeps no formatting)` : `${doc.handle.name} saved`, 'ok')
        return
      }
    }
    await saveAsXlsx()
  }

  const downloadCsv = (): void => {
    const sheet = currentSheet()
    if (!sheet) return
    download(new Blob(['\uFEFF' + csvOf(sheet)], { type: 'text/csv' }), `${doc?.name ?? 'sheet'}${(wb.current?.getAllSheets().length ?? 1) > 1 ? ` - ${sheet.name}` : ''}.csv`)
  }

  const printableHtml = async (o: { paper: string; landscape: boolean; grid: boolean; which: 'this' | 'all' }): Promise<string> => {
    const sheet = currentSheet()
    const blob = await xlsx(o.which === 'this' && sheet ? [sheet] : undefined)
    return sheetToHtml(new Uint8Array(await blob.arrayBuffer()), `${doc?.name ?? 'sheet'}.xlsx`, { paper: o.paper, landscape: o.landscape, grid: o.grid, fit: true, sheets: 'all' })
  }

  const exportPdf = async (): Promise<void> => {
    if (!pdf || !doc) return
    const o = pdf
    setPdf(null)
    setBusy('Making the PDF…')
    try {
      const bytes = await printToPdf({ html: await printableHtml(o), preferCss: true, background: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } })
      download(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${doc.name}.pdf`)
      toast(`${doc.name}.pdf is ready`, 'ok')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  const print = async (): Promise<void> => {
    setBusy('Getting the pages ready…')
    try {
      printHtml(await printableHtml({ paper: 'A4', landscape: false, grid: false, which: 'this' }))
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (!visible || !doc) return
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      const k = e.key.toLowerCase()
      if (k === 's') {
        e.preventDefault()
        if (e.shiftKey) void saveAsXlsx()
        else void save()
      } else if (k === 'p') {
        e.preventDefault()
        void print()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  if (!doc)
    return (
      <div className="sheets-app">
        <StartScreen
          app="sheets"
          store="sheets"
          templates={SHEET_TEMPLATES.map((t) => ({ id: t.id, name: t.name, art: t.id === 'blank' ? <TemplateArt kind="sheet" color="#0f8f50" rows={[]} /> : <TemplateArt kind="sheet" color="#0f8f50" rows={t.rows} /> }))}
          onTemplate={fromTemplate}
          onFiles={(files) => files[0] && void openFile(files[0])}
          onKept={(id) => void openKept(id)}
        />
        {busy && <Busy text={busy} />}
      </div>
    )

  return (
    <div className="sheets-app">
      <header className="appbar">
        <button type="button" className="appbar-logo" title="All spreadsheets" onClick={() => void persist().then(() => setDoc(null))}>
          <SheetsLogo size={28} />
        </button>
        <input
          className="doc-name"
          value={doc.name}
          aria-label="Name"
          spellCheck={false}
          onChange={(e) => setDoc({ ...doc, name: e.target.value })}
          onBlur={() => {
            if (!doc.name.trim()) setDoc({ ...doc, name: 'Untitled spreadsheet' })
            void persist()
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <span className="save-state">
          {state === 'saved' ? <Icon name="cloud_done" size={14} /> : <Icon name="progress_activity" size={14} className="spin" />}
          {state === 'saved' ? 'Kept on this computer' : 'Keeping…'}
        </span>
        <span className="spacer" />
        <MenuButton
          label="File"
          icon="draft"
          align="right"
          items={[
            { label: 'New spreadsheet', icon: 'add', onSelect: () => void persist().then(() => fromTemplate('blank')) },
            {
              label: 'Open…',
              icon: 'folder_open',
              onSelect: async () => {
                const [f] = await openFiles({ accept: ['.xlsx', '.csv', '.tsv'], description: 'Spreadsheet' })
                if (f) {
                  await persist()
                  await openFile(f)
                }
              }
            },
            null,
            { label: doc.handle ? `Save to ${doc.handle.name}` : 'Save…', icon: 'save', keys: 'Ctrl+S', onSelect: () => void save() },
            { label: 'Save as Excel (.xlsx)…', icon: 'save_as', keys: 'Ctrl+Shift+S', onSelect: () => void saveAsXlsx() },
            { label: 'Download this sheet as CSV', icon: 'csv', onSelect: downloadCsv },
            null,
            { label: 'Export as PDF…', icon: 'picture_as_pdf', onSelect: () => setPdf({ paper: 'A4', landscape: false, grid: false, which: 'this' }) },
            { label: 'Print…', icon: 'print', keys: 'Ctrl+P', onSelect: () => void print() },
            null,
            { label: 'Close', icon: 'close', onSelect: () => void persist().then(() => setDoc(null)) }
          ]}
        />
        <Button kind="accent" icon="save" style={{ '--accent': '#0f8f50' } as React.CSSProperties} onClick={() => void save()}>
          {doc.handle ? 'Save' : 'Save as .xlsx'}
        </Button>
      </header>
      <div className="sheets-host">
        <Workbook key={key} ref={wb} data={data} onChange={onChange} lang="en" currency="$" toolbarItems={TOOLBAR} showFormulaBar showSheetTabs row={100} column={30} />
      </div>
      {pdf && (
        <Modal
          title="Export as PDF"
          icon="picture_as_pdf"
          onClose={() => setPdf(null)}
          footer={
            <>
              <Button onClick={() => setPdf(null)}>Cancel</Button>
              <Button kind="primary" icon="download" onClick={() => void exportPdf()}>
                Make the PDF
              </Button>
            </>
          }
        >
          <Field label="Sheets">
            <Segmented
              full
              value={pdf.which}
              onChange={(which) => setPdf({ ...pdf, which: which as 'this' | 'all' })}
              options={[
                { value: 'this', label: 'This sheet' },
                { value: 'all', label: 'All sheets' }
              ]}
            />
          </Field>
          <Field label="Paper">
            <Select value={pdf.paper} onChange={(paper) => setPdf({ ...pdf, paper })} options={['A4', 'A3', 'Letter', 'Legal'].map((p) => ({ value: p, label: p }))} />
          </Field>
          <Field label="Orientation">
            <Segmented
              full
              value={pdf.landscape ? 'l' : 'p'}
              onChange={(v) => setPdf({ ...pdf, landscape: v === 'l' })}
              options={[
                { value: 'p', label: 'Portrait' },
                { value: 'l', label: 'Landscape' }
              ]}
            />
          </Field>
          <Toggle value={pdf.grid} onChange={(grid) => setPdf({ ...pdf, grid })} label="Gridlines" hint="Light lines around every cell" />
          <p className="muted small">Wide sheets are shrunk to fit the width of the paper.</p>
        </Modal>
      )}
      {busy && <Busy text={busy} />}
    </div>
  )
}
