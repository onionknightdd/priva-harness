import { useRef, useState, type ReactNode } from "react"
import { LoaderCircle, Search, X } from "lucide-react"
import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TooltipHint } from "@/components/ui/tooltip"
import { SPRING_LAYOUT } from "@/lib/ease"
import { cn } from "@/lib/utils"
import { useGitText } from "./git-ui-text"

export function GitModeTabs({ value, onChange, label, items, className, size = "default" }: {
  value: string
  onChange: (value: string) => void
  label: string
  items: { value: string; label: string; controls?: string; count?: number; icon?: ReactNode }[]
  className?: string
  size?: "default" | "sm" | "nav"
}) {
  const [keyboard, setKeyboard] = useState(false)
  const nav = size === "nav"
  return <div className={cn("min-w-0", className)} onKeyDownCapture={() => setKeyboard(true)} onPointerDownCapture={() => setKeyboard(false)}>
    <Tabs value={value} onValueChange={onChange} variant={nav ? "underline" : "segment"} transition={keyboard ? { duration: 0 } : SPRING_LAYOUT}>
      <TabsList aria-label={label} className={nav ? "flex h-10 gap-4 overflow-clip border-b-0" : cn("flex p-0.5", size === "sm" ? "h-6" : "h-7 overflow-clip rounded-lg bg-muted")}>
        {items.map((item) => <TabsTrigger key={item.value} value={item.value} aria-controls={item.controls}
          className={cn("flex py-0 text-xs font-normal", nav ? "mb-0 h-10 min-h-0 gap-1.5 px-0.5 font-medium" : size === "sm" ? "h-5 px-2 leading-none" : "h-6 px-2.5 leading-none [&_[data-tabs-label]]:text-foreground")}
          indicatorClassName={nav ? "h-0.5 rounded-full bg-git-head" : size === "sm" ? "inset-0" : "inset-0 bg-background shadow-xs"}>
          {item.icon}{item.label}
          {item.count !== undefined && <span aria-hidden="true" className="rounded-md bg-foreground/[0.07] px-1.5 text-[11px] leading-4 tabular-nums">{item.count}</span>}
        </TabsTrigger>)}
      </TabsList>
    </Tabs>
  </div>
}

export function GitSearch({ label, value, onChange, maxLength }: {
  label: string; value: string; onChange: (value: string) => void; maxLength?: number
}) {
  const text = useGitText()
  const input = useRef<HTMLInputElement>(null)
  return <div className="relative min-w-0 flex-1">
    <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
    <Input ref={input} value={value} onChange={(event) => onChange(event.target.value)} maxLength={maxLength}
      onKeyDown={(event) => { if (event.key === "Escape" && value) { event.stopPropagation(); onChange("") } }}
      aria-label={label} placeholder={label} className={cn("h-7 truncate rounded-md border-border/80 bg-background pl-7 text-xs shadow-none md:text-xs dark:bg-background/40", value && "pr-7")} />
    {value && <Button variant="ghost" size="icon-xs" className="absolute top-0.5 right-0.5 text-muted-foreground" aria-label={text.clearSearch} onClick={() => { onChange(""); input.current?.focus() }}><X /></Button>}
  </div>
}

export function GitStats({ additions, deletions }: { additions: number | null; deletions: number | null }) {
  const text = useGitText()
  if (additions === null && deletions === null) return null
  return <span className="inline-flex shrink-0 items-center gap-2 font-mono text-xs font-medium tabular-nums brightness-75 dark:brightness-100">
    {additions !== null && <span className="text-status-success" title={text.additions}>+{additions}</span>}
    {deletions !== null && <span className="text-status-error" title={text.deletions}>−{deletions}</span>}
  </span>
}

export function GitIconButton({ label, onClick, disabled, busy, children, className }: {
  label: string; onClick: () => void; disabled?: boolean; busy?: boolean; children: ReactNode; className?: string
}) {
  return <TooltipHint content={label}>
    <Button type="button" variant="ghost" size="icon-xs" aria-label={label} onClick={onClick} disabled={disabled} className={cn("[&_svg]:size-4", className)}>
      {busy ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> : children}
    </Button>
  </TooltipHint>
}

export function GitNotice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? "alert" : "status"} className={cn("m-0 break-words px-3 py-2 text-xs leading-relaxed", error ? "text-destructive" : "text-muted-foreground")}>{children}</p>
}

export function GitEmpty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="flex min-h-28 flex-col items-center justify-center gap-2 px-5 py-7 text-center text-xs text-muted-foreground">
    <span className="mb-1 [&_svg]:size-6 [&_svg]:stroke-[1.5]" aria-hidden="true">{icon}</span>
    <p className="font-medium text-foreground">{title}</p>
    {children && <div className="max-w-64 leading-relaxed">{children}</div>}
  </div>
}
