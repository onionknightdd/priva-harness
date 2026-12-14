import { QiRectangleTerminalAi } from "qingicon-react"
import { useId } from "react"

// Center the Qingicon strokes (x 2.75–22.25, y 2.75–20.25) inside the shared square.
const terminalViewBox = "2.75 1.75 19.5 19.5"
const screenPath = "M6 7H14L18 11V17H6Z"

export function BashToolIcon({ active, className }: { active: boolean; className: string }) {
  const id = useId()
  if (!active) return <QiRectangleTerminalAi aria-hidden viewBox={terminalViewBox} className={className} />

  return (
    <svg aria-hidden viewBox={terminalViewBox} className={className} fill="none">
      <defs>
        <clipPath id={`${id}-frame`}><path clipRule="evenodd" d={`M0 0H24V24H0Z ${screenPath}`} /></clipPath>
        <clipPath id={`${id}-screen`}><path d={screenPath} /></clipPath>
      </defs>
      <QiRectangleTerminalAi clipPath={`url(#${id}-frame)`} />
      <g clipPath={`url(#${id}-screen)`} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <g className="animate-bash-scroll inert:animate-none motion-reduce:animate-none">
          <path d="M8 9l3 3-3 3" />
          <path className="animate-bash-cursor inert:animate-none motion-reduce:animate-none" d="M12.5 15h4" />
          <path d="M10.5 18.5h3M7.5 22h8M7.5 25.5h8M7.5 29h8" />
          <path d="M8 35l3 3-3 3M12.5 41h4" />
        </g>
      </g>
    </svg>
  )
}
