import { useRef, type ComponentProps, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { BoxIcon, ChevronDownIcon, DownloadIcon, Grid2X2Icon, MaximizeIcon, PanelsTopLeftIcon, ScanIcon, ScanLineIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { standardViews, type DisplayMode, type Projection, type StandardView } from "./model-camera"
import type { ModelScene } from "./model-scene"

const displayIcons = { material: BoxIcon, engineering: ScanLineIcon, wireframe: ScanIcon }

export function ModelViewMenus({ ready, mesh, presentation, exporting, host, onView, onProjection, onDisplay, onQuad, onExport }: {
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
      </DropdownMenuContent>
    </DropdownMenu>}
  </>
}
