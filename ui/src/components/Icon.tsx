interface IconProps {
  name: string
  size?: number
  className?: string
  /** The filled version of the icon (a set star, a playing speaker). */
  fill?: boolean
}

/** A Google Material Symbols (Outlined) icon. */
export function Icon({ name, size = 18, className, fill }: IconProps): React.JSX.Element {
  return (
    <span className={`material-symbols-outlined icon ${fill ? 'icon-fill' : ''} ${className ?? ''}`} style={{ fontSize: size }} aria-hidden="true">
      {name}
    </span>
  )
}
