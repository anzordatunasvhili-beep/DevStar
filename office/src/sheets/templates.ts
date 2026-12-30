import type { Sheet } from '@fortune-sheet/core'

/* Ready-made spreadsheets. Formulas are typed into the sheet once it is open, so they are worked
   out and kept up to date like ones typed by hand. */

interface Style {
  b?: boolean
  i?: boolean
  bg?: string
  fc?: string
  fs?: number
  align?: 'l' | 'c' | 'r'
  wrap?: boolean
}
type Fmt = 'money' | 'pct' | 'date' | 'int' | 'time'
type In = string | number | null | { v?: string | number; f?: string; s?: Style; fmt?: Fmt }

export interface Built {
  sheets: Sheet[]
  formulas: { r: number; c: number; f: string }[]
}

const FMT: Record<Fmt, string> = { money: '#,##0.00', pct: '0%', date: 'yyyy-mm-dd', int: '0', time: 'hh:mm' }
const money = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const serial = (d: Date): number => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000)
const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const GREEN = '#0f8f50'
const HEAD: Style = { b: true, bg: GREEN, fc: '#ffffff' }
const TOTAL: Style = { b: true, bg: '#e8f5ee' }

function build(name: string, rows: In[][], o: { widths?: number[]; heights?: Record<number, number>; merges?: [number, number, number, number][]; boxes?: [number, number, number, number][]; freeze?: number } = {}): Built {
  const celldata: NonNullable<Sheet['celldata']> = []
  const formulas: Built['formulas'] = []
  rows.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (cell === null || cell === '') return
      const x = typeof cell === 'object' ? cell : { v: cell }
      const s = x.s ?? {}
      const fa = x.fmt ? FMT[x.fmt] : 'General'
      const v: Record<string, unknown> = {
        ct: { fa, t: x.fmt === 'date' ? 'd' : typeof x.v === 'number' || x.f || x.fmt ? 'n' : 'g' },
        ...(s.b && { bl: 1 }),
        ...(s.i && { it: 1 }),
        ...(s.bg && { bg: s.bg }),
        ...(s.fc && { fc: s.fc }),
        ...(s.fs && { fs: s.fs }),
        ...(s.align && { ht: s.align === 'c' ? 0 : s.align === 'l' ? 1 : 2 }),
        ...(s.wrap && { tb: 2 })
      }
      if (x.f) formulas.push({ r, c, f: x.f })
      else if (x.v !== undefined) {
        v.v = x.v
        v.m = typeof x.v === 'number' ? (x.fmt === 'money' ? money(x.v) : x.fmt === 'pct' ? `${Math.round(x.v * 100)}%` : x.fmt === 'date' ? iso(new Date(Date.UTC(1899, 11, 30) + x.v * 86400000)) : String(x.v)) : x.v
      }
      celldata.push({ r, c, v: v as never })
    })
  )
  const merge: Record<string, { r: number; c: number; rs: number; cs: number }> = {}
  for (const [r, c, rs, cs] of o.merges ?? []) {
    merge[`${r}_${c}`] = { r, c, rs, cs }
    for (let i = r; i < r + rs; i++)
      for (let j = c; j < c + cs; j++) {
        let cell = celldata.find((d) => d.r === i && d.c === j)
        if (!cell) celldata.push((cell = { r: i, c: j, v: {} as never }))
        ;(cell.v as Record<string, unknown>).mc = i === r && j === c ? { r, c, rs, cs } : { r, c }
      }
  }
  const sheet: Sheet = {
    name,
    id: `s${Math.random().toString(36).slice(2, 10)}`,
    order: 0,
    status: 1,
    celldata,
    config: {
      merge,
      columnlen: Object.fromEntries((o.widths ?? []).map((w, i) => [String(i), w])),
      rowlen: Object.fromEntries(Object.entries(o.heights ?? {}).map(([k, v]) => [k, v])),
      borderInfo: (o.boxes ?? []).map(([r1, r2, c1, c2]) => ({ rangeType: 'range', borderType: 'border-all', style: '1', color: '#cfd8d3', range: [{ row: [r1, r2], column: [c1, c2] }] }))
    },
    ...(o.freeze ? { frozen: { type: 'rangeRow', range: { row_focus: o.freeze - 1, column_focus: 0 } } } : {})
  } as Sheet
  return { sheets: [sheet], formulas }
}

export function blankSheet(): Built {
  return { sheets: [{ name: 'Sheet1', id: `s${Math.random().toString(36).slice(2, 10)}`, order: 0, status: 1, celldata: [] } as Sheet], formulas: [] }
}

function budget(): Built {
  const cats: [string, number, number][] = [
    ['Rent or mortgage', 1200, 1200],
    ['Utilities', 180, 164.3],
    ['Groceries', 450, 498.75],
    ['Transport', 160, 142],
    ['Insurance', 95, 95],
    ['Phone and internet', 60, 60],
    ['Health', 50, 22.5],
    ['Eating out', 120, 156.4],
    ['Fun and hobbies', 100, 84],
    ['Savings', 400, 400]
  ]
  const month = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' })
  const rows: In[][] = [
    [{ v: 'Monthly budget', s: { b: true, fs: 18, fc: GREEN } }],
    [{ v: month, s: { i: true, fc: '#666666' } }],
    [],
    [
      { v: 'Category', s: HEAD },
      { v: 'Planned', s: { ...HEAD, align: 'r' } },
      { v: 'Actual', s: { ...HEAD, align: 'r' } },
      { v: 'Left', s: { ...HEAD, align: 'r' } }
    ],
    ...cats.map(([n, p, a], i): In[] => [n, { v: p, fmt: 'money' }, { v: a, fmt: 'money' }, { f: `=B${i + 5}-C${i + 5}`, fmt: 'money' }]),
    [
      { v: 'Total', s: TOTAL },
      { f: '=SUM(B5:B14)', fmt: 'money', s: TOTAL },
      { f: '=SUM(C5:C14)', fmt: 'money', s: TOTAL },
      { f: '=SUM(D5:D14)', fmt: 'money', s: TOTAL }
    ],
    [],
    [{ v: 'Income', s: { b: true } }, { v: 3400, fmt: 'money' }],
    [{ v: 'Left after spending', s: { b: true } }, { f: '=B17-C15', fmt: 'money', s: { b: true, fc: GREEN } }]
  ]
  return build('Budget', rows, { widths: [200, 110, 110, 110], boxes: [[3, 14, 0, 3]], freeze: 4, heights: { 0: 34 } })
}

function invoice(): Built {
  const today = new Date()
  const due = new Date(Date.now() + 14 * 86400000)
  const items: [string, number, number][] = [
    ['Website design', 1, 1200],
    ['Hosting (12 months)', 12, 15],
    ['Logo files', 1, 250],
    ['', 0, 0],
    ['', 0, 0]
  ]
  const rows: In[][] = [
    [{ v: 'INVOICE', s: { b: true, fs: 22, fc: GREEN } }, null, null, { v: 'Invoice no.', s: { fc: '#666666', align: 'r' } }, { v: 'INV-0001', s: { b: true } }],
    [],
    [{ v: 'Your company name', s: { b: true } }, null, null, { v: 'Date', s: { fc: '#666666', align: 'r' } }, { v: serial(today), fmt: 'date' }],
    ['Street and number'],
    ['Postcode, city'],
    ['hello@yourcompany.com', null, null, { v: 'Due', s: { fc: '#666666', align: 'r' } }, { v: serial(due), fmt: 'date' }],
    [],
    [{ v: 'Bill to', s: { b: true, fc: GREEN } }],
    ['Client name'],
    ['Client address'],
    [],
    [
      { v: 'Description', s: HEAD },
      { v: 'Quantity', s: { ...HEAD, align: 'r' } },
      { v: 'Unit price', s: { ...HEAD, align: 'r' } },
      { v: 'Amount', s: { ...HEAD, align: 'r' } }
    ],
    ...items.map(([d, q, p], i): In[] => [d, q ? { v: q } : null, p ? { v: p, fmt: 'money' } : null, { f: `=B${i + 13}*C${i + 13}`, fmt: 'money' }]),
    [],
    [null, null, { v: 'Subtotal', s: { align: 'r' } }, { f: '=SUM(D13:D17)', fmt: 'money' }],
    [null, { v: 'Tax rate', s: { align: 'r', fc: '#666666' } }, { v: 0.2, fmt: 'pct' }, { f: '=D19*C20', fmt: 'money' }],
    [null, null, { v: 'Total', s: { b: true, align: 'r' } }, { f: '=D19+D20', fmt: 'money', s: { b: true, bg: '#e8f5ee' } }],
    [],
    [{ v: 'Thank you for your business!', s: { i: true, fc: '#666666' } }]
  ]
  return build('Invoice', rows, { widths: [260, 90, 110, 120, 110], boxes: [[11, 16, 0, 3]], heights: { 0: 40 } })
}

function todo(): Built {
  const d = (n: number): number => serial(new Date(Date.now() + n * 86400000))
  const tasks: [string, string, number, string][] = [
    ['Plan the week', 'High', d(0), 'Done'],
    ['Reply to emails', 'Medium', d(0), 'In progress'],
    ['Prepare the presentation', 'High', d(2), 'Not started'],
    ['Book the meeting room', 'Low', d(3), 'Not started'],
    ['Send the report', 'High', d(4), 'Not started'],
    ['', '', 0, ''],
    ['', '', 0, ''],
    ['', '', 0, '']
  ]
  const rows: In[][] = [
    [{ v: 'To-do list', s: { b: true, fs: 18, fc: GREEN } }],
    [],
    [
      { v: 'Task', s: HEAD },
      { v: 'Priority', s: HEAD },
      { v: 'Due', s: HEAD },
      { v: 'Status', s: HEAD },
      { v: 'Notes', s: HEAD }
    ],
    ...tasks.map(([t, p, due, s]): In[] => [t, p ? { v: p, s: { fc: p === 'High' ? '#c5221f' : p === 'Medium' ? '#b06000' : '#188038' } } : null, due ? { v: due, fmt: 'date' } : null, s ? { v: s, s: s === 'Done' ? { fc: '#188038', b: true } : {} } : null, null])
  ]
  return build('To-do', rows, { widths: [280, 90, 110, 120, 260], boxes: [[2, 10, 0, 4]], freeze: 3, heights: { 0: 34 } })
}

function schedule(): Built {
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  const rows: In[][] = [
    [{ v: 'Weekly schedule', s: { b: true, fs: 18, fc: GREEN } }],
    [],
    [{ v: 'Time', s: { ...HEAD, align: 'c' } }, ...days.map((d) => ({ v: d, s: { ...HEAD, align: 'c' as const } }))],
    ...Array.from({ length: 12 }, (_, i): In[] => [{ v: `${String(8 + i).padStart(2, '0')}:00`, s: { b: true, align: 'c', bg: '#f3f7f5' } }])
  ]
  return build('Schedule', rows, { widths: [70, 120, 120, 120, 120, 120, 120, 120], boxes: [[2, 14, 0, 7]], freeze: 3, heights: Object.fromEntries([[0, 34], ...Array.from({ length: 12 }, (_, i) => [i + 3, 32])]) })
}

function expenses(): Built {
  const d = (n: number): number => serial(new Date(Date.now() - n * 86400000))
  const list: [number, string, string, number][] = [
    [d(9), 'Train ticket', 'Travel', 38.5],
    [d(8), 'Lunch with client', 'Meals', 46.2],
    [d(6), 'Printer paper', 'Office', 12.99],
    [d(3), 'Hotel, one night', 'Travel', 119],
    [d(1), 'Taxi', 'Travel', 23.4]
  ]
  const rows: In[][] = [
    [{ v: 'Expenses', s: { b: true, fs: 18, fc: GREEN } }],
    [],
    [
      { v: 'Date', s: HEAD },
      { v: 'What', s: HEAD },
      { v: 'Category', s: HEAD },
      { v: 'Amount', s: { ...HEAD, align: 'r' } }
    ],
    ...list.map(([dt, w, c, a]): In[] => [{ v: dt, fmt: 'date' }, w, c, { v: a, fmt: 'money' }]),
    ...Array.from({ length: 5 }, (): In[] => []),
    [{ v: 'Total', s: TOTAL }, { v: '', s: TOTAL }, { v: '', s: TOTAL }, { f: '=SUM(D4:D13)', fmt: 'money', s: TOTAL }],
    [],
    [{ v: 'Travel', s: { b: true } }, { f: '=SUMIF(C4:C13,"Travel",D4:D13)', fmt: 'money' }],
    [{ v: 'Meals', s: { b: true } }, { f: '=SUMIF(C4:C13,"Meals",D4:D13)', fmt: 'money' }],
    [{ v: 'Office', s: { b: true } }, { f: '=SUMIF(C4:C13,"Office",D4:D13)', fmt: 'money' }]
  ]
  return build('Expenses', rows, { widths: [110, 240, 130, 110], boxes: [[2, 13, 0, 3]], freeze: 3, heights: { 0: 34 } })
}

export const SHEET_TEMPLATES: { id: string; name: string; make(): Built; rows: (number | 'head' | 'gap' | 'title')[] }[] = [
  { id: 'blank', name: 'Blank spreadsheet', make: blankSheet, rows: [] },
  { id: 'budget', name: 'Monthly budget', make: budget, rows: ['title', 'gap', 'head', 60, 48, 70, 40, 56, 44, 66, 'head'] },
  { id: 'invoice', name: 'Invoice', make: invoice, rows: ['title', 'gap', 50, 40, 36, 'gap', 'head', 70, 60, 50, 'gap', 30, 30] },
  { id: 'todo', name: 'To-do list', make: todo, rows: ['title', 'gap', 'head', 70, 56, 80, 40, 64, 30] },
  { id: 'schedule', name: 'Weekly schedule', make: schedule, rows: ['title', 'gap', 'head', 20, 20, 20, 20, 20, 20, 20, 20] },
  { id: 'expenses', name: 'Expenses', make: expenses, rows: ['title', 'gap', 'head', 66, 50, 74, 44, 58, 'gap', 'head'] }
]
