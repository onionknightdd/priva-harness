import { MonitorDotIcon, type LucideProps } from "lucide-react"
import { cn } from "@/lib/utils"

export function ComputerUseIcon({ className, children }: Pick<LucideProps, "className" | "children">) {
  return (
    <MonitorDotIcon
      aria-hidden="true"
      size={16}
      strokeWidth={2.25}
      stroke="var(--computer-use-stand)"
      className={cn(
        // Lucide draws the screen between the two paths of the stand.
        "overflow-visible [&>path:nth-of-type(2)]:stroke-(--computer-use-screen)",
        "[&>circle]:stroke-(--computer-use-dot) [&>circle]:stroke-1 [&>circle:first-of-type]:fill-(--computer-use-dot)",
        className,
      )}
    >
      {children}
    </MonitorDotIcon>
  )
}
