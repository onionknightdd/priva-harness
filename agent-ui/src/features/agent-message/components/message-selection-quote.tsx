import { Badge } from "@/components/ui/badge"
import { MessageCircleCodeIcon, XIcon } from "lucide-react"

import { CreativityIcon } from "@/features/creativity-3d/creativity-icon"
import { focusRing } from "@/lib/surfaces"
import { cn } from "@/lib/utils"
import { TooltipHint } from "@/components/ui/tooltip"

import { messageSelectionPreview, parseMessageSelections, type MessageReference, type MessageSelection } from "../message-select-action"
import { FileAnnotationReference } from "./file-annotation-reference"
import { MotionProjectBadge } from "./motion-project-badge"

export function MessageSelectionQuote({ selection, onRemove, removeLabel }: {
  selection: MessageSelection
  onRemove?: () => void
  removeLabel?: string
}) {
  return (
    <TooltipHint content={<span className="whitespace-pre-wrap">{selection.selectedText}</span>}>
      <span data-message-selection-quote data-message-role={selection.messageRole} className="group/selection-quote inline cursor-pointer whitespace-pre-wrap break-words text-sky-700 dark:text-sky-400">
        {onRemove ? (
          <button
            type="button"
            aria-label={removeLabel}
            className={cn("relative mr-1 inline-block size-[1em] cursor-pointer rounded-xs align-[-0.125em]", focusRing)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => { event.stopPropagation(); onRemove() }}
          >
            <MessageCircleCodeIcon aria-hidden="true" className="absolute inset-0 size-full transition-opacity duration-120 group-hover/selection-quote:opacity-0 group-focus-within/selection-quote:opacity-0 motion-reduce:transition-none [@media(hover:none)]:opacity-0" />
            <XIcon aria-hidden="true" className="absolute inset-0 size-full opacity-0 transition-opacity duration-120 group-hover/selection-quote:opacity-100 group-focus-within/selection-quote:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100" />
          </button>
        ) : (
          <MessageCircleCodeIcon aria-hidden="true" className="mr-1 inline-block size-[1em] align-[-0.125em]" />
        )}
        <span>{`"${messageSelectionPreview(selection.selectedText)}"`}</span>
      </span>
    </TooltipHint>
  )
}

export function MessageReferenceView({ part, onRemove, removeLabel }: {
  part: MessageReference
  onRemove?: () => void
  removeLabel?: string
}) {
  switch (part.type) {
    case "design_selection": return <TooltipHint content={part.project.title + " · v" + part.project.revision + " / " + part.project.label}>
      <Badge variant="outline" className={cn("mx-0.5 max-w-full gap-1.5 rounded-lg bg-muted/50 align-middle text-sm leading-5", onRemove ? "h-7" : "h-6")} data-design-selection="">
        <CreativityIcon className="size-4 shrink-0" /><span className="min-w-0 truncate">{part.project.label}</span>
        {onRemove && <button type="button" aria-label={removeLabel} className={cn(focusRing, "-mr-1 grid size-6 place-items-center rounded-md text-muted-foreground hover:text-foreground")}
          onMouseDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); onRemove() }}><XIcon className="size-3.5" /></button>}
      </Badge>
    </TooltipHint>
    case "motion_project": return <MotionProjectBadge project={part.project} onRemove={onRemove} />
    case "file_annotation": return <FileAnnotationReference annotation={part.annotation} onRemove={onRemove} removeLabel={removeLabel} />
    case "selection": return <MessageSelectionQuote selection={part.selection} onRemove={onRemove} removeLabel={removeLabel} />
  }
}

export function MessageSelectionContent({ content }: { content: string }) {
  return parseMessageSelections(content).map((part, index) => part.type === "text"
    ? part.text
    : <MessageReferenceView key={index} part={part} />)
}
