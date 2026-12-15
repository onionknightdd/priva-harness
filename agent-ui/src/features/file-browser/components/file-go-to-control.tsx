import * as React from "react"
import { FolderSearchIcon, XIcon } from "lucide-react"
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TooltipHint } from "@/components/ui/tooltip"
import { EASE_OUT } from "@/lib/ease"

// Keep the outgoing view available for the crossfade, but never let its
// controls compete with the new input or breadcrumbs for focus.
function AddressLayer({ children, ...props }: React.ComponentProps<typeof motion.div>) {
  const present = useIsPresent()
  return (
    <motion.div {...props} inert={!present} aria-hidden={!present}>
      {children}
    </motion.div>
  )
}

export function FileGoToControl({
  children, currentDirectory, onGoTo,
}: {
  children: React.ReactNode
  currentDirectory: string | null
  onGoTo: (path: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const trigger = React.useRef<HTMLButtonElement>(null)
  const input = React.useRef<HTMLInputElement>(null)
  const [draft, setDraft] = React.useState<string | null>(null)
  const [invalid, setInvalid] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const editing = draft !== null
  const restoreFocus = React.useRef(false)
  const [keyboard, setKeyboard] = React.useState(false)
  const reduced = useReducedMotion()
  const skipMotion = Boolean(reduced || keyboard)
  const fade = {
    initial: skipMotion ? false as const : { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: { duration: skipMotion ? 0 : 0.16, ease: EASE_OUT },
  }

  React.useLayoutEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    } else if (restoreFocus.current) {
      restoreFocus.current = false
      trigger.current?.focus()
    }
  }, [editing])

  function close(restore = true) {
    restoreFocus.current = restore
    setDraft(null)
    setInvalid(false)
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending || draft === null) return
    const path = draft.trim()
    if (!path) {
      setInvalid(true)
      return
    }
    setPending(true)
    const found = await onGoTo(path)
    setPending(false)
    if (found) close()
    else setInvalid(true)
  }

  return (
    <div
      className="relative h-8 min-w-0 flex-1"
      onKeyDownCapture={() => setKeyboard(true)}
      onPointerDownCapture={() => setKeyboard(false)}
    >
      <AnimatePresence initial={false}>
        {editing ? (
          <AddressLayer key="input" className="absolute inset-0 z-10" {...fade}>
            <form
              className="relative flex h-full min-w-0 items-center"
              onSubmit={submit}
              onBlur={(event) => {
                if (!pending && !event.currentTarget.closest("[inert]") && !event.currentTarget.contains(event.relatedTarget)) close(false)
              }}
            >
              <FolderSearchIcon className="pointer-events-none absolute left-2 z-10 size-4 text-muted-foreground" aria-hidden="true" />
              <Input
                ref={input}
                value={draft}
                readOnly={pending}
                aria-busy={pending}
                aria-label={t("fileBrowser.goTo")}
                aria-invalid={invalid || undefined}
                placeholder={t("fileBrowser.goToPlaceholder")}
                className="h-8 px-8 text-xs md:text-xs"
                onChange={(event) => {
                  setDraft(event.target.value)
                  setInvalid(false)
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === "Escape" && !pending) {
                    event.preventDefault()
                    event.stopPropagation()
                    close()
                  }
                  if (event.key === "Enter") void submit(event)
                }}
              />
              <Button type="button" variant="ghost" size="icon-xs" className="absolute right-1"
                aria-label={t("fileBrowser.closeGoTo")} disabled={pending} onClick={() => close()}>
                <XIcon />
              </Button>
              {invalid && <span role="alert" className="absolute top-full z-30 mt-1 max-w-full rounded-md border bg-popover px-2 py-1 text-xs wrap-anywhere text-destructive shadow-md">
                {t("fileBrowser.goToInvalidPath", { path: draft })}
              </span>}
            </form>
          </AddressLayer>
        ) : (
          <AddressLayer key="path" className="absolute inset-0 flex items-center gap-0.5" {...fade}>
            {children}
            <TooltipHint content={t("fileBrowser.goTo")}>
              <button
                ref={trigger}
                type="button"
                aria-label={t("fileBrowser.goTo")}
                className="group flex h-8 min-w-8 flex-1 cursor-text items-center justify-end rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setDraft(currentDirectory ?? "")}
              >
                <span className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors group-hover:bg-accent group-hover:text-foreground">
                  <FolderSearchIcon className="size-4" aria-hidden="true" />
                </span>
              </button>
            </TooltipHint>
          </AddressLayer>
        )}
      </AnimatePresence>
    </div>
  )
}
