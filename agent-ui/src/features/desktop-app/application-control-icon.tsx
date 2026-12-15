import { CastIcon, type LucideProps } from "lucide-react"
import { forwardRef } from "react"
import { cn } from "@/lib/utils"

export const ApplicationControlIcon = forwardRef<SVGSVGElement, LucideProps>(function ApplicationControlIcon(
  { size = 16, className, ...props }, ref,
) {
  return (
    <CastIcon
      aria-hidden="true"
      size={size}
      strokeWidth={2.25}
      {...props}
      ref={ref}
      stroke="var(--streaming-screen)"
      className={cn(
        "[&>path+path]:stroke-(--streaming-signal) [&>line]:stroke-(--streaming-source) [&>line]:stroke-3",
        className,
      )}
    />
  )
})
