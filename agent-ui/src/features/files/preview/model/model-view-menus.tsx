import { useRef, type ComponentProps, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { BoxIcon, ChevronDownIcon, DownloadIcon, Grid2X2Icon, Grid3X3Icon, MaximizeIcon, PanelsTopLeftIcon, ScanLineIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { standardViews, type DisplayMode, type Projection, type StandardView } from "./model-camera"
import type { PrintMetadata } from "./model-types"
import type { ModelScene } from "./model-scene"

const displayIcons = { material: BoxIcon, engineering: ScanLineIcon, wireframe: Grid3X3Icon }

type PrintOptionsProps = { print?: PrintMetadata; onPlate: (index?: number) => void }

export function PrintOptions({ print, plate, onPlate }: PrintOptionsProps & { plate?: number }) {
  const { t } = useTranslation()
  if (!print) return null
  const materials = [...new Set(print.filaments.map(f => f.type).filter(Boolean))].join(", ")
  const profile = [print.printer, materials, print.nozzleDiameter && t("modelPreview.nozzle", { value: print.nozzleDiameter }),
    print.layerHeight && t("modelPreview.layerHeight", { value: print.layerHeight })].filter(Boolean).join(" · ")
  if (!profile && print.plates.length < 2) return null
  return <>
    <DropdownMenuSeparator />
    {print.plates.length > 1 && <DropdownMenuRadioGroup value={plate ?? -1} onValueChange={(index: number) => onPlate(index === -1 ? undefined : index)}>
      <DropdownMenuRadioItem value={-1} closeOnClick>{t("modelPreview.allPlates")}</DropdownMenuRadioItem>
      {print.plates.map(({ id, name, items }, i) => <DropdownMenuRadioItem key={i} value={i} disabled={!items.length} closeOnClick>
        <span className="max-w-48 truncate" title={name}>{t("modelPreview.plate", { id })}{name && ` · ${name}`}</span>
      </DropdownMenuRadioItem>)}
    </DropdownMenuRadioGroup>}
    {profile && <DropdownMenuItem disabled className="max-w-52 wrap-anywhere text-xs text-muted-foreground data-disabled:opacity-100">{profile}</DropdownMenuItem>}
  </>
}

export function ModelViewMenus({ ready, mesh, presentation, exporting, host, onView, onProjection, onDisplay, onQuad, onExport, print, onPlate }: PrintOptionsProps & {
  ready: boolean; mesh: boolean; presentation: ModelScene["presentation"]; exporting: boolean
  host: RefObject<HTMLDivElement | null>
  onView: (view: StandardView | "fit") => void; onProjection: (projection: Projection) => void
  onDisplay: (display: DisplayMode) => void; onQuad: () => void; onExport: () => void
}) {
  const { t } = useTranslation()
  const label = (key: string) => t(`modelPreview.${key}`)
  const { mode, projection, quad } = presentation
  const DisplayIcon = displayIcons[mode]
  const focusCanvas = useRef(false)
  const onOpenChange: ComponentProps<typeof DropdownMenu>["onOpenChange"] = (_, details) => {
    focusCanvas.current = details.reason === "item-press"
  }
  const finalFocus = () => focusCanvas.current ? host.current : true
  return <>
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger disabled={!ready} render={<Button variant="ghost" size="sm" className="px-1.5" />}>
        {label("view")}<ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-44" finalFocus={finalFocus}>
        <DropdownMenuItem onClick={() => onView("fit")}><MaximizeIcon />{label("fit")}</DropdownMenuItem>
        {standardViews.map((view) => (mesh || view !== "iso") && <DropdownMenuItem key={view} inset onClick={() => onView(view)}>{label(view)}</DropdownMenuItem>)}
        {mesh && <>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={quad ? null : projection} onValueChange={onProjection}>
            {(["perspective", "orthographic"] as const).map((value) => <DropdownMenuRadioItem key={value} value={value} closeOnClick>{label(value)}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
          <DropdownMenuItem onClick={onQuad}>{quad ? <PanelsTopLeftIcon /> : <Grid2X2Icon />}{label(quad ? "single" : "quad")}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={exporting} onClick={onExport}><DownloadIcon />{label(exporting ? "drawingBusy" : "exportDrawing")}</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
    {mesh && <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger disabled={!ready} render={<Button variant="ghost" size="sm" className="px-1.5" aria-label={label("display")} title={label(mode)} />}>
        <DisplayIcon className="hidden @min-[400px]/model:inline" />{label("display")}<ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-44" finalFocus={finalFocus}>
        <DropdownMenuRadioGroup value={mode} onValueChange={onDisplay}>
          {(["material", "engineering", "wireframe"] as const).map((value) => {
            const Icon = displayIcons[value]
            return <DropdownMenuRadioItem key={value} value={value} closeOnClick><Icon />{label(value)}</DropdownMenuRadioItem>
          })}
        </DropdownMenuRadioGroup>
        <PrintOptions print={print} plate={presentation.plate} onPlate={onPlate} />
      </DropdownMenuContent>
    </DropdownMenu>}
  </>
}
