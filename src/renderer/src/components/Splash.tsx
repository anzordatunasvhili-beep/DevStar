import { useEffect, useState } from 'react'
import { MARK } from '../logoMark'

const DURATION = 2000 // ms, matches the CSS timeline below .splash
const TRAVEL = 230 // how far down the beam the star starts, in mark units

/**
 * Launch animation. The D appears whole, a star shoots up the beam's path to the top
 * right, the D splits open along the beam as it passes, the star twinkles, then the
 * splash fades into the browser. A click or key press skips it. With reduced motion it is skipped entirely.
 */
export function Splash(): React.JSX.Element | null {
  const [state, setState] = useState<'playing' | 'leaving' | 'done'>(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'done' : 'playing'
  )

  // Replays on a 'sonico-splash' window event (used by development checks).
  const [run, setRun] = useState(0)
  useEffect(() => {
    const replay = (): void => {
      setRun((n) => n + 1)
      setState('playing')
    }
    window.addEventListener('sonico-splash', replay)
    return () => window.removeEventListener('sonico-splash', replay)
  }, [])

  useEffect(() => {
    if (state === 'done') return
    const t = window.setTimeout(() => setState('done'), state === 'leaving' ? 260 : DURATION)
    return () => window.clearTimeout(t)
  }, [state, run])

  useEffect(() => {
    if (state !== 'playing') return
    const skip = (): void => setState('leaving')
    window.addEventListener('keydown', skip, true)
    return () => window.removeEventListener('keydown', skip, true)
  }, [state])

  if (state === 'done') return null
  const { apex, dir } = MARK
  const vars = {
    '--apex': `${apex.x}px ${apex.y}px`,
    '--close-upper': `${MARK.closeUpper}deg`,
    '--close-lower': `${MARK.closeLower}deg`,
    '--from-x': `${dir.x * TRAVEL}px`,
    '--from-y': `${dir.y * TRAVEL}px`
  } as React.CSSProperties

  return (
    <div key={run} className={`splash ${state === 'leaving' ? 'leaving' : ''}`} onMouseDown={() => setState('leaving')} aria-hidden="true">
      <div className="splash-inner">
        <svg className="splash-mark" viewBox="0 0 256 256" style={vars}>
          <defs>
            <linearGradient
              id="splash-beam"
              gradientUnits="userSpaceOnUse"
              x1={apex.x}
              y1={apex.y}
              x2={apex.x + dir.x * 300}
              y2={apex.y + dir.y * 300}
            >
              <stop offset="0" stopColor="var(--ink)" stopOpacity="0.55" />
              <stop offset="1" stopColor="var(--ink)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path className="splash-beam" d={MARK.beam} fill="url(#splash-beam)" />
          <g fill="var(--ink)">
            <path className="splash-piece upper" d={MARK.upper} />
            <path className="splash-piece lower" d={MARK.lower} />
            <g className="splash-star-path">
              <path className="splash-star" d={MARK.star} />
            </g>
          </g>
        </svg>
        <div className="splash-name">Dev Star</div>
      </div>
    </div>
  )
}
