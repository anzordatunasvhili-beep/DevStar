import { ICONS } from './icons.generated'

/** A Material Symbols icon (outlined), drawn inline; `-fill` names are the filled ones. */
export function Icon({ name, size = 18, className = '', title }: { name: string; size?: number; className?: string; title?: string }): React.JSX.Element {
  const svg = ICONS[name]
  return (
    <svg
      className={`ic ${className}`}
      width={size}
      height={size}
      viewBox="0 -960 960 960"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      fill="currentColor"
      dangerouslySetInnerHTML={{ __html: (title ? `<title>${title}</title>` : '') + (svg ?? '') }}
    />
  )
}
