import { RecoveredTree } from "../use-file-recovery"
import * as React from "react"
import {
  buildProxiedInstance,
  hotkeysCoreFeature,
  propMemoizationFeature,
  selectionFeature,
  syncDataLoaderFeature,
  type ItemInstance,
} from "@headless-tree/core"
import { useTree } from "@headless-tree/react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { LoaderCircleIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { OverflowMarquee } from "@/components/motion/overflow-marquee"
import { MenuItemHighlight } from "@/components/motion/sidebar-menu-highlight"
import {
  Tree,
  TreeItem,
  TreeItemLabel,
} from "@/components/reui/tree"

import {
  FILE_BROWSER_ROOT_ID,
  getFileBrowserAncestorPaths,
  isSameOrDescendantPath,
  type FileBrowserItem,
  type FileBrowserModel,
  type FileTreeFilter,
} from "../file-browser-data"
import {
  FILE_TREE_ROW_HEIGHT,
  FILE_TREE_ROW_PITCH,
  fileTreeRevealOffset,
  fileTreeToggle,
  flattenFileTree,
  type FileTreeRow,
  pinnedFileTreeRows,
} from "../file-tree-rows"
import { FileTreeFolderIcon } from "./file-tree-folder-icon"
import { FileTreeItemMenu } from "./file-tree-item-menu"
import { FileTypeIcon } from "./file-type-icon"
import { FileGitStatus } from "./file-git-status"
import { EASE_OUT_CSS } from "@/lib/ease"
import { TooltipHint } from "@/components/ui/tooltip"

const FILE_TREE_INDENT = 20
// Rows rendered beyond each edge of the viewport, so a fast scroll and the
// next arrow-key target are already mounted.
const FILE_TREE_OVERSCAN = 12
const FILE_TREE_REVEAL_MS = 200
// Enough rows to fill the tallest tree surface while a block slides past.
const FILE_TREE_REVEAL_ROWS = 60

// A folder opening or closing. The rows keep their final places in the list;
// `--file-tree-reveal` runs between 0 and `distance` and the rows derive
// their mask or offset from it, while `--file-tree-reveal-progress` runs
// between 0 and 1 for the width of the fade at the moving edge, so the motion
// costs no React work per frame.
type FileTreeReveal = {
  kind: "open" | "close"
  /** Bottom edge of the row above the block, in list coordinates. */
  seam: number
  distance: number
  first: number
  count: number
  /** The rows that just left, kept on screen while they are covered. */
  leaving: FileTreeRow<string>[]
}

// The mask of a row whose top is `offset` px below the seam: opaque above the
// moving edge, transparent below it, with a gradient along the direction in
// which the block opens.
function fileTreeRevealMask(offset: number): React.CSSProperties {
  const edge = `calc(var(--file-tree-reveal) - ${offset}px)`
  const fade = `calc(${FILE_TREE_ROW_HEIGHT}px * (1 - var(--file-tree-reveal-progress)))`
  const mask = `linear-gradient(to bottom, #000 calc(${edge} - ${fade}), transparent ${edge})`
  return { maskImage: mask, WebkitMaskImage: mask }
}

function resolveFileTreeHighlightElement(item: HTMLElement) {
  return item.querySelector<HTMLElement>(
    '[data-slot="tree-item-label"]'
  )
}

const FileBrowserTreeRow = React.memo(function FileBrowserTreeRow({
  compact,
  data,
  expanded,
  focused,
  index,
  item,
  icon,
  metadata,
  hideToggle,
  level,
  loading,
  menuTarget,
  pinnedShift,
  positionInSet,
  revealRole,
  revealSeam,
  searchMatch,
  selected,
  setSize,
}: {
  compact: boolean
  data: FileBrowserItem
  expanded: boolean
  focused: boolean
  /** Position in the flat list of visible rows. */
  index: number
  item: ItemInstance<FileBrowserItem>
  icon?: React.ReactNode
  metadata?: React.ReactNode
  hideToggle?: boolean
  level: number
  loading: boolean
  menuTarget: boolean
  /**
   * null for a row at its place in the list. A number for an ancestor held
   * at the top of the viewport: 0 at rest, negative while the end of its
   * subtree pushes it out.
   */
  pinnedShift: number | null
  positionInSet: number
  /**
   * While a folder opens or closes: "covered" rows are its children, masked
   * at the moving edge; "pushed" and "pulled" rows follow that edge, below a
   * block that is opening or closing; "leaving" rows are covered children
   * that are already gone from the tree.
   */
  revealRole: "covered" | "leaving" | "pushed" | "pulled" | null
  revealSeam: number
  searchMatch: boolean
  selected: boolean
  setSize: number
}) {
  const { i18n } = useTranslation()
  const isFolder = data.type === "folder"
  const [nameMarqueeActive, setNameMarqueeActive] = React.useState(false)
  const modifiedDate =
    compact || !data.modifiedAt
      ? null
      : new Date(data.modifiedAt * 1000)
  const modifiedAt = modifiedDate
    ? new Intl.DateTimeFormat(i18n.resolvedLanguage, {
        day: "2-digit",
        hour: "2-digit",
        hour12: false,
        minute: "2-digit",
        month: "2-digit",
      }).format(modifiedDate)
    : ""
  const fullModifiedAt = modifiedDate
    ? new Intl.DateTimeFormat(i18n.resolvedLanguage, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(modifiedDate)
    : undefined
  const size =
    data.type === "file" && data.size !== null
      ? formatFileSize(data.size, i18n.resolvedLanguage)
      : ""

  return (
    <TreeItem
      item={item}
      level={level}
      aria-busy={loading || undefined}
      aria-posinset={positionInSet}
      aria-setsize={setSize}
      data-focus={focused}
      data-selected={selected}
      data-search-match={searchMatch}
      data-menu-target={menuTarget || undefined}
      data-file-tree-item-id={item.getId()}
      data-file-tree-folder-row={isFolder || undefined}
      data-stuck={isFolder ? pinnedShift === 0 : undefined}
      data-reveal={revealRole ?? undefined}
      aria-hidden={revealRole === "leaving" || undefined}
      inert={revealRole === "leaving" || undefined}
      className="box-border w-full min-w-0 max-w-full rounded-none pb-0! text-start data-[stuck=true]:bg-card"
      onPointerEnter={() => setNameMarqueeActive(true)}
      onPointerLeave={() => setNameMarqueeActive(false)}
      onFocusCapture={() => setNameMarqueeActive(true)}
      onBlurCapture={() => setNameMarqueeActive(false)}
      style={
        pinnedShift === null
          ? {
              position: "absolute",
              insetInlineStart: 0,
              top: index * FILE_TREE_ROW_PITCH,
              ...(revealRole === "covered" || revealRole === "leaving"
                ? {
                    // Hidden below the edge at `seam + reveal`, and fading
                    // towards it. The fade is as tall as a row when the block
                    // is closed and narrows to a hard edge once it is open.
                    ...fileTreeRevealMask(
                      index * FILE_TREE_ROW_PITCH - revealSeam
                    ),
                    pointerEvents:
                      revealRole === "leaving" ? "none" : undefined,
                  }
                : revealRole === "pushed"
                  ? {
                      translate:
                        "0 calc(var(--file-tree-reveal) - var(--file-tree-reveal-distance))",
                    }
                  : revealRole === "pulled"
                    ? { translate: "0 var(--file-tree-reveal)" }
                    : null),
            }
          : {
              // Pinned rows are the only rows in flow. Each sits at the top
              // of the list and gives its height back, so `sticky` holds it
              // in its slot on the compositor while the list scrolls.
              position: "sticky",
              top: level * FILE_TREE_ROW_HEIGHT,
              marginBottom: -FILE_TREE_ROW_HEIGHT,
              zIndex: 50 - level,
              transform: pinnedShift
                ? `translateY(${pinnedShift}px)`
                : undefined,
            }
      }
    >
      {Array.from({ length: level }, (_, lineIndex) => (
          <span
            key={lineIndex}
            aria-hidden="true"
            data-slot="file-tree-indent-line"
            // One guide per ancestor level, bridging the 1px gap to the next
            // row so the guides read as continuous lines.
            className="pointer-events-none absolute top-0 -bottom-px w-px bg-border"
            style={{
              left: `${(lineIndex + 1) * FILE_TREE_INDENT - 5}px`,
            }}
          />
        ))}
      <TreeItemLabel showToggle={!hideToggle} className="relative z-[1] min-h-6.5 w-full min-w-0 max-w-full gap-1 bg-transparent! py-0.75 pe-5 hover:bg-transparent! in-data-[selected=true]:bg-accent! in-data-[stuck=true]:bg-accent! in-data-[stuck=true]:hover:bg-accent! in-data-menu-target:bg-accent!">
        <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          {icon ?? (isFolder ? (
            <FileTreeFolderIcon expanded={expanded} />
          ) : (
            <FileTypeIcon name={data.name} path={data.path} />
          ))}
          <span
            data-file-tree-name=""
            data-file-tree-name-text={data.name}
            className="min-w-0 flex-1"
          >
            <OverflowMarquee
              active={nameMarqueeActive}
              playback="once"
              className="min-w-0 w-full"
            >
              {data.name}
            </OverflowMarquee>
          </span>
          {loading && (
            <LoaderCircleIcon className="size-3 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
          )}
        </span>
        {metadata !== undefined ? metadata : compact ? (
          <span className="@max-[280px]/file-tree:hidden w-[clamp(2.25rem,15cqi,3rem)] shrink-0 overflow-hidden text-right text-[10px] leading-none whitespace-nowrap tabular-nums text-muted-foreground">
            {size}
          </span>
        ) : (
          <span className="flex min-w-0 shrink-0 items-center gap-[clamp(0.25rem,2cqi,0.75rem)] overflow-hidden">
            <span className="@max-[280px]/file-tree:hidden w-[clamp(2.25rem,15cqi,3rem)] shrink-0 overflow-hidden text-right text-[10px] leading-none whitespace-nowrap tabular-nums text-muted-foreground">
              {size}
            </span>
            <TooltipHint content={fullModifiedAt}>
              <time
                dateTime={modifiedDate?.toISOString()}
                className="hidden @[360px]/file-tree:inline w-[clamp(3rem,22cqi,4rem)] shrink-0 overflow-hidden text-right text-[10px] leading-none whitespace-nowrap tabular-nums text-muted-foreground"
              >
                {modifiedAt}
              </time>
            </TooltipHint>
          </span>
        )}
        <FileGitStatus path={data.path} />
      </TreeItemLabel>
    </TreeItem>
  )
})

export function FileBrowserTree({
  compact = false,
  defaultExpanded = true,
  loadingDirectories,
  model,
  onActionFeedback,
  onDeleteRequest,
  onDownload,
  onItemSelect,
  onUpload,
  onVisibleRowsChange,
  onFolderExpand,
  filter,
  locateRequest,
  rootPath,
  selectedItemPath,
  rootIcon,
  rootMetadata,
  hideRootToggle,
}: {
  compact?: boolean
  defaultExpanded?: boolean
  loadingDirectories: Set<string>
  model: FileBrowserModel
  onActionFeedback: (message: string) => void
  onDeleteRequest?: (item: FileBrowserItem) => void
  onDownload?: (item: FileBrowserItem) => void
  onItemSelect: (
    path: string,
    shouldLoadDirectory: boolean
  ) => Promise<void>
  onUpload?: (directory: string) => void
  onVisibleRowsChange?: () => void
  onFolderExpand?: (path: string) => void
  filter?: FileTreeFilter | null
  locateRequest?: { path: string; keyboard: boolean }
  rootPath: string
  selectedItemPath: string | null
  rootIcon?: React.ReactNode
  rootMetadata?: React.ReactNode
  hideRootToggle?: boolean
}) {
  const { t } = useTranslation()
  // A filter has its own expansion state. Leaving it restores the browsing
  // tree even if the user expanded or collapsed folders in the results.
  const recovery = React.useContext(RecoveredTree)
  const [expanded, setExpanded] = React.useState(recovery?.initial ?? (defaultExpanded ? [rootPath] : []))
  React.useEffect(() => { if (recovery?.initial) setExpanded(recovery.initial) }, [recovery?.initial])
  React.useEffect(() => { recovery?.update(expanded) }, [expanded, recovery])
  const [filteredExpansion, setFilteredExpansion] = React.useState<{ filter: FileTreeFilter; paths: string[] }>()
  const activeExpansion = filter
    ? filteredExpansion?.filter === filter ? filteredExpansion.paths : filter.expanded
    : expanded
  const containerRef = React.useRef<HTMLDivElement>(null)
  const revealRowRef = React.useRef<(itemId: string) => void>(() => undefined)
  const [menuPath, setMenuPath] = React.useState<string>()
  const childrenByPath = filter?.children ?? model.childrenByPath
  const tree = useTree<FileBrowserItem>({
    // Most siblings never enter the viewport. Resolve item methods on demand.
    instanceBuilder: buildProxiedInstance,
    // Keyboard focus can move to a row outside the rendered window.
    scrollToItem: (item) => revealRowRef.current(item.getId()),
    state: { expandedItems: activeExpansion },
    setExpandedItems: filter ? (update) => {
      const paths = typeof update === "function" ? update(activeExpansion) : update
      setFilteredExpansion({ filter, paths })
    } : setExpanded,
    initialState: {
      selectedItems: selectedItemPath ? [selectedItemPath] : [],
    },
    rootItemId: FILE_BROWSER_ROOT_ID,
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => item.getItemData().type === "folder",
    dataLoader: {
      getItem: (itemId) => model.items[itemId],
      getChildren: (itemId) =>
        itemId === FILE_BROWSER_ROOT_ID
          ? [rootPath]
          : childrenByPath[itemId] ?? [],
    },
    onPrimaryAction: (item) => {
      const shouldLoadDirectory = item.isFolder() && !item.isExpanded()

      void onItemSelect(item.getId(), shouldLoadDirectory).catch(
        (error: unknown) =>
          onActionFeedback(
            error instanceof Error ? error.message : String(error)
          )
        )
    },
    features: [
      syncDataLoaderFeature,
      selectionFeature,
      hotkeysCoreFeature,
      propMemoizationFeature,
    ],
  })

  const treeState = tree.getState()
  // Build the virtual list from paths. Asking the tree for every child
  // before its first commit constructs a second set of item instances.
  const rows = React.useMemo(() => {
    const open = new Set(activeExpansion)
    return flattenFileTree([rootPath], {
      isFolder: id => model.items[id]?.type === "folder",
      isExpanded: id => open.has(id),
      getChildren: id => childrenByPath[id] ?? [],
    })
  }, [activeExpansion, childrenByPath, model, rootPath])
  const rowIndexById = React.useMemo(
    () => new Map(rows.map((row, index) => [row.node, index])),
    [rows]
  )

  // Opening or closing a folder inserts or removes one block of rows. Compare
  // the lists during render so the motion starts with the commit that changes
  // them; any other change (search, a refresh) is applied without motion.
  const [previous, setPrevious] = React.useState({ rows, model, filter, locateRequest })
  const [reveal, setReveal] = React.useState<FileTreeReveal | null>(null)
  if (previous.rows !== rows) {
    const previousRows = previous.rows
    // A refresh can remove the data backing a row. Only a user collapse
    // can keep those items mounted as the closing edge passes over them.
    const removed = model !== previous.model && rows.length < previousRows.length
    const toggle = removed || filter !== previous.filter || locateRequest !== previous.locateRequest ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.activeElement?.matches(":focus-visible")
      ? null
      : fileTreeToggle(previousRows, rows, id => id)
    setPrevious({ rows, model, filter, locateRequest })
    setReveal(
      toggle && {
        ...toggle,
        seam: toggle.first * FILE_TREE_ROW_PITCH,
        distance: toggle.count * FILE_TREE_ROW_PITCH,
        leaving:
          toggle.kind === "close"
            ? previousRows.slice(
                toggle.first,
                toggle.first + Math.min(toggle.count, FILE_TREE_REVEAL_ROWS)
              )
            : [],
      }
    )
  }
  React.useLayoutEffect(() => {
    const container = containerRef.current
    if (!reveal) return
    if (!container || typeof container.animate !== "function") {
      setReveal(null)
      return
    }
    const closed = "0px"
    const open = `${reveal.distance}px`
    const animation = container.animate(
      {
        "--file-tree-reveal":
          reveal.kind === "open" ? [closed, open] : [open, closed],
        "--file-tree-reveal-progress": reveal.kind === "open" ? [0, 1] : [1, 0],
      } as PropertyIndexedKeyframes,
      { duration: FILE_TREE_REVEAL_MS, easing: "ease-out", fill: "both" }
    )
    animation.finished.then(
      () => setReveal((current) => (current === reveal ? null : current)),
      () => undefined
    )
    return () => animation.cancel()
  }, [reveal])

  // The tree lives in a scroll surface owned by its host, possibly below other
  // content. `scrollMargin` is the list's offset inside that surface.
  const noResults = filter && !filter.matches.size
  // undefined until the first layout effect. Only an explicit null means
  // this tree has no scroller and needs to render the full list.
  const [scrollElement, setScrollElement] = React.useState<HTMLElement | null>()
  const [scrollMargin, setScrollMargin] = React.useState(0)
  React.useLayoutEffect(() => {
    const container = containerRef.current
    const scroller =
      container?.closest<HTMLElement>("[data-file-tree-scroll]") ?? null
    setScrollElement(container ? scroller : undefined)
    if (!container || !scroller) return

    const measure = () => {
      const margin = Math.round(
        container.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top -
          scroller.clientTop +
          scroller.scrollTop
      )
      setScrollMargin((current) => (current === margin ? current : margin))
    }
    measure()
    // Content above the list can grow or shrink without the list resizing.
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    for (const child of scroller.children) observer.observe(child)
    scroller.addEventListener("scroll", measure, { passive: true })
    return () => {
      observer.disconnect()
      scroller.removeEventListener("scroll", measure)
    }
  }, [noResults, rows.length])

  const virtualizer = useVirtualizer({
    enabled: Boolean(scrollElement),
    // Start at the restored selection. Mounting the first window and then
    // scrolling to a distant file would build two disjoint sets of rows.
    initialOffset: () => {
      const top = scrollElement?.scrollTop ?? 0
      const index = selectedItemPath && !filter ? rowIndexById.get(selectedItemPath) : undefined
      if (index === undefined || !scrollElement) return top
      const offset = fileTreeRevealOffset(
        { index, level: rows[index].level },
        top - scrollMargin,
        scrollElement.clientHeight
      )
      return offset === null ? top : offset + scrollMargin
    },
    count: rows.length,
    getScrollElement: () => scrollElement ?? null,
    estimateSize: () => FILE_TREE_ROW_PITCH,
    overscan: FILE_TREE_OVERSCAN,
    scrollMargin,
  })
  const listOffset = (virtualizer.scrollOffset ?? 0) - scrollMargin
  const pinned = pinnedFileTreeRows(rows, listOffset)
  const pinnedShiftByIndex = new Map(
    pinned.map((entry) => [entry.index, entry.shift])
  )
  const windowIndexes = scrollElement === null
    ? rows.map((_, index) => index)
    : virtualizer.getVirtualItems().map((entry) => entry.index)
  const focusedIndex = treeState.focusedItem
    ? rowIndexById.get(treeState.focusedItem)
    : undefined
  // Ascending order keeps every mounted row at a stable place among its
  // siblings: a row never moves in the DOM when it is pinned or released, so
  // it keeps its focus and hover state. Pinned ancestors precede the window.
  const renderedIndexes = [
    ...new Set([
      ...pinned.map((entry) => entry.index),
      ...(focusedIndex === undefined ? [] : [focusedIndex]),
      ...windowIndexes,
      // The rows a large folder pushes out start right below it, so they stay
      // mounted until they have left, wherever the list now puts them.
      ...(reveal?.kind === "open"
        ? Array.from(
            { length: FILE_TREE_REVEAL_ROWS },
            (_, offset) => reveal.first + reveal.count + offset
          ).filter((index) => index < rows.length)
        : []),
    ]),
  ].sort((left, right) => left - right)
  const renderedRows = renderedIndexes.flatMap((index) => {
    const pinnedShift = pinnedShiftByIndex.get(index) ?? null
    const entry = {
      row: rows[index],
      index,
      pinnedShift,
      revealRole:
        !reveal || pinnedShift !== null || index < reveal.first
          ? null
          : reveal.kind === "close"
            ? ("pulled" as const)
            : index < reveal.first + reveal.count
              ? ("covered" as const)
              : ("pushed" as const),
    }
    // Leaving rows keep their old places, between the folder and the rows
    // that follow it, so no mounted row changes its order in the DOM.
    return reveal?.kind === "close" && index === reveal.first
      ? [
          ...reveal.leaving.map((row, offset) => ({
            row,
            index: reveal.first + offset,
            pinnedShift: null,
            revealRole: "leaving" as const,
          })),
          entry,
        ]
      : [entry]
  })
  // Closing the last folder of the list leaves no row to carry the leaving ones.
  if (reveal?.kind === "close" && reveal.first >= rows.length) {
    renderedRows.push(
      ...reveal.leaving.map((row, offset) => ({
        row,
        index: reveal.first + offset,
        pinnedShift: null,
        revealRole: "leaving" as const,
      }))
    )
  }

  revealRowRef.current = (itemId) => {
    const index = rowIndexById.get(itemId)
    if (index === undefined || !scrollElement) return
    const offset = fileTreeRevealOffset(
      { index, level: rows[index].level },
      scrollElement.scrollTop - scrollMargin,
      scrollElement.clientHeight
    )
    if (offset !== null) scrollElement.scrollTop = offset + scrollMargin
  }

  // A folder reports its expansion once, when it first shows as open, and
  // again only after it has been closed.
  const reportedExpansionsRef = React.useRef(new Set<string>())
  React.useEffect(() => {
    if (!onFolderExpand) return
    const reported = reportedExpansionsRef.current
    const expandedIds = new Set(treeState.expandedItems)
    for (const id of reported) {
      if (!expandedIds.has(id)) reported.delete(id)
    }
    for (const id of expandedIds) {
      if (rowIndexById.has(id) && model.items[id]?.type === "folder" && !reported.has(id)) {
        reported.add(id)
        onFolderExpand(id)
      }
    }
  }, [model, onFolderExpand, rowIndexById, treeState.expandedItems])

  React.useLayoutEffect(() => {
    tree.rebuildTree()
    const focused = tree.getState().focusedItem
    if (focused && !rowIndexById.has(focused)) {
      tree.getItemInstance(rootPath).setFocused()
    }
  }, [rootPath, rowIndexById, tree])

  React.useLayoutEffect(() => {
    onVisibleRowsChange?.()
  }, [rows, loadingDirectories, onVisibleRowsChange])

  // A filter change alone must not reopen a branch the user had collapsed.
  const revealSelection = React.useEffectEvent((path: string) => {
    if (filter) return
    expandAncestors(path)
    const frame = requestAnimationFrame(() => revealRowRef.current(path))
    return () => cancelAnimationFrame(frame)
  })

  function expandAncestors(path: string) {
    const ancestors = getFileBrowserAncestorPaths(model.items, path, rootPath)
    const missing = ancestors.filter((id) => model.items[id] && !tree.getItemInstance(id).isExpanded())
    if (missing.length) tree.applySubStateUpdate("expandedItems", (paths) => [...paths, ...missing])
  }

  React.useEffect(() => {
    if (
      !selectedItemPath ||
      !model.items[selectedItemPath] ||
      !isSameOrDescendantPath(selectedItemPath, rootPath)
    ) {
      if (tree.getState().selectedItems.length > 0) {
        tree.setSelectedItems([])
      }
      return
    }

    const selectedItems = tree.getState().selectedItems
    if (selectedItems.length !== 1 || selectedItems[0] !== selectedItemPath) {
      tree.setSelectedItems([selectedItemPath])
    }

    return revealSelection(selectedItemPath)
  }, [model, rootPath, selectedItemPath, tree])

  const revealTarget = React.useEffectEvent(({ path, keyboard }: { path: string; keyboard: boolean }) => {
    expandAncestors(path)
    const item = tree.getItemInstance(path)
    item.setFocused()
    let highlight: Animation | undefined
    const frame = requestAnimationFrame(() => {
      revealRowRef.current(path)
      const element = item.getElement()
      if (!element) return
      if (keyboard) element.focus({ preventScroll: true })
      else if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        highlight = resolveFileTreeHighlightElement(element)?.animate(
          [
            { boxShadow: "inset 0 0 0 32px color-mix(in oklab, var(--primary) 18%, transparent)" },
            { boxShadow: "inset 0 0 0 32px transparent" },
          ],
          { duration: 240, easing: EASE_OUT_CSS }
        )
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      highlight?.cancel()
    }
  })

  React.useLayoutEffect(() => {
    if (locateRequest) return revealTarget(locateRequest)
  }, [locateRequest])

  if (noResults) {
    return (
      <div
        role="status"
        className="flex min-h-48 items-center justify-center px-6 text-center text-sm text-muted-foreground"
      >
        {t("fileBrowser.noResults", { query: filter.query })}
      </div>
    )
  }

  return (
    <MenuItemHighlight
      className="w-full min-w-0 max-w-full"
      highlightClassName="z-[5] bg-accent"
      highlightSlot="file-tree-hover-highlight"
      itemSelector="[data-file-tree-item-id]"
      resolveHighlightElement={resolveFileTreeHighlightElement}
    >
      <Tree
        tree={tree}
        indent={FILE_TREE_INDENT}
        aria-label={t("fileBrowser.treeLabel")}
        className="block w-full min-w-0 max-w-full overflow-x-clip"
      >
        <FileTreeItemMenu
          items={model.items}
          path={menuPath}
          onPathChange={setMenuPath}
          onActionFeedback={onActionFeedback}
          onDeleteRequest={onDeleteRequest}
          onDownload={onDownload}
          onUpload={onUpload}
        >
          {/* Pinned rows stack in this box's normal flow; every other row is
              positioned inside it. Its height is that of the whole list. */}
          <div
            ref={containerRef}
            role="presentation"
            className="relative"
            style={
              {
                // A closing block keeps its room until it has been covered, so
                // the scroll position is not clamped under the moving rows.
                height: Math.max(
                  0,
                  rows.length * FILE_TREE_ROW_PITCH -
                    1 +
                    (reveal?.kind === "close" ? reveal.distance : 0)
                ),
                "--file-tree-reveal-distance": `${reveal?.distance ?? 0}px`,
              } as React.CSSProperties
            }
          >
            {renderedRows.map(({ row, index, pinnedShift, revealRole }) => {
              const id = row.node
              const item = tree.getItemInstance(id)
              const root = row.level === 0
              return (
                <FileBrowserTreeRow
                  key={id}
                  compact={compact}
                  data={item.getItemData()}
                  expanded={item.isExpanded()}
                  focused={item.isFocused()}
                  index={index}
                  item={item}
                  icon={root ? rootIcon : undefined}
                  metadata={root ? rootMetadata : undefined}
                  hideToggle={root && hideRootToggle}
                  level={row.level}
                  loading={item.isFolder() && loadingDirectories.has(id)}
                  menuTarget={id === menuPath}
                  pinnedShift={pinnedShift}
                  positionInSet={row.positionInSet}
                  revealRole={revealRole}
                  revealSeam={reveal?.seam ?? 0}
                  searchMatch={filter?.matches.has(id) ?? false}
                  selected={item.isSelected()}
                  setSize={row.setSize}
                />
              )
            })}
          </div>
        </FileTreeItemMenu>
      </Tree>
    </MenuItemHighlight>
  )
}

function formatFileSize(bytes: number, language?: string) {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1024
  let unitIndex = 0

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  return `${new Intl.NumberFormat(language, {
    maximumFractionDigits: 1,
  }).format(value)} ${units[unitIndex]}`
}
