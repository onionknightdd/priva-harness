import type { DraftTarget } from "./draft-store"

export async function downloadDraft(target: DraftTarget, body: Blob) {
  const name = target.path.split("/").pop() || target.kind
  const office = target.kind === "office"
  let file = body
  if (office) {
    const { unpackOfficeDraft } = await import("../files/preview/renderers/office-recovery")
    file = (await unpackOfficeDraft(body, name)).blob
  }
  const link = document.createElement("a")
  link.href = URL.createObjectURL(file)
  link.download = name + (office ? "" : ".json")
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
