import { useId } from 'react'

/* The logos of Dev Star Office and its apps, as the office draws them (office/src/shared/logos.tsx):
   a rounded tile with a sheet of paper. Keep the two the same. */

export type OfficeApp = 'pdf' | 'sheets' | 'docs'

const PAPER = 'M16 9h12l8 8v20a2 2 0 0 1-2 2H16a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z'
const FOLD = 'M28 9v6a2 2 0 0 0 2 2h6z'

function Tile({ from, to, size, children }: { from: string; to: string; size: number; children: React.ReactNode }): React.JSX.Element {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="office-logo">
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

const Paper = ({ fold }: { fold: string }): React.JSX.Element => (
  <>
    <path d={PAPER} fill="#fff" />
    <path d={FOLD} fill={fold} opacity="0.35" />
  </>
)

export function PdfLogo({ size = 32 }: { size?: number }): React.JSX.Element {
  return (
    <Tile from="#f2625a" to="#c4221a" size={size}>
      <Paper fold="#c4221a" />
      <path d="M19 20.5h10M19 24h7" stroke="#e8a19c" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="10.5" y="27" width="21" height="9.5" rx="2.6" fill="#a61b14" />
      <text x="21" y="34.3" textAnchor="middle" fontFamily="Inter, Segoe UI, sans-serif" fontWeight="800" fontSize="7.4" letterSpacing="0.4" fill="#fff">
        PDF
      </text>
    </Tile>
  )
}

export function SheetsLogo({ size = 32 }: { size?: number }): React.JSX.Element {
  return (
    <Tile from="#2cc07a" to="#0b8146" size={size}>
      <Paper fold="#0b8146" />
      <rect x="18" y="20" width="14" height="14.5" rx="1.6" fill="#dff5e9" />
      <rect x="18" y="20" width="14" height="4.6" rx="1.6" fill="#9fdcbd" />
      <path d="M18 24.8h14M18 29.6h14M24 20v14.5" stroke="#0f8f50" strokeWidth="1.5" />
      <rect x="18" y="20" width="14" height="14.5" rx="1.6" fill="none" stroke="#0f8f50" strokeWidth="1.5" />
    </Tile>
  )
}

export function DocsLogo({ size = 32 }: { size?: number }): React.JSX.Element {
  return (
    <Tile from="#5b9bff" to="#1d57d1" size={size}>
      <Paper fold="#1d57d1" />
      <path d="M19 19.5h8" stroke="#1d57d1" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M19 24.5h12M19 28.5h12M19 32.5h8" stroke="#6f9cf0" strokeWidth="1.9" strokeLinecap="round" />
    </Tile>
  )
}

/** Dev Star Office: three sheets of paper (PDF, Sheets, Docs) fanned out, and Dev Star's star. */
export function OfficeLogo({ size = 32 }: { size?: number }): React.JSX.Element {
  return (
    <Tile from="#30343c" to="#0d0f13" size={size}>
      <rect x="13" y="14" width="14" height="19" rx="2.4" fill="#ef4f47" transform="rotate(-16 24 38)" />
      <rect x="21" y="14" width="14" height="19" rx="2.4" fill="#2f7cf6" transform="rotate(14 24 38)" />
      <rect x="17" y="12.5" width="14" height="19" rx="2.4" fill="#1fb36c" />
      <path d="M20 18.5h8M20 22h8M20 25.5h5" stroke="#fff" strokeOpacity="0.85" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M37 6.5q.7 3.6 4.3 4.3-3.6.7-4.3 4.3-.7-3.6-4.3-4.3 3.6-.7 4.3-4.3z" fill="#facc15" />
    </Tile>
  )
}

/** The office's sheets in one colour, for the top bar beside the other icons. */
export function OfficeGlyph({ size = 18 }: { size?: number }): React.JSX.Element {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="office-glyph">
      <defs>
        <mask id={id}>
          <rect width="24" height="24" fill="#fff" />
          <path d="M9.6 8.6h4.8M9.6 11h4.8M9.6 13.4h3" stroke="#000" strokeWidth="1.3" strokeLinecap="round" />
        </mask>
      </defs>
      <g fill="currentColor">
        <rect x="3.6" y="7" width="7.4" height="10.4" rx="1.4" opacity="0.42" transform="rotate(-16 12 20)" />
        <rect x="13" y="7" width="7.4" height="10.4" rx="1.4" opacity="0.42" transform="rotate(16 12 20)" />
        <rect x="7.8" y="5.2" width="8.4" height="11.6" rx="1.6" mask={`url(#${id})`} />
      </g>
    </svg>
  )
}

export const OFFICE_APPS: { id: OfficeApp; name: string; full: string; blurb: string; keywords: string; Logo: typeof PdfLogo }[] = [
  { id: 'pdf', name: 'PDF', full: 'Dev Star PDF', blurb: 'Merge, split, compress, convert, edit and sign', keywords: 'pdf ocr protect watermark', Logo: PdfLogo },
  { id: 'sheets', name: 'Sheets', full: 'Dev Star Sheets', blurb: 'Spreadsheets; opens Excel and CSV', keywords: 'excel xlsx csv spreadsheet table formula', Logo: SheetsLogo },
  { id: 'docs', name: 'Docs', full: 'Dev Star Docs', blurb: 'Documents; opens and saves Word', keywords: 'word docx document text letter markdown', Logo: DocsLogo }
]
