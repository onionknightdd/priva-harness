import * as React from "react"
import { ChevronRightIcon, FolderIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipHint } from "@/components/ui/tooltip"
import { collapsePanel } from "@/lib/surfaces"
import { cn } from "@/lib/utils"

// BeUI puts className on the wrapper. Saving stays disabled without dimming the thumb button.
export const savingSwitchClass = "[&>button]:disabled:cursor-auto [&>button]:disabled:opacity-100"

export function ResourceLoading() {
  const { t } = useTranslation()
  return <div role="status" aria-label={t("resources.loading")} className="space-y-3 p-5"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-1/2" /><Skeleton className="h-24 w-full" /></div>
}

export function ResourceEmpty({ text, compact = false }: { text: string; compact?: boolean }) {
  return <div className={cn("flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground", compact && "py-10 text-xs")}><FolderIcon aria-hidden className="size-7 stroke-1" /><p>{text}</p></div>
}

export function ResourceErrorState({ message, retry }: { message: string; retry?: () => void }) {
  const { t } = useTranslation()
  return <div role="alert" className="space-y-3 p-4 text-sm"><p className="break-words text-destructive">{message}</p>{retry && <Button variant="outline" size="sm" onClick={retry}>{t("resources.retry")}</Button>}</div>
}

export function ResourceSection({ title, prefix, path, children, defaultOpen = false, forceOpen = false }: {
  title: string; prefix?: string; path?: string; children: React.ReactNode; defaultOpen?: boolean; forceOpen?: boolean
}) {
  const id = React.useId()
  const [open, setOpen] = React.useState(defaultOpen)
  const [visited, setVisited] = React.useState(defaultOpen || forceOpen)
  const [keyboard, setKeyboard] = React.useState(false)
  const expanded = forceOpen || open
  React.useEffect(() => { if (forceOpen) setVisited(true) }, [forceOpen])
  const heading = <>
    <span className="flex min-w-0 items-center gap-1">
      {prefix && <><span className="shrink-0">{prefix}</span><span aria-hidden className="size-0.75 shrink-0 rounded-full bg-current" /></>}
      <span className="truncate">{title}</span>
    </span>
    <ChevronRightIcon aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none", keyboard && "transition-none", expanded && "rotate-90")} />
    <Separator className="min-w-0 flex-1 data-horizontal:w-auto" aria-hidden />
  </>
  const label = prefix ? `${prefix} ${title}` : title
  return <section aria-labelledby={id} className="mb-5">
    <Collapsible open={expanded} onOpenChange={(next) => { setOpen(next); if (next) setVisited(true) }}>
      <h2 id={id}>
        <TooltipHint content={path}>
          <CollapsibleTrigger onKeyDown={() => setKeyboard(true)} onPointerDown={() => setKeyboard(false)} className="ring-inset flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={label}>
            {heading}
          </CollapsibleTrigger>
        </TooltipHint>
      </h2>
      <CollapsibleContent keepMounted className={cn(collapsePanel, keyboard && "transition-none")}>{(visited || expanded) && <div className="flex flex-col gap-0.5">{children}</div>}</CollapsibleContent>
    </Collapsible>
  </section>
}
