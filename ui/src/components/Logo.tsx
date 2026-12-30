import { MARK } from '../logoMark'

/** The Dev Star mark: a D split by a beam that starts at a star (same drawing as resources/icon.svg), in the theme's ink. */
export function Logo({ size = 28 }: { size?: number }): React.JSX.Element {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 256 256" aria-hidden="true">
      <g fill="var(--ink)">
        <path d={MARK.upper} />
        <path d={MARK.lower} />
        <path d={MARK.star} />
      </g>
    </svg>
  )
}
