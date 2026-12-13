import { useId } from "react"

export function MotionProjectIcon({ className = "size-full" }: { className?: string }) {
  const gradient = useId()
  return (
    <svg aria-hidden="true" data-slot="motion-project-icon" viewBox="0 0 24 24" className={className}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop className="text-sky-400" stopColor="currentColor" />
          <stop offset=".48" className="text-indigo-500" stopColor="currentColor" />
          <stop offset="1" className="text-violet-600" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <path fill={`url(#${gradient})`} d="M2 9.5h18.5A1.5 1.5 0 0 1 22 11v7.5a3.5 3.5 0 0 1-3.5 3.5h-13A3.5 3.5 0 0 1 2 18.5Z" />
      <path className="fill-white" d="M10 13.1a.8.8 0 0 1 1.2-.7l4.3 2.6a.85.85 0 0 1 0 1.5l-4.3 2.6a.8.8 0 0 1-1.2-.7Z" />
      <g transform="rotate(-13 2 9.5)">
        <path className="fill-sky-500" d="M2 9.5V8a3 3 0 0 1 3-3h3.5L6 9.5Z" />
        <path className="fill-teal-400" d="M8.3 5h5L10.8 9.5h-5Z" />
        <path className="fill-amber-400" d="M13.1 5h5l-2.5 4.5h-5Z" />
        <path className="fill-rose-500" d="M17.9 5H20a2 2 0 0 1 2 2v2.5h-6.6Z" />
      </g>
    </svg>
  )
}
