import { BoxDashedIcon, type LucideProps } from "lucide-react"
import { forwardRef, useId } from "react"

export const CreativityIcon = forwardRef<SVGSVGElement, LucideProps>(function CreativityIcon(
  { size = 16, ...props }, ref,
) {
  const id = useId()
  return (
    <BoxDashedIcon
      aria-hidden="true"
      {...props}
      ref={ref}
      size={size}
      strokeWidth={Number(size) > 22 ? 1.85 : 2.25}
      stroke={`url(#${id})`}
    >
      <defs>
        {/* Place the color changes in the gaps between the three groups of dashes. */}
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="24" y1="0" y2="0">
          <stop offset="33.33%" stopColor="var(--creativity-left)" />
          <stop offset="33.33%" stopColor="var(--creativity-center)" />
          <stop offset="66.67%" stopColor="var(--creativity-center)" />
          <stop offset="66.67%" stopColor="var(--creativity-right)" />
        </linearGradient>
      </defs>
    </BoxDashedIcon>
  )
})
