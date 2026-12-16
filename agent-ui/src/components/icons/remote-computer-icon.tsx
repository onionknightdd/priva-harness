import { MonitorCloudIcon, type LucideProps } from "lucide-react"
import { useId, type CSSProperties } from "react"

import { useMotionPreference } from "@/hooks/use-motion-preference"
import { cn } from "@/lib/utils"
import "./remote-computer-icon.css"

type RemoteComputerIconProps = Pick<LucideProps, "className" | "size">

export function RemoteComputerIcon({ className, size = 16 }: RemoteComputerIconProps) {
  const id = useId()
  return (
    <MonitorCloudIcon
      data-icon="remote computer"
      aria-hidden="true"
      size={size}
      className={className}
      strokeWidth={2.25}
      stroke={`url(#${id}-screen)`}
      style={{ "--remote-computer-cloud": `url(#${id}-cloud)` } as CSSProperties}
    >
      <defs>
        <linearGradient id={`${id}-screen`} x1="0" y1="0" x2="1" y2=".7">
          <stop stopColor="var(--remote-computer-screen-start)" />
          <stop offset="1" stopColor="var(--remote-computer-screen-end)" />
        </linearGradient>
        <linearGradient id={`${id}-cloud`} x1=".18" y1="0" x2=".8" y2="1">
          <stop stopColor="var(--remote-computer-cloud-start)" />
          <stop offset="1" stopColor="var(--remote-computer-cloud-end)" />
        </linearGradient>
      </defs>
    </MonitorCloudIcon>
  )
}

export function AnimatedRemoteComputerIcon({ className, size }: RemoteComputerIconProps) {
  const reduce = useMotionPreference()
  return <RemoteComputerIcon size={size} className={cn(!reduce && "remote-computer-float", className)} />
}
