import * as React from "react"
import { useDraftRoute, useDraftStore } from "@/features/drafts/draft-context"
import { UNSCOPED } from "../drafts/draft-store"
import { acknowledgeNotes, prepareNotes } from "../files/element-assist/annotation-recovery"
import type { SlashCommand } from "@/lib/api/slash-commands"
import type { MessageAttachment } from "./message-attachment"
import type { useComposerAttachments } from "./use-composer-attachments"

type Composer = { text: string; slash: SlashCommand | null; uploads: MessageAttachment[] }

export function useComposerRecovery(text: string, setText: React.Dispatch<React.SetStateAction<string>>,
  slash: SlashCommand | null, setSlash: (value: SlashCommand | null) => void,
  attachments: ReturnType<typeof useComposerAttachments>, harness: string | null) {
  const store = useDraftStore()
  const { session } = useDraftRoute()
  const scope = session === UNSCOPED ? "new:" + harness : session
  const target = React.useMemo(() => ({ scope, kind: "composer" as const, path: "" }), [scope])
  const pending = React.useRef(new Map<string, { scope: string; destination: string; text: string; files: MessageAttachment[]; notes: ReturnType<typeof prepareNotes> }>())
  const [ready, setReady] = React.useState("")
  const last = React.useRef("")
  const previous = React.useRef(scope)
  const uploads = attachments.attachments.flatMap(item => item.uploaded ? [item.uploaded] : [])
  const current = JSON.stringify({ text, slash, uploads })
  const restoreUploads = attachments.restore
  React.useLayoutEffect(() => {
    if (!store) return
    let cancelled = false
    if (previous.current !== scope) {
      setText("")
      setSlash(null)
      previous.current = scope
    }
    setReady("")
    const load = async () => {
      const saved = await store.json<Composer>(target)
      const outbox = store.getSnapshot().entries.filter(d => d.kind === "outbox" && d.scope === scope && !pending.current.has(d.path))
      const queued = await Promise.all(outbox.map(d => store.json<Composer>(d)))
      if (cancelled) return
      const drafts = [...queued, saved].filter((d): d is Composer => !!d)
      const restored = [...new Set(drafts.map(d => d.text))].join("\n\n")
      if (restored) setText(value => value && value !== restored ? [restored, value].join("\n\n") : restored)
      if (saved?.slash) setSlash(saved.slash)
      restoreUploads(drafts.flatMap(d => d.uploads))
      last.current = JSON.stringify(saved ?? { text: "", slash: null, uploads: [] })
      if (outbox.length) {
        store.save(target, { text: restored, slash: saved?.slash ?? null, uploads: drafts.flatMap(d => d.uploads) }, {}, 0)
        outbox.forEach(d => store.remove(d))
      }
      setReady(scope)
    }
    void load().catch(() => store.report("read"))
    return () => { cancelled = true }
  }, [store, scope, target, restoreUploads, setText, setSlash])
  React.useLayoutEffect(() => {
    if (!store || ready !== scope || current === last.current) return
    last.current = current
    if (text || slash || uploads.length) store.save(target, JSON.parse(current), {}, 1200)
    else store.remove(target)
  }, [store, ready, scope, target, text, slash, uploads.length, current])

  const queue = React.useCallback((runId: string, content: string, files: MessageAttachment[]) => {
    if (!store) return
    const notes = prepareNotes(store, session, content).catch(() => { store.report("read"); return [] })
    pending.current.set(runId, { scope, destination: session, text: content, files, notes })
    store.save({ scope, kind: "outbox", path: runId }, { text: content, uploads: files, slash: null }, {}, 0)
  }, [scope, session, store])
  const received = (runId: string) => {
    const command = pending.current.get(runId)
    if (!store || !command) return
    pending.current.delete(runId)
    store.remove({ scope: command.scope, kind: "outbox", path: runId })
    void command.notes.then(notes => acknowledgeNotes(store, command.destination, notes)).catch(() => store.report("read"))
  }
  const failed = React.useCallback((runId: string) => {
    const command = pending.current.get(runId)
    if (!store || !command) return
    pending.current.delete(runId)
    if (command.scope !== previous.current) return
    setText(value => value ? command.text + "\n\n" + value : command.text)
    restoreUploads(command.files)
    store.remove({ scope: command.scope, kind: "outbox", path: runId })
  }, [setText, restoreUploads, store])
  return { queue, received, failed }
}
