import type { ReactNode, MouseEvent } from "react"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TooltipHint } from "@/components/ui/tooltip"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export function Action({ icon: Icon, label, onClick, selected, disabled, className, id }: {
  icon: LucideIcon; label: string; onClick: (event: MouseEvent) => void; selected?: boolean; disabled?: boolean; className?: string; id?: string
}) {
  return <TooltipHint content={label}>
    <Button type="button" data-action={id} aria-label={label} aria-pressed={selected} disabled={disabled} variant={selected ? "default" : "ghost"}
      size="icon-sm" className={cn("rounded-lg pointer-coarse:size-11", !selected && "text-foreground/80", className)} onClick={onClick}>
      <Icon strokeWidth={1.75} />
    </Button>
  </TooltipHint>
}

export function Menu({ label, icon: Icon, children, compact, align = "start", disabled }: {
  label: string; icon: LucideIcon; children: ReactNode; compact?: boolean; align?: "start" | "end"; disabled?: boolean
}) {
  return <DropdownMenu>
    <DropdownMenuTrigger disabled={disabled} render={<Button size={compact ? "icon-sm" : "sm"} variant="outline" aria-label={label}
      className="gap-1.5 rounded-lg border-border/90 bg-background/95 text-xs font-medium shadow-xs pointer-coarse:min-h-11 pointer-coarse:min-w-11" />}>
      <Icon strokeWidth={1.75} />{!compact && label}
    </DropdownMenuTrigger>
    <DropdownMenuContent align={align} className="max-h-[min(70vh,32rem)] min-w-40 overflow-auto">{children}</DropdownMenuContent>
  </DropdownMenu>
}
