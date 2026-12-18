import { safeEndpoint, useRecordDraft } from "@/features/drafts/use-record-draft"
import * as React from "react"
import { PlayIcon, UploadIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import FileUploadDropzone1 from "@/components/file-upload-dropzone-1"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { errorMessage, jsonRequest, resourceRequest, type McpCapabilities, type McpDetail, type ResourceKind, type ResourceQuery, type SkillDetail } from "./resource-api"
import { MAX_SKILL_ARCHIVE_BYTES, SKILL_ARCHIVE_ACCEPT, validateSkillArchive } from "./skill-upload"
import { ResourceCombobox } from "./resource-combobox"
import { McpHeaderFields } from "./mcp-header-fields"
import { mcpHeaderRows, mcpHeaders } from "./mcp-headers"
import { McpProbeResult } from "./mcp-probe-result"
import { ResourceScopeField } from "./resource-scope-field"

type FormProps = {
  query: ResourceQuery; projects: string[]; open: boolean; onOpenChange: (open: boolean) => void
  onSaved: (id: string, cwd?: string) => void
}

const MCP_TRANSPORTS = [{ value: "http", label: "HTTP" }, { value: "sse", label: "SSE" }, { value: "stdio", label: "stdio" }]

export function ResourceCreateDialog({ kind, ...props }: FormProps & { kind: ResourceKind }) {
  // Mount fresh forms on open so closing a draft does not silently reuse stale source or provider state.
  if (!props.open) return null
  return kind === "skills" ? <SkillUpload {...props} /> : <McpEditor {...props} />
}

function SkillUpload({ query, projects, open, onOpenChange, onSaved }: FormProps) {
  const { t } = useTranslation()
  const [scopeTarget, setScopeTarget] = React.useState("global")
  const [customDirectory, setCustomDirectory] = React.useState(query.cwd ?? "")
  const scope = scopeTarget === "global" ? "global" : "project"
  const cwd = scopeTarget === "custom-project" ? customDirectory : scopeTarget
  const [files, setFiles] = React.useState<File[]>([])
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const errorId = React.useId()
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError(null)
    const file = files[0]
    if (!file) { setError(t("resources.fileRequired")); return }
    setBusy(true)
    try {
      const body = new FormData(); body.set("file", file)
      const context = scope === "project" ? { ...query, cwd } : { harness: query.harness }
      const uploaded = await resourceRequest<SkillDetail>("skills/upload", context, { method: "POST", body }, { scope })
      onOpenChange(false); onSaved(uploaded.id, scope === "project" ? cwd : undefined)
    } catch (reason) { setError(errorMessage(reason)) } finally { setBusy(false) }
  }
  return <Dialog open={open} onOpenChange={(value) => { if (!busy) onOpenChange(value) }}><DialogContent>
    <DialogHeader><DialogTitle>{t("resources.upload")}</DialogTitle><DialogDescription className="text-xs text-muted-foreground">{t("resources.archiveHint")}</DialogDescription></DialogHeader>
    <form onSubmit={(event) => void submit(event)} className="space-y-5">
      <ResourceScopeField target={scopeTarget} customDirectory={customDirectory} projects={projects} onTargetChange={setScopeTarget} onDirectoryChange={setCustomDirectory} disabled={busy} />
      <FileUploadDropzone1
        value={files} onValueChange={setFiles} accept={SKILL_ARCHIVE_ACCEPT} maxFiles={1} maxSize={MAX_SKILL_ARCHIVE_BYTES}
        disabled={busy} multiple={false} label={t("resources.archive")} invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
        onClickCapture={() => setError(null)} onDropCapture={() => setError(null)}
        onFileValidate={(file) => { const key = validateSkillArchive(file); return key ? t(key) : undefined }}
        onFileReject={(file) => setError(t(validateSkillArchive(file) ?? "resources.archiveSingle"))}
        labels={{ title: t("resources.archiveDrop"), description: t("resources.archiveLimit"), browse: t("resources.archiveBrowse"), remove: t("resources.archiveRemove") }}
      />
      {error && <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("resources.cancel")}</Button><Button type="submit" disabled={busy || files.length === 0}><UploadIcon />{t(busy ? "resources.saving" : "resources.upload")}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}

export function McpEditor(props: FormProps & { detail?: McpDetail }) {
  if (!props.open) return null
  return <McpEditorForm {...props} />
}

function McpEditorForm({ query, projects, detail, open, onOpenChange, onSaved }: FormProps & { detail?: McpDetail }) {
  const { t } = useTranslation()
  const [initial, setInitial] = React.useState<Record<string, unknown>>(detail?.definition ?? {})
  const [scopeTarget, setScopeTarget] = React.useState("global")
  const [customDirectory, setCustomDirectory] = React.useState(query.cwd ?? "")
  const scope = scopeTarget === "global" ? "global" : "project"
  const cwd = scopeTarget === "custom-project" ? customDirectory : scopeTarget
  const [name, setName] = React.useState(detail?.name ?? "")
  const [transport, setTransport] = React.useState(initial.command ? "stdio" : (initial.type === "sse" || initial.httpTransport === "sse") ? "sse" : "http")
  const [url, setUrl] = React.useState(typeof initial.url === "string" ? initial.url : "")
  const [command, setCommand] = React.useState(typeof initial.command === "string" ? initial.command : "")
  const [args, setArgs] = React.useState(JSON.stringify(initial.args ?? []))
  const [headers, setHeaders] = React.useState(() => mcpHeaderRows(initial.headers) ?? [])
  const [env, setEnv] = React.useState(JSON.stringify(initial.env ?? {}, null, 2))
  const [advanced, setAdvanced] = React.useState(Boolean(detail && ((!initial.command && !initial.url) || mcpHeaderRows(initial.headers) === null)))
  const [raw, setRaw] = React.useState(JSON.stringify(initial, null, 2))
  // Deliberately exclude credentials, environment, free-form arguments and raw JSON.
  type SafeFields = { name: string; command?: string; url?: string; transport: typeof transport; scopeTarget: string; customDirectory: string }
  const recovery = useRecordDraft<SafeFields>("mcp", JSON.stringify([query.harness, query.cwd, detail?.id]),
    value => {
      if (!detail) setName(value.name)
      if (value.command !== undefined) setCommand(value.command)
      if (value.url !== undefined) setUrl(value.url)
      setTransport(value.transport)
      setScopeTarget(value.scopeTarget)
      setCustomDirectory(value.customDirectory)
    }, { scope: "resources" })
  const remember = (patch: Partial<SafeFields>) => {
    const next = { name, command, url, transport, scopeTarget, customDirectory, ...patch }
    recovery.save({ ...next, url: safeEndpoint(next.url), command: /^[\w./-]*$/.test(next.command) ? next.command : undefined })
  }
  const [busy, setBusy] = React.useState<"save" | "test" | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [testResult, setTestResult] = React.useState<McpCapabilities | null>(null)
  const testVersion = React.useRef(0)
  const clearTestResult = () => { testVersion.current += 1; setTestResult(null) }
  const object = (text: string): Record<string, unknown> => {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(t("resources.invalidObject"))
    return parsed as Record<string, unknown>
  }
  const definition = () => {
    if (advanced) return object(raw)
    const value = Object.fromEntries(Object.entries(initial).filter(([key]) => !["command", "args", "url", "type", "headers", "env"].includes(key)))
    if (transport === "stdio") {
      const parsed: unknown = JSON.parse(args)
      if (!Array.isArray(parsed) || parsed.some((arg) => typeof arg !== "string")) throw new Error(t("resources.invalidArray"))
      return { ...value, command, args: parsed, env: object(env) }
    }
    const result = mcpHeaders(headers)
    if (result.error) throw new Error(t(result.error))
    return { ...value, type: transport, url, headers: result.headers }
  }
  const context: ResourceQuery = detail ? query : scope === "project" ? { ...query, cwd } : { harness: query.harness }
  const submit = async (mode: "save" | "test") => {
    setBusy(mode); setError(null); clearTestResult()
    const version = testVersion.current
    try {
      const config = definition()
      if (mode === "test") {
        const result = await resourceRequest<McpCapabilities>("mcp/validate", context, jsonRequest("POST", { definition: config }))
        if (version === testVersion.current) setTestResult(result)
      } else {
        const saved = detail ? await resourceRequest<McpDetail>(`mcp/${detail.id}`, query, jsonRequest("PATCH", { definition: config })) : await resourceRequest<McpDetail>("mcp", context, jsonRequest("POST", { name, definition: config, scope }))
        recovery.clear()
        onOpenChange(false); onSaved(saved.id, context.cwd)
      }
    } catch (reason) { if (version === testVersion.current) setError(errorMessage(reason)) } finally { setBusy(null) }
  }
  const toggleAdvanced = (next: boolean) => {
    try {
      if (next) setRaw(JSON.stringify(definition(), null, 2))
      else {
        const config = object(raw)
        if (!config.command && !config.url) throw new Error(t("resources.formUnavailable"))
        const nextHeaders = mcpHeaderRows(config.headers)
        if (nextHeaders === null) throw new Error(t("resources.invalidHeaders"))
        setInitial(config)
        setTransport(config.command ? "stdio" : (config.type === "sse" || config.httpTransport === "sse") ? "sse" : "http")
        setCommand(typeof config.command === "string" ? config.command : "")
        setUrl(typeof config.url === "string" ? config.url : "")
        setArgs(JSON.stringify(config.args ?? []))
        setHeaders(nextHeaders)
        setEnv(JSON.stringify(config.env ?? {}, null, 2))
      }
      setAdvanced(next); setError(null); clearTestResult()
    } catch (reason) { setError(errorMessage(reason)) }
  }
  return <Dialog open={open} onOpenChange={(value) => { if (!busy) onOpenChange(value) }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>{t(detail ? "resources.edit" : "resources.add")}</DialogTitle><DialogDescription>{t("resources.nextTurn")}</DialogDescription></DialogHeader>
    <form className="space-y-4" onChange={clearTestResult} onSubmit={(event) => { event.preventDefault(); void submit("save") }}>
      {!detail && <ResourceScopeField target={scopeTarget} customDirectory={customDirectory} projects={projects} disabled={Boolean(busy)} onTargetChange={(value) => { setScopeTarget(value); remember({ scopeTarget: value }); clearTestResult() }} onDirectoryChange={(value) => { setCustomDirectory(value); remember({ customDirectory: value }); clearTestResult() }} />}
      <div className="grid gap-4 sm:grid-cols-2"><FormField label={t("resources.name")}><Input value={name} onChange={(event) => { setName(event.target.value); remember({ name: event.target.value }) }} required disabled={Boolean(detail)} autoComplete="off" /></FormField>
        <FormField label={t("resources.transport")}><ResourceCombobox value={transport} disabled={advanced || Boolean(busy)} onValueChange={(value) => { setTransport(value); remember({ transport: value }); clearTestResult() }} options={query.harness === "pi" ? MCP_TRANSPORTS.filter((item) => item.value !== "sse") : MCP_TRANSPORTS} /></FormField></div>
      {!advanced && (transport === "stdio" ? <>
        <FormField label={t("resources.command")}><Input value={command} onChange={(event) => { setCommand(event.target.value); remember({ command: event.target.value }) }} placeholder="npx" required autoComplete="off" /></FormField>
        <FormField label={t("resources.commandArgs")}><Input className="font-mono text-xs" value={args} onChange={(event) => setArgs(event.target.value)} spellCheck={false} /></FormField>
        <FormField label={t("resources.env")}><Textarea className="font-mono text-xs" value={env} onChange={(event) => setEnv(event.target.value)} spellCheck={false} /></FormField>
      </> : <><FormField label={t("resources.url")}><Input value={url} onChange={(event) => { setUrl(event.target.value); remember({ url: event.target.value }) }} placeholder="https://example.com/mcp" required autoComplete="off" /></FormField><McpHeaderFields rows={headers} onChange={(rows) => { setHeaders(rows); clearTestResult() }} disabled={Boolean(busy)} /></>)}
      <Button type="button" variant="ghost" size="sm" onClick={() => toggleAdvanced(!advanced)} aria-pressed={advanced}>{advanced ? t("resources.configuration") : t("resources.advanced")}</Button>
      {advanced && <FormField label={t("resources.advanced")}><Textarea value={raw} onChange={(event) => setRaw(event.target.value)} className="min-h-60 font-mono text-xs" spellCheck={false} /></FormField>}
      <p className="text-xs text-muted-foreground">{t("resources.advancedHint")}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}{testResult && <McpProbeResult capabilities={testResult} />}
      <DialogFooter><Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void submit("test")}><PlayIcon />{t(busy === "test" ? "resources.testing" : "resources.test")}</Button><Button type="button" variant="ghost" disabled={Boolean(busy)} onClick={() => onOpenChange(false)}>{t("resources.cancel")}</Button><Button type="submit" disabled={Boolean(busy)}>{t(busy === "save" ? "resources.saving" : "resources.save")}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}

function FormField({ label, children }: { label: string; children: React.ReactElement<{ id?: string; "aria-label"?: string }> }) {
  const id = React.useId()
  return <div className="space-y-2"><Label htmlFor={id}>{label}</Label>{React.cloneElement(children, { id, "aria-label": label })}</div>
}
