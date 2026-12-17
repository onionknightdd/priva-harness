import * as React from "react"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { ThemeProvider } from "next-themes"
import i18n from "../../../src/i18n"
import "../../../src/index.css"
import App from "../../../src/App"
import { fillComposerInput } from "../../helpers/composer-input"
import { installProjectDirectoryFixtures } from "./project-directory-fixtures"

const options = new URLSearchParams(location.search)
const language = options.has("zh") ? "zh-CN" : "en"
await i18n.changeLanguage(language)
const t = (key: string) => String(i18n.t(key))
const host = document.querySelector<HTMLDivElement>("#root")!
const root = createRoot(host)
const renderApp = () => root.render(<React.StrictMode><ThemeProvider attribute="class" forcedTheme={options.has("dark") ? "dark" : "light"}><App /></ThemeProvider></React.StrictMode>)

async function runChecks() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const results = document.querySelector<HTMLPreElement>("#results")!
  const fixtures = installProjectDirectoryFixtures()
  const passed: string[] = []
  const check = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name)
    passed.push(name)
    results.textContent = passed.map((entry) => `PASS ${entry}`).join("\n")
  }
  const settle = async () => {
    for (let frame = 0; frame < 6; frame++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
  }
  const button = (name: string, parent: ParentNode = document) => {
    const element = [...parent.querySelectorAll<HTMLButtonElement>("button")].find((item) => (item.getAttribute("aria-label") || item.textContent?.trim()) === name && !item.closest('[aria-hidden="true"]'))
    if (!element) throw new Error(`Missing button: ${name}`)
    return element
  }
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
  const pathInput = () => document.querySelector<HTMLInputElement>(`input[aria-label="${t("directoryPicker.path")}"]`)!
  const click = async (element: HTMLElement) => { await act(async () => { element.focus(); element.click() }); await settle() }
  const fill = async (element: HTMLInputElement | HTMLTextAreaElement | HTMLDivElement, value: string) => {
    await act(async () => {
      if (element.matches('[data-agent-composer="prompt"]')) { fillComposerInput(element, value); return }
      Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value)
      element.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  const go = async (path: string) => { await fill(pathInput(), path); await click(button(t("directoryPicker.go"), dialog())) }
  const row = (path: string) => document.querySelector<HTMLElement>(`[data-file-tree-item-id="${path}"]`)!
  const selected = (path: string) => Array.from(dialog()?.querySelectorAll('[aria-live="polite"] p') ?? []).some((item) => item.textContent === path)
  const draft = () => host.querySelector<HTMLDivElement>('[data-agent-composer="prompt"]')!
  const indicator = (path: string) => button(`${t("directoryPicker.change")}: ${path}`, host)
  const addFiles = async (names: string[]) => {
    const transfer = new DataTransfer()
    names.forEach((name) => transfer.items.add(new File([name], name, { type: "text/plain" })))
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
      input.files = transfer.files
      input.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await settle()
  }

  try {
    results.textContent = "Running…"
    await act(async () => { renderApp() })
    await settle()
    await click(button(t("sidebar.projects.addProject"), host))
    for (let attempt = 0; attempt < 10 && !selected("/workspace/work/existing"); attempt++) await settle()
    check("project header opens the shared picker at the current directory", selected("/workspace/work/existing"))
    check("path input receives focus", document.activeElement === pathInput())
    check("the picker starts at WORKSPACE_DIR without loading its parents", Boolean(row("/workspace")) && !row("/") && !fixtures.requests.some((request) => new URL(request.split(" ")[1], location.href).searchParams.get("path") === "/"))
    check("tree only contains directories and preserves shared row spacing", !dialog().textContent?.includes("notes.txt") && row("/workspace/work/existing").getBoundingClientRect().height === 26 && Number.parseFloat(row("/workspace/work").style.top) % 27 === 0)
    check("unopened folders load lazily", !fixtures.requests.some((request) => request.endsWith("path=%2Fworkspace%2Fwork%2Flazy")))
    await act(async () => {
      row("/workspace").focus()
      row("/workspace").dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))
      row("/workspace").dispatchEvent(new KeyboardEvent("keyup", { key: "End", bubbles: true }))
    })
    await act(async () => {
      row("/workspace/work/lazy").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))
      row("/workspace/work/lazy").dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }))
    })
    await settle()
    check("keyboard expansion loads child directories", Boolean(row("/workspace/work/lazy/child")))

    await go("/")
    check("typing a directory outside WORKSPACE_DIR preserves the current selection and root", selected("/workspace/work/existing") && Boolean(row("/workspace")) && dialog().textContent?.includes("outside WORKSPACE_DIR") === true)
    await go("/workspace/missing")
    check("invalid paths leave the current selection and show the API error", selected("/workspace/work/existing") && dialog().textContent?.includes("Directory not found") === true && button(t("directoryPicker.use")).disabled)
    fixtures.directories.set("/workspace/missing", [])
    fixtures.directories.get("/workspace")!.push("missing")
    await click(button(t("directoryPicker.retry")))
    check("retrying a typed path navigates and clears the input after recovery", selected("/workspace/missing") && pathInput().value === "")
    await go("~/other")
    check("typed paths use the canonical path returned by the server", selected("/workspace/work/other") && pathInput().value === "")
    await click(row("/workspace/work/denied"))
    await click(button(t("directoryPicker.use")))
    check("an unreadable directory cannot be confirmed", Boolean(dialog()) && dialog().textContent?.includes("Permission denied") === true)
    fixtures.failures.delete("/workspace/work/denied")
    fixtures.directories.set("/workspace/work/denied", [])
    await click(button(t("directoryPicker.retry")))
    check("read errors can be retried without closing the picker", !dialog().querySelector('[role="alert"]'))

    await go("/workspace/work")
    await click(button(t("fileBrowser.createDialog.title")))
    const nameInput = () => document.querySelector<HTMLInputElement>(`input[placeholder="${t("fileBrowser.createDialog.placeholder")}"]`)!
    const nestedBackdrop = [...document.querySelectorAll<HTMLElement>('[data-slot="dialog-overlay"]')].at(-1)!
    const pickerBounds = dialog().getBoundingClientRect()
    check("the nested folder dialog blurs and covers the directory picker behind it", getComputedStyle(nestedBackdrop).backdropFilter.includes("blur(") && document.elementFromPoint(pickerBounds.left + 16, pickerBounds.top + 16) === nestedBackdrop)
    const folderBounds = nameInput().getBoundingClientRect()
    check("the folder form stays above the blur and receives focus", document.elementFromPoint(folderBounds.left + folderBounds.width / 2, folderBounds.top + folderBounds.height / 2) === nameInput() && document.activeElement === nameInput())
    await fill(nameInput(), "existing")
    await click(button(t("fileBrowser.createDialog.create"), nameInput().closest("form")!))
    check("duplicate folder errors remain in the create dialog", nameInput().closest("form")!.textContent?.includes("Folder already exists") === true)
    await fill(nameInput(), "new-project")
    await click(button(t("fileBrowser.createDialog.create"), nameInput().closest("form")!))
    check("creating a folder selects it after refreshing the tree", selected("/workspace/work/new-project") && Boolean(row("/workspace/work/new-project")))
    check("closing the nested create dialog returns focus inside the directory picker", document.activeElement === button(t("fileBrowser.createDialog.title"), dialog()))
    check("closing the folder dialog removes its blur from the directory picker", !nestedBackdrop.isConnected && dialog().contains(document.elementFromPoint(pickerBounds.left + 16, pickerBounds.top + 16)))
    check("choosing and creating folders do not start an agent run", fixtures.sockets.length === 0)
    await click(button(t("directoryPicker.use")))
    check("Use opens a local draft in the chosen directory", !dialog() && Boolean(indicator("/workspace/work/new-project")) && draft().textContent === "")
    check("a directory without a session does not create a sidebar group", !host.querySelector('[data-sidebar="sidebar"]')?.textContent?.includes("new-project"))

    await fill(draft(), "Keep this draft")
    await addFiles(["ready.txt", "pending.txt"])
    await act(async () => { fixtures.uploads[0].complete() })
    await settle()
    const cwdTrigger = indicator("/workspace/work/new-project")
    await click(cwdTrigger)
    await go("/workspace/work/other")
    await click(button(t("directoryPicker.use")))
    check("changing cwd preserves draft text and both attachment chips", draft().textContent === "Keep this draft" && host.querySelectorAll('[data-slot="attachment"]').length === 2)
    check("changing cwd does not cancel an in-flight upload", !fixtures.uploads[1].aborted)
    check("confirming restores focus to the existing directory trigger", document.activeElement === cwdTrigger)
    await act(async () => { fixtures.uploads[1].complete() })
    await addFiles(["later.txt"])
    check("attachments added after a cwd change upload to the new directory", fixtures.uploads[2].body.get("directory") === "/workspace/work/other")
    await act(async () => { fixtures.uploads[2].complete() })
    await settle()
    const clipboardData = new DataTransfer()
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT4sAAAAASUVORK5CYII="), (char) => char.charCodeAt(0))
    clipboardData.items.add(new File([png], "screenshot.png", { type: "image/png" }))
    clipboardData.setData("text/plain", "https://example.invalid/screenshot.png")
    await act(async () => {
      draft().focus()
      const selection = window.getSelection()!
      selection.selectAllChildren(draft())
      document.dispatchEvent(new Event("selectionchange"))
      draft().dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }))
    })
    await settle()
    check("pasting an image preserves the draft and adds exactly one attachment", draft().textContent === "Keep this draft" && fixtures.uploads.length === 4 && host.querySelectorAll('[data-slot="attachment"]').length === 4)
    const preview = host.querySelector<HTMLImageElement>('[data-slot="attachment"] img[alt="screenshot.png"]')
    check("the pasted image renders a thumbnail", Boolean(preview?.complete && preview.naturalWidth > 0))
    check("image paste uploads in the current cwd and blocks sending until completion", fixtures.uploads[3].body.get("directory") === "/workspace/work/other" && (fixtures.uploads[3].body.get("file") as File).type === "image/png" && button(t("agentMessage.send"), host).disabled && fixtures.sockets.length === 0)
    await act(async () => { fixtures.uploads[3].complete() })
    await settle()
    const header = host.querySelector<HTMLElement>('[data-slot="agent-chat-header"]')!
    const cardSelector = '[data-slot="session-details"]'
    const wide = header.clientWidth >= 72.5 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
    check("an unsent draft keeps the summary closed", !host.querySelector(cardSelector)
      && !fixtures.requests.some((request) => request.includes("/git/summary?")))
    await click(button(t("agentMessage.send"), host))
    const socket = fixtures.sockets[0]
    const init = socket.sent[0]
    check("first send creates a new run with the selected cwd and no sessionId", init.type === "run.start" && init.cwd === "/workspace/work/other" && !init.sessionId && ["pi", "claude"].includes(String(init.harness)))
    check("first send retains absolute paths from uploads before and after the directory change", String(init.text).includes("/workspace/work/new-project/.priva-attachments/ready.txt") && String(init.text).includes("/workspace/work/new-project/.priva-attachments/pending.txt") && String(init.text).includes("/workspace/work/other/.priva-attachments/later.txt"))
    check("the pasted image is sent through the existing attachment manifest", String(init.text).includes("/workspace/work/other/.priva-attachments/screenshot.png") && String(init.text).includes("MIME: image/png") && !String(init.text).includes("example.invalid"))
    check("cwd is locked as soon as the first message is sent", !host.querySelector('button[aria-label^="' + t("directoryPicker.change") + '"]'))
    const firstCard = document.querySelector(cardSelector)
    check("only wide chat opens session details immediately, before the server assigns an ID", Boolean(firstCard) === wide)
    const summaryReads = () => fixtures.requests.filter((request) => request.includes("/git/summary?")).length
    const reads = summaryReads()
    check("the first send requests a summary only for visible details", wide ? reads > 0 : reads === 0)
    let sessionId = ""
    await act(async () => { sessionId = socket.bindSession() })
    await settle()
    check("binding keeps the same panel and Git result", document.querySelector(cardSelector) === firstCard && summaryReads() === reads)
    check("the first session creates its project group in the sidebar", host.querySelector('[data-sidebar="sidebar"]')?.textContent?.includes("other") === true)
    await act(async () => {
      socket.reply({ v: 2, type: "run.completed", sessionId, runId: init.runId, streamId: `stream-${sessionId}`, seq: 2 })
    })
    await settle()
    const details = host.querySelector<HTMLButtonElement>(`[data-slot="agent-chat-header"] button[aria-label="${t("agentMessage.details.title")}"]`)
    if (details) {
      const initiallyOpen = details.getAttribute("aria-expanded") === "true"
      if (!initiallyOpen) await click(details)
      const card = document.querySelector<HTMLElement>('[data-slot="session-details"]')!
      check("details show the current session folder and tracked branch", card.textContent?.includes("other") && card.textContent.includes("origin/main"))
      const project = button(t("agentMessage.details.openFiles"), card)
      const logo = project.querySelector('[role="img"][aria-label]')
      const brand = logo?.getAttribute("aria-label")
      check("the project button contains the folder name and details omit the model",
        project.textContent?.trim() === "other" && !card.textContent?.includes("test-model"))
      check("the harness is identified by its logo and accessible name only",
        Boolean(brand && logo?.querySelector("img") && !card.textContent?.includes(brand)))
      const projectBounds = project.getBoundingClientRect()
      const logoBounds = logo!.getBoundingClientRect()
      check("the harness logo sits at the right of the same project row",
        projectBounds.right - logoBounds.right < logoBounds.width &&
        Math.abs(projectBounds.top + projectBounds.height / 2 - logoBounds.top - logoBounds.height / 2) < 1)
      const changes = card.querySelector<HTMLElement>(`button[aria-label^="${t("agentMessage.details.changes")}"]`)!
      check("the changes row includes file count, additions and deletions",
        ["5", "+128", "−32"].every((text) => changes.textContent?.includes(text)))
      check("the complete changes row fits inside the card", changes.scrollWidth <= changes.clientWidth && card.scrollWidth <= card.clientWidth)
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      await act(async () => {
        fixtures.gitSummary.additions = 129
        window.dispatchEvent(new Event("focus"))
      })
      const rolling = changes.getAnimations({ subtree: true }).some(({ effect }) =>
        effect instanceof KeyframeEffect && effect.target?.textContent === "9")
      check("a changed count rolls in place unless motion is reduced",
        changes.isConnected && changes.textContent?.includes("+129") === true && rolling === !reduced)
      await act(async () => {
        socket.reply({ v: 2, type: "tasks.snapshot", sessionId, streamId: `stream-${sessionId}`, seq: 3,
          tasks: [{ taskId: "test", kind: "bash", status: "running", description: "Run checks" }] })
      })
      await settle()
      check("adding background work keeps the Git controls mounted",
        card.textContent?.includes(t("agentMessage.details.tasks")) === true && changes.isConnected)
      if (initiallyOpen) {
        const left = header.getBoundingClientRect().left
        const right = card.closest("aside")!.getBoundingClientRect().left
        const message = host.querySelector('[data-slot="message-scroller-item"] .max-w-3xl')!
        const follow = host.querySelector('[data-slot="message-scroller-button"]')!.closest(".max-w-3xl")!
        const composer = draft().closest('[data-slot="input-group"]')!
        check("messages, follow control and composer have equal gaps to the sidebar and inline details",
          [message, follow, composer].every((element) => {
            const bounds = element.getBoundingClientRect()
            return bounds.left > left && Math.abs((bounds.left - left) - (right - bounds.right)) < 1
          }))
        const toggle = () => act(async () => { details.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })) })
        await toggle()
        check("the closing card becomes inert immediately, or unmounts with reduced motion",
          reduced ? !card.isConnected : card.isConnected && card.inert)
        await toggle()
        await settle()
        check("reversing a close leaves a single interactive card", document.querySelectorAll(cardSelector).length === 1
          && !document.querySelector<HTMLElement>(cardSelector)!.inert)
        const openCard = document.querySelector<HTMLElement>(cardSelector)!
        const panel = openCard.closest("aside")
        await click(button("Existing conversation", host))
        check("switching projects preserves the open panel and refreshes the directory in place",
          panel?.isConnected === true && panel.contains(openCard) && openCard.textContent?.includes("existing") === true)
        await toggle()
        await settle()
        check("the closed card is removed after its exit", !document.querySelector(cardSelector))
      } else {
        await click(details)
      }
    }
    const existingProject = [...host.querySelectorAll<HTMLElement>('[data-slot="collapsible"]')].find((item) => item.textContent?.includes("Existing conversation") && item.querySelector('button[aria-label="' + t("sidebar.projects.createSession") + '"]') && !item.textContent?.includes("New conversation"))
    if (!existingProject) throw new Error("Missing existing project group")
    const previousSockets = fixtures.sockets.length
    await click(button(t("sidebar.projects.createSession"), existingProject))
    check("a new empty draft clears the previous session details", !document.querySelector(cardSelector))
    check("existing project plus starts a clean draft in that project's cwd", Boolean(indicator("/workspace/work/existing")) && draft().textContent === "" && fixtures.sockets.length === previousSockets)

    await click(indicator("/workspace/work/existing"))
    fixtures.holdPaths.add("/workspace/slow")
    await go("/workspace/slow")
    const late = fixtures.held.get("/workspace/slow")!
    await click(button(t("fileBrowser.createDialog.cancel"), dialog()))
    check("closing aborts pending directory reads", late.signal?.aborted === true)
    await click(indicator("/workspace/work/existing"))
    await act(async () => { late.resolve(Response.json(fixtures.listing("/workspace/slow"))) })
    await settle()
    check("late responses from a closed picker cannot overwrite a reopened picker", selected("/workspace/work/existing") && !dialog().textContent?.includes("/workspace/slow"))
    const bounds = dialog().getBoundingClientRect()
    check("dialog and actions fit the viewport", bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight && dialog().scrollWidth <= dialog().clientWidth)
    await click(row("/workspace/work/existing"))
    const scrollArea = dialog().querySelector<HTMLElement>("[data-file-tree-scroll]")!
    await act(async () => { scrollArea.scrollTop = 185 })
    await settle()
    const pinnedRows = [row("/workspace"), row("/workspace/work"), row("/workspace/work/existing")]
    check("all ancestor rows stick while the directory list scrolls", pinnedRows.every((item) => item.dataset.stuck === "true"))
    check("the scroll surface matches the opaque backing of file-browser sticky rows", getComputedStyle(scrollArea).backgroundColor === getComputedStyle(row("/workspace")).backgroundColor)
    const rootBounds = row("/workspace").getBoundingClientRect()
    const scrollBounds = scrollArea.getBoundingClientRect()
    check("sticky rows cover the file-browser viewport without extra side gutters", Math.abs(rootBounds.left - scrollBounds.left - scrollArea.clientLeft) < 0.5 && Math.abs(rootBounds.width - scrollArea.clientWidth) < 0.5)
    check("sticky rows cover the top edge of the scroll area without a transparent gap", Math.abs(row("/workspace").getBoundingClientRect().top - scrollArea.getBoundingClientRect().top) < 0.5)
    const selectedBackground = getComputedStyle(row("/workspace/work/existing").querySelector('[data-slot="tree-item-label"]')!).backgroundColor
    check("every pinned level keeps the selected background even without hover or selection", pinnedRows.every((item) => getComputedStyle(item.querySelector('[data-slot="tree-item-label"]')!).backgroundColor === selectedBackground) && row("/workspace").getAttribute("aria-selected") === "false")
    check("sticky rows have an opaque backing behind indentation and rounded labels", pinnedRows.every((item) => !["transparent", "rgba(0, 0, 0, 0)"].includes(getComputedStyle(item).backgroundColor)))
    check("collapsed folders beneath pinned ancestors keep their ordinary background", [...scrollArea.querySelectorAll<HTMLElement>('[data-file-tree-folder-row="true"][aria-expanded="false"]')].every((item) => item.dataset.stuck !== "true" && ["transparent", "rgba(0, 0, 0, 0)"].includes(getComputedStyle(item.querySelector('[data-slot="tree-item-label"]')!).backgroundColor)))
    await act(async () => { scrollArea.scrollTop = 0 })
    await settle()
    check("unpinned ancestors return to their normal background while the selection remains", pinnedRows.every((item) => item.dataset.stuck === "false") && getComputedStyle(row("/workspace").querySelector('[data-slot="tree-item-label"]')!).backgroundColor !== selectedBackground && getComputedStyle(row("/workspace/work/existing").querySelector('[data-slot="tree-item-label"]')!).backgroundColor === selectedBackground)
    await click(button(t("fileBrowser.createDialog.cancel"), dialog()))

    await click(button(t("sidebar.navigation.dataAndUsage"), host))
    await click(button(t("sidebar.navigation.fileBrowser"), host))
    for (let attempt = 0; attempt < 10 && !row("/workspace"); attempt++) await settle()
    check("the main file browser starts at WORKSPACE_DIR", Boolean(row("/workspace")) && !row("/"))
    await click(button(t("fileBrowser.goTo"), host))
    const filePathInput = () => host.querySelector<HTMLInputElement>(`input[aria-label="${t("fileBrowser.goTo")}"]`)!
    check("the address editor selects the current directory", filePathInput().value === "/workspace" && filePathInput().selectionStart === 0 && filePathInput().selectionEnd === "/workspace".length)
    await fill(filePathInput(), "/workspace/work/lazy/child")
    await act(async () => { filePathInput().closest("form")!.requestSubmit() })
    await settle()
    check("deep navigation retains the workspace root and reveals only its descendants", Boolean(row("/workspace")) && row("/workspace/work/lazy/child")?.getAttribute("aria-selected") === "true" && !row("/"))
    check("deep navigation loads ancestor listings so sibling directories remain reachable", Boolean(row("/workspace/work/existing")) && Boolean(row("/workspace/work/other")))
    const breadcrumbs = host.querySelector('[data-file-browser-enter] [data-slot="breadcrumb"]')!
    check("file-browser breadcrumbs start at WORKSPACE_DIR", breadcrumbs.querySelector("button")?.textContent?.trim() === "workspace")
    await click(button(t("fileBrowser.goTo"), host))
    await fill(filePathInput(), "..")
    await act(async () => { filePathInput().closest("form")!.requestSubmit() })
    await settle()
    check("file-browser path navigation cannot move above WORKSPACE_DIR", filePathInput().getAttribute("aria-invalid") === "true" && Boolean(row("/workspace")) && !row("/"))
    await click(button(t("sidebar.navigation.newAgentMessage"), host))
    await click(button(t("workspace.open"), host))
    const workspaceFiles = host.querySelector<HTMLButtonElement>('[data-workspace-action="files"]')!
    await click(workspaceFiles)
    const workspace = host.querySelector("#workspace-sidebar")!
    for (let attempt = 0; attempt < 10 && !workspace.querySelector('[data-file-tree-item-id="/workspace"]'); attempt++) await settle()
    check("the Workspace file browser uses the same bounded root", Boolean(workspace.querySelector('[data-file-tree-item-id="/workspace"]')) && !workspace.querySelector('[data-file-tree-item-id="/"]'))
    const workspaceTree = workspace.querySelector<HTMLElement>("[data-file-tree-pane]")!
    const toggleTree = button(t("fileBrowser.hideTree"), workspace)
    check("the Workspace folder toggle controls its own tree", toggleTree.getAttribute("aria-controls") === workspaceTree.id && !workspaceTree.inert)
    await click(workspaceTree.querySelector<HTMLElement>('[data-file-tree-item-id="/workspace/notes.txt"]')!)
    const filePreview = workspace.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!
    check("opening a file keeps the tree open and exposes annotations", !workspaceTree.inert && filePreview.textContent?.includes("Attachment fixture") === true && Boolean(workspace.querySelector(".lucide-bot-message-square")))
    const origin = filePreview.getBoundingClientRect()
    await click(toggleTree)
    check("hiding the tree leaves the same preview at the same height", workspaceTree.inert && filePreview.isConnected && origin.top === filePreview.getBoundingClientRect().top)
    await click(toggleTree)
    const beforeDeletion = fixtures.requests.length
    await act(async () => { workspace.querySelector('[data-file-tree-item-id="/workspace"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })) })
    await settle()
    const deleteAction = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === t("fileBrowser.contextMenu.delete"))!
    await click(deleteAction)
    await click(button(t("fileBrowser.deleteDialog.confirm"), dialog()))
    const deletionReads = fixtures.requests.slice(beforeDeletion).filter((request) => request.startsWith("GET /api/sandbox/files/list"))
    check("deleting the workspace root reports its missing state without loading its parent", !fixtures.directories.has("/workspace") && deletionReads.length > 0 && deletionReads.every((request) => new URL(request.split(" ")[1], location.href).searchParams.get("path") === null) && workspace.textContent?.includes("Directory not found") === true)
    check(`all API traffic stays within the expected current-project endpoints (${fixtures.unexpected.join(", ")})`, fixtures.unexpected.length === 0)
    results.textContent += `\n\n${passed.length} checks passed`
  } catch (error) {
    results.textContent += `\nFAIL ${error instanceof Error ? error.stack : String(error)}`
    results.textContent += `\nDialog: ${dialog()?.textContent ?? "closed"}\nUnexpected requests: ${fixtures.unexpected.join(", ")}`
  } finally {
    await act(async () => { root.render(null) })
    fixtures.restore()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
  }
}

if (options.has("manual")) {
  document.querySelector<HTMLElement>("#checks")!.hidden = true
  installProjectDirectoryFixtures()
  renderApp()
} else {
  document.querySelector<HTMLButtonElement>("#run")!.onclick = () => { void runChecks() }
}
