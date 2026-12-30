import { useId } from 'react'

/* The logos of Dev Star Office and its three apps: a rounded tile with a sheet of paper. */

export type AppId = 'pdf' | 'sheets' | 'docs'

const PAPER = 'M16 9h12l8 8v20a2 2 0 0 1-2 2H16a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z'
const FOLD = 'M28 9v6a2 2 0 0 0 2 2h6z'

function Tile({ from, to, size, children, label }: { from: string; to: string; size: number; children: React.ReactNode; label?: string }): React.JSX.Element {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className="logo">
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
        <linearGradient id={`${id}h`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.22" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill={`url(#${id}g)`} />
      <rect width="48" height="48" rx="12" fill={`url(#${id}h)`} />
      {children}
    </svg>
  )
}

function Paper({ fold }: { fold: string }): React.JSX.Element {
  return (
    <>
      <path d={PAPER} fill="#fff" />
      <path d={FOLD} fill={fold} opacity="0.35" />
    </>
  )
}

export function PdfLogo({ size = 32, label }: { size?: number; label?: string }): React.JSX.Element {
  return (
    <Tile from="#f2625a" to="#c4221a" size={size} label={label}>
      <Paper fold="#c4221a" />
      <path d="M19 20.5h10M19 24h7" stroke="#e8a19c" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="10.5" y="27" width="21" height="9.5" rx="2.6" fill="#a61b14" />
      <text x="21" y="34.3" textAnchor="middle" fontFamily="Inter, Segoe UI, sans-serif" fontWeight="800" fontSize="7.4" letterSpacing="0.4" fill="#fff">
        PDF
      </text>
    </Tile>
  )
}

export function SheetsLogo({ size = 32, label }: { size?: number; label?: string }): React.JSX.Element {
  return (
    <Tile from="#2cc07a" to="#0b8146" size={size} label={label}>
      <Paper fold="#0b8146" />
      <rect x="18" y="20" width="14" height="14.5" rx="1.6" fill="#dff5e9" />
      <rect x="18" y="20" width="14" height="4.6" rx="1.6" fill="#9fdcbd" />
      <path d="M18 24.8h14M18 29.6h14M24 20v14.5" stroke="#0f8f50" strokeWidth="1.5" />
      <rect x="18" y="20" width="14" height="14.5" rx="1.6" fill="none" stroke="#0f8f50" strokeWidth="1.5" />
    </Tile>
  )
}

export function DocsLogo({ size = 32, label }: { size?: number; label?: string }): React.JSX.Element {
  return (
    <Tile from="#5b9bff" to="#1d57d1" size={size} label={label}>
      <Paper fold="#1d57d1" />
      <path d="M19 19.5h8" stroke="#1d57d1" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M19 24.5h12M19 28.5h12M19 32.5h8" stroke="#6f9cf0" strokeWidth="1.9" strokeLinecap="round" />
    </Tile>
  )
}

/** Dev Star Office: three sheets of paper (PDF, Sheets, Docs) fanned out, and Dev Star's star. */
export function OfficeLogo({ size = 32, label }: { size?: number; label?: string }): React.JSX.Element {
  return (
    <Tile from="#30343c" to="#0d0f13" size={size} label={label}>
      <g transform="rotate(-16 24 38)">
        <rect x="13" y="14" width="14" height="19" rx="2.4" fill="#ef4f47" />
      </g>
      <g transform="rotate(14 24 38)">
        <rect x="21" y="14" width="14" height="19" rx="2.4" fill="#2f7cf6" />
      </g>
      <rect x="17" y="12.5" width="14" height="19" rx="2.4" fill="#1fb36c" />
      <path d="M20 18.5h8M20 22h8M20 25.5h5" stroke="#fff" strokeOpacity="0.85" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M37 6.5q.7 3.6 4.3 4.3-3.6.7-4.3 4.3-.7-3.6-4.3-4.3 3.6-.7 4.3-4.3z" fill="#facc15" />
    </Tile>
  )
}

/** Files: a folder with a document in it, on Dev Star Office's tile colours of amber. */
export function FilesLogo({ size = 32, label }: { size?: number; label?: string }): React.JSX.Element {
  return (
    <Tile from="#fbbf3c" to="#d97706" size={size} label={label}>
      <path d="M10 15.5a2.5 2.5 0 0 1 2.5-2.5h7.2l3 3h12.8a2.5 2.5 0 0 1 2.5 2.5V20H10z" fill="#fff4d6" />
      <rect x="17" y="12" width="15" height="14" rx="1.8" fill="#fff" transform="rotate(6 24 19)" />
      <path d="M20.2 17.2l8 0.85M19.9 20.2l6 0.65" stroke="#f0b13f" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M8.6 21.4a2.2 2.2 0 0 1 2.2-2.4h26.4a2.2 2.2 0 0 1 2.2 2.4l-1.2 12.4a2.5 2.5 0 0 1-2.5 2.2H12.3a2.5 2.5 0 0 1-2.5-2.2z" fill="#fff" />
      <path d="M17 29.5h14" stroke="#f5c35b" strokeWidth="2" strokeLinecap="round" />
    </Tile>
  )
}

export const APP_INFO: Record<AppId, { name: string; full: string; Logo: typeof PdfLogo; color: string; blurb: string; accept: string[] }> = {
  pdf: { name: 'PDF', full: 'Dev Star PDF', Logo: PdfLogo, color: '#d93025', blurb: 'Merge, split, compress, convert, edit, sign and protect PDFs.', accept: ['.pdf'] },
  sheets: { name: 'Sheets', full: 'Dev Star Sheets', Logo: SheetsLogo, color: '#0f8f50', blurb: 'Spreadsheets with formulas, formatting, filters and sorting. Opens Excel and CSV files.', accept: ['.xlsx', '.csv', '.tsv'] },
  docs: { name: 'Docs', full: 'Dev Star Docs', Logo: DocsLogo, color: '#1d57d1', blurb: 'Documents with styles, tables and images. Opens and saves Word files.', accept: ['.docx', '.html', '.htm', '.md', '.txt'] }
}

export function AppLogo({ app, size = 32 }: { app: AppId; size?: number }): React.JSX.Element {
  const L = APP_INFO[app].Logo
  return <L size={size} />
}
