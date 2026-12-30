import { useEffect, useRef, useState } from 'react'
import { kv } from '../../shared/db'
import { openFiles } from '../../shared/files'
import { Icon } from '../../shared/Icon'
import { Button, IconButton, Modal, Segmented, Slider, TextInput, toast } from '../../shared/ui'
import { loadPreviewFonts } from '../engine'

/* Signatures and initials: typed in a handwriting font, drawn with the mouse or a pen, or taken
   from a photo (its paper made see-through). The ones made are kept for next time. */

export interface Signature {
  id: string
  src: string
  /** Its size in pixels, for its proportions. */
  w: number
  h: number
  initials?: boolean
}

const INK = ['#111111', '#1d3fbb', '#b3261e']
const HANDS = [
  { key: 'dancing', label: 'Dancing', css: "'Dancing Script PDF', cursive", weight: 600 },
  { key: 'vibes', label: 'Elegant', css: "'Great Vibes PDF', cursive", weight: 400 },
  { key: 'caveat', label: 'Marker', css: "'Caveat PDF', cursive", weight: 500 },
  { key: 'plain', label: 'Plain', css: "'Noto Sans PDF', sans-serif", weight: 400, italic: true }
]

export const savedSignatures = async (): Promise<Signature[]> => (await kv.get<Signature[]>('settings', 'signatures')) ?? []
const keepSignatures = (list: Signature[]): Promise<unknown> => kv.set('settings', 'signatures', list.slice(0, 12))

/** The drawn part of a canvas, cut out with a little room around it. */
function trimmed(canvas: HTMLCanvasElement, pad = 6): { src: string; w: number; h: number } | null {
  const ctx = canvas.getContext('2d')!
  const { width, height } = canvas
  const data = ctx.getImageData(0, 0, width, height).data
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  if (x1 < 0) return null
  x0 = Math.max(0, x0 - pad)
  y0 = Math.max(0, y0 - pad)
  x1 = Math.min(width - 1, x1 + pad)
  y1 = Math.min(height - 1, y1 + pad)
  const out = document.createElement('canvas')
  out.width = x1 - x0 + 1
  out.height = y1 - y0 + 1
  out.getContext('2d')!.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height)
  return { src: out.toDataURL('image/png'), w: out.width, h: out.height }
}

/** Typed: the words in a handwriting font, drawn big for a sharp result. */
function typedImage(text: string, hand: (typeof HANDS)[number], color: string): { src: string; w: number; h: number } | null {
  const size = 140
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const font = `${hand.italic ? 'italic ' : ''}${hand.weight} ${size}px ${hand.css}`
  ctx.font = font
  const w = Math.ceil(ctx.measureText(text).width) + size
  canvas.width = Math.min(4000, w)
  canvas.height = Math.round(size * 1.8)
  ctx.font = font
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.fillText(text, size / 2, canvas.height / 2)
  return trimmed(canvas, 10)
}

/** A drawing pad: smooth strokes that get thinner when the hand moves fast, like ink. */
function DrawPad({ color, onChange }: { color: string; onChange(has: boolean): void }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const strokes = useRef<{ x: number; y: number; t: number }[][]>([])
  const [, redraw] = useState(0)

  const paint = (): void => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = color
    ctx.strokeStyle = color
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const base = canvas.width / 180
    for (const s of strokes.current) {
      if (s.length === 1) {
        ctx.beginPath()
        ctx.arc(s[0].x, s[0].y, base * 0.9, 0, Math.PI * 2)
        ctx.fill()
        continue
      }
      let width = base
      for (let i = 1; i < s.length; i++) {
        const a = s[i - 1]
        const b = s[i]
        const speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, b.t - a.t)
        width = width * 0.7 + Math.max(base * 0.45, Math.min(base * 1.5, base * 1.6 - speed * base * 0.35)) * 0.3
        const m0 = i > 1 ? { x: (s[i - 2].x + a.x) / 2, y: (s[i - 2].y + a.y) / 2 } : a
        const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        ctx.lineWidth = width
        ctx.beginPath()
        ctx.moveTo(m0.x, m0.y)
        ctx.quadraticCurveTo(a.x, a.y, m1.x, m1.y)
        if (i === s.length - 1) ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }
  }
  useEffect(paint)

  const at = (e: React.PointerEvent): { x: number; y: number; t: number } => {
    const canvas = ref.current!
    const r = canvas.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height, t: e.timeStamp }
  }

  return (
    <div className="sig-pad-wrap">
      <canvas
        ref={ref}
        className="sig-pad"
        width={1080}
        height={360}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          strokes.current.push([at(e)])
          redraw((n) => n + 1)
          onChange(true)
        }}
        onPointerMove={(e) => {
          if (!e.buttons) return
          const s = strokes.current[strokes.current.length - 1]
          if (!s) return
          for (const ev of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
            const r = e.currentTarget.getBoundingClientRect()
            s.push({ x: ((ev.clientX - r.left) / r.width) * e.currentTarget.width, y: ((ev.clientY - r.top) / r.height) * e.currentTarget.height, t: ev.timeStamp })
          }
          paint()
        }}
      />
      <span className="sig-line" />
      <div className="sig-pad-tools">
        <IconButton
          icon="undo"
          label="Undo the last stroke"
          onClick={() => {
            strokes.current.pop()
            paint()
            onChange(strokes.current.length > 0)
          }}
        />
        <IconButton
          icon="delete"
          label="Clear"
          onClick={() => {
            strokes.current = []
            paint()
            onChange(false)
          }}
        />
      </div>
    </div>
  )
}

/** A photo of a signature on paper: the paper becomes see-through and the ink takes a colour. */
async function photoImage(file: Blob, threshold: number, color: string | null): Promise<{ src: string; w: number; h: number } | null> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close()
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  const ink = color ? [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)] : null
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    // Soft edge: fully clear above the threshold, fully inked well below it.
    const a = Math.max(0, Math.min(1, (threshold - lum) / 40))
    d[i + 3] = Math.round(d[i + 3] * a)
    if (ink) [d[i], d[i + 1], d[i + 2]] = ink
  }
  ctx.putImageData(img, 0, 0)
  return trimmed(canvas, 4)
}

export function SignatureModal({ initials, onClose, onPick }: { initials?: boolean; onClose(): void; onPick(s: Signature): void }): React.JSX.Element {
  const [tab, setTab] = useState<'type' | 'draw' | 'upload'>('type')
  const [text, setText] = useState('')
  const [hand, setHand] = useState(HANDS[0].key)
  const [color, setColor] = useState(INK[0])
  const [drawn, setDrawn] = useState(false)
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [threshold, setThreshold] = useState(170)
  const [recolor, setRecolor] = useState(false)
  const [keep, setKeep] = useState(true)
  const [saved, setSaved] = useState<Signature[]>([])
  const pad = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void loadPreviewFonts()
    void savedSignatures().then((list) => setSaved(list.filter((s) => !!s.initials === !!initials)))
  }, [initials])

  useEffect(() => {
    let live = true
    if (!photo) return setPhotoUrl(null)
    void photoImage(photo, threshold, recolor ? color : null).then((r) => live && setPhotoUrl(r?.src ?? null))
    return () => {
      live = false
    }
  }, [photo, threshold, recolor, color])

  const pick = async (s: Omit<Signature, 'id'>): Promise<void> => {
    const sig: Signature = { ...s, id: Math.random().toString(36).slice(2), initials }
    if (keep) {
      const all = await savedSignatures()
      if (!all.some((x) => x.src === sig.src)) await keepSignatures([sig, ...all])
    }
    onPick(sig)
  }

  const make = async (): Promise<void> => {
    let r: { src: string; w: number; h: number } | null = null
    if (tab === 'type') {
      await loadPreviewFonts()
      r = typedImage(text.trim(), HANDS.find((h) => h.key === hand)!, color)
    } else if (tab === 'draw') {
      const canvas = pad.current?.querySelector('canvas')
      if (canvas) r = trimmed(canvas, 8)
    } else if (photo) r = await photoImage(photo, threshold, recolor ? color : null)
    if (!r) return toast(tab === 'type' ? 'Type your name first.' : tab === 'draw' ? 'Sign in the box first.' : 'Choose a photo first.', 'error')
    await pick(r)
  }

  const ready = tab === 'type' ? !!text.trim() : tab === 'draw' ? drawn : !!photoUrl
  const what = initials ? 'initials' : 'signature'

  return (
    <Modal
      title={initials ? 'Your initials' : 'Your signature'}
      icon="signature"
      width={620}
      onClose={onClose}
      footer={
        <>
          <label className="check-row">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            Keep it on this computer for next time
          </label>
          <span className="spacer" />
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" icon="check" disabled={!ready} onClick={() => void make()}>
            Use this {what}
          </Button>
        </>
      }
    >
      {saved.length > 0 && (
        <div className="sig-saved">
          <div className="field-label">Saved</div>
          <div className="sig-saved-list">
            {saved.map((s) => (
              <div key={s.id} className="sig-saved-item">
                <button type="button" className="sig-saved-pick" title={`Use this ${what}`} onClick={() => onPick(s)}>
                  <img src={s.src} alt={`Saved ${what}`} />
                </button>
                <IconButton
                  icon="close"
                  size={14}
                  className="small"
                  label="Forget it"
                  onClick={async () => {
                    const all = (await savedSignatures()).filter((x) => x.id !== s.id)
                    await keepSignatures(all)
                    setSaved(all.filter((x) => !!x.initials === !!initials))
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      )}
      <Segmented
        full
        value={tab}
        onChange={(v) => setTab(v as typeof tab)}
        options={[
          { value: 'type', label: 'Type', icon: 'keyboard' },
          { value: 'draw', label: 'Draw', icon: 'draw' },
          { value: 'upload', label: 'Photo', icon: 'add_photo_alternate' }
        ]}
      />
      {tab === 'type' && (
        <div className="sig-type">
          <TextInput autoFocus placeholder={initials ? 'Your initials' : 'Your full name'} value={text} onChange={(e) => setText(e.target.value)} maxLength={60} />
          <div className="sig-hands">
            {HANDS.map((h) => (
              <button key={h.key} type="button" className={`sig-hand ${hand === h.key ? 'on' : ''}`} onClick={() => setHand(h.key)} style={{ fontFamily: h.css, fontWeight: h.weight, fontStyle: h.italic ? 'italic' : undefined, color }}>
                {text.trim() || (initials ? 'A.B.' : 'Your name')}
              </button>
            ))}
          </div>
        </div>
      )}
      {tab === 'draw' && (
        <div ref={pad}>
          <DrawPad color={color} onChange={setDrawn} />
          <p className="muted small">Sign with the mouse, a pen or a finger.</p>
        </div>
      )}
      {tab === 'upload' && (
        <div className="sig-photo">
          {photoUrl ? (
            <div className="sig-photo-view">
              <img src={photoUrl} alt="" />
            </div>
          ) : (
            <button
              type="button"
              className="sig-photo-pick"
              onClick={async () => {
                const [f] = await openFiles({ accept: ['.png', '.jpg', '.jpeg', '.webp'] })
                if (f) setPhoto(new Blob([f.bytes as BlobPart]))
              }}
            >
              <Icon name="add_photo_alternate" size={36} />
              <span>Choose a photo of your {what} on white paper</span>
            </button>
          )}
          {photo && (
            <>
              <div className="field">
                <span className="field-label">Paper removal</span>
                <Slider value={threshold} onChange={setThreshold} min={90} max={240} format={(v) => (v < 140 ? 'Strong' : v > 200 ? 'Light' : 'Normal')} />
              </div>
              <label className="check-row">
                <input type="checkbox" checked={recolor} onChange={(e) => setRecolor(e.target.checked)} />
                Ink in the colour chosen below
              </label>
              <Button small icon="refresh" onClick={() => setPhoto(null)}>
                Another photo
              </Button>
            </>
          )}
        </div>
      )}
      {(tab !== 'upload' || recolor) && (
        <div className="sig-inks">
          <span className="muted small">Ink</span>
          {INK.map((c) => (
            <button key={c} type="button" className={`sig-ink ${color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Ink ${c}`} onClick={() => setColor(c)} />
          ))}
        </div>
      )}
    </Modal>
  )
}
