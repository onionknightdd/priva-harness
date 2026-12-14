import { referenceSchema, type Reference as DesignReference } from "../creativity-3d/api"
import { parseMarkdownIntoBlocks } from "streamdown"

import { motionReferenceSchema, type Reference as MotionReference } from "../workspace/motion/api"
import type { MotionDraft } from "../workspace/workspace-motion-context"
import { fileAnnotationLabel, formatFileAnnotation, parseFileAnnotationBlock, type FileAnnotation } from "./file-annotation"

export type MessageSelection = {
  messageRole: "assistant" | "user"
  selectedText: string
}

export type MessageSelectionPart =
  | { type: "text"; text: string }
  | { type: "selection"; selection: MessageSelection }
  | { type: "file_annotation"; annotation: FileAnnotation }
  | { type: "design_selection"; project: DesignReference }
  | { type: "motion_project"; project: MotionReference }

export type MessageReference = Exclude<MessageSelectionPart, { type: "text" }>

const designPrefix = "[3D Creativity] "
export function appendDesignDraft(draft: string, item: string | DesignReference) {
  if (typeof item === "string") return draft ? draft + "\n" + item : item
  const parts = parseMessageSelections(draft)
  const existing = parts.find(part => part.type === "design_selection" &&
    part.project.projectId === item.projectId && part.project.sourceId === item.sourceId &&
    part.project.objectId === item.objectId && part.project.featureId === item.featureId)
  if (existing?.type === "design_selection") existing.project = item
  else parts.push({ type: "design_selection", project: item })
  return serializeMessageSelections(parts)
}

const motionPrefix = "[OpenMotion] "

export function appendMotionDraft(draft: string, item: MotionDraft) {
  if (typeof item === "string") return draft ? draft + "\n" + item : item
  if (Array.isArray(item)) {
    // Each comment owns a reference, even when two comments target the same frame.
    return draft + item.map(({ project, question }) => serializeMessageSelections([
      { type: "motion_project", project }, { type: "text", text: question ? "\n" + question : "" },
    ])).join("\n\n")
  }
  const parts = parseMessageSelections(draft)
  const existing = parts.find(part => part.type === "motion_project" &&
    part.project.projectId === item.projectId && part.project.directory === item.directory &&
    part.project.element?.seconds === item.element?.seconds &&
    part.project.element?.target.path === item.element?.target.path &&
    part.project.element?.target.hfId === item.element?.target.hfId &&
    part.project.element?.target.id === item.element?.target.id &&
    part.project.element?.target.className === item.element?.target.className)
  if (existing?.type === "motion_project") {
    existing.project = item
    return serializeMessageSelections(parts)
  }
  return draft + serializeMessageSelections([{ type: "motion_project", project: item }])
}

export function formatMessageSelection(selection: MessageSelection) {
  // A selected code example may itself contain Markdown fences.
  let longestFence = 0
  for (const match of selection.selectedText.matchAll(/`+/g)) longestFence = Math.max(longestFence, match[0].length)
  const fence = "`".repeat(Math.max(3, longestFence + 1))
  return `${fence}message_select_action\nmessage_role: ${selection.messageRole}\nselected_text: ${selection.selectedText}\n${fence}`
}

export function serializeMessageSelections(parts: readonly MessageSelectionPart[]) {
  return parts.map((part) => {
    switch (part.type) {
      case "text": return part.text
      case "selection": return `\n\n${formatMessageSelection(part.selection)}\n\n`
      case "file_annotation": return `\n\n${formatFileAnnotation(part.annotation)}\n\n`
      case "design_selection": return `\n\n${designPrefix}${JSON.stringify(part.project)}\n\n`
      case "motion_project": return `\n\n${motionPrefix}${JSON.stringify(motionReferenceSchema.parse(part.project))}\n\n`
    }
  }).join("")
}

function parseReferenceBlock(block: string): MessageReference | null {
  if (block.startsWith(designPrefix + "{")) {
    if (/[\r\n]/.test(block.trimEnd())) return null
    let value: unknown
    try { value = JSON.parse(block.slice(designPrefix.length)) }
    catch (error) { if (error instanceof SyntaxError) return null; throw error }
    const result = referenceSchema.safeParse(value)
    return result.success ? { type: "design_selection", project: result.data } : null
  }
  if (block.startsWith(motionPrefix + "{")) {
    if (/[\r\n]/.test(block.trimEnd())) return null
    let value: unknown
    try { value = JSON.parse(block.slice(motionPrefix.length)) }
    catch (error) { if (error instanceof SyntaxError) return null; throw error }
    const result = motionReferenceSchema.safeParse(value)
    return result.success ? { type: "motion_project", project: result.data } : null
  }
  const selection = parseSelectionBlock(block)
  if (selection) return { type: "selection", selection }
  const annotation = parseFileAnnotationBlock(block)
  return annotation ? { type: "file_annotation", annotation } : null
}

export function parseMessageSelections(content: string): MessageSelectionPart[] {
  if (!content.includes("message_select_action") && !content.includes("file_annotation") && !content.includes(motionPrefix) && !content.includes(designPrefix)) {
    return content ? [{ type: "text", text: content }] : []
  }

  const parts: MessageSelectionPart[] = []
  let pendingText = ""
  let separatorRemaining = 0
  for (const block of parseMarkdownIntoBlocks(content)) {
    const reference = parseReferenceBlock(block)
    if (reference) {
      // The serializer supplies two newlines on each side solely to delimit
      // the wire format. Extra newlines still belong to the user's text.
      pendingText = pendingText.replace(/\n{1,2}$/, "")
      if (pendingText) parts.push({ type: "text", text: pendingText })
      pendingText = ""
      parts.push(reference)
      separatorRemaining = 2
    } else {
      let text = block
      while (separatorRemaining > 0 && text.startsWith("\n")) {
        text = text.slice(1)
        separatorRemaining -= 1
      }
      if (text) separatorRemaining = 0
      pendingText += text
    }
  }
  if (pendingText) parts.push({ type: "text", text: pendingText })
  return parts
}

function parseSelectionBlock(block: string): MessageSelection | null {
  const match = /^(`{3,})message_select_action\r?\nmessage_role: (assistant|user)\r?\nselected_text: ([\s\S]*)\r?\n\1(?:\r?\n)?$/.exec(block)
  if (!match || !match[3].trim()) return null
  // Only the matching outer fence may close this block.
  if (new RegExp(`^${match[1]}[\\t ]*$`, "m").test(match[3])) return null
  return { messageRole: match[2] as MessageSelection["messageRole"], selectedText: match[3] }
}

function partDisplayText(part: MessageSelectionPart) {
  switch (part.type) {
    case "text": return part.text
    case "selection": return `"${messageSelectionPreview(part.selection.selectedText)}"`
    case "file_annotation": return fileAnnotationLabel(part.annotation)
    case "design_selection": return part.project.label
    case "motion_project": return part.project.element?.label ?? part.project.title
  }
}

export function messageSelectionDisplayText(parts: readonly MessageSelectionPart[]) {
  return parts.map(partDisplayText).join("")
}

// Plain-text surfaces have no inline nodes. Keep the project directory and
// ID out of conversation titles and the message navigator.
export function motionMessagePreview(text: string) {
  if (!text.includes(motionPrefix) && !text.includes(designPrefix)) return text
  const parts = parseMessageSelections(text)
  if (!parts.some(part => part.type === "motion_project" || part.type === "design_selection")) return text
  return parts.map(part => partDisplayText(part).trim()).filter(Boolean).join(" ")
}

const selectionCharacters = new Intl.Segmenter(undefined, { granularity: "grapheme" })

export function messageSelectionPreview(text: string) {
  const newline = text.search(/[\r\n]/)
  const firstLine = newline < 0 ? text : text.slice(0, newline)
  let preview = ""
  let length = 0
  for (const { segment } of selectionCharacters.segment(firstLine)) {
    if (length === 40) return `${preview}……`
    preview += segment
    length += 1
  }
  return newline < 0 ? preview : `${preview}……`
}
