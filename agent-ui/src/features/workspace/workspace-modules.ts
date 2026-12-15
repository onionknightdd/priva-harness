import {
  FilmIcon,
  FilesIcon,
  PanelsTopLeftIcon,
  ListTodoIcon,
  MonitorIcon,
  PackageIcon,
  TerminalIcon,
  type LucideIcon,
} from "lucide-react"
import { CreativityIcon } from "@/features/creativity-3d/creativity-icon"
import { ApplicationControlIcon } from "@/features/desktop-app/application-control-icon"

export const WORKSPACE_MODULE_IDS = [
  "tasks",
  "files",
  "whiteboard",
  "computer",
  "application-control",
  "motion",
  "creativity-3d",
  "terminal",
  "artifacts",
] as const

export type WorkspaceModuleId = (typeof WORKSPACE_MODULE_IDS)[number]

export type WorkspaceModule = {
  id: WorkspaceModuleId
  labelKey: string
  icon: LucideIcon
  disabled?: boolean
}

export const WORKSPACE_MODULES: WorkspaceModule[] = [
  {
    id: "tasks",
    labelKey: "workspace.home.tasksAndActivity",
    icon: ListTodoIcon,
  },
  {
    id: "files",
    labelKey: "workspace.home.files",
    icon: FilesIcon,
  },
  { id: "whiteboard", labelKey: "whiteboard.title", icon: PanelsTopLeftIcon },
  {
    id: "computer",
    labelKey: "workspace.home.computer",
    icon: MonitorIcon,
  },
  { id: "application-control", labelKey: "applicationControl.tab", icon: ApplicationControlIcon },
  { id: "motion", labelKey: "workspace.home.motion", icon: FilmIcon },
  { id: "creativity-3d", labelKey: "creativity.tab", icon: CreativityIcon },
  {
    id: "terminal",
    labelKey: "workspace.home.terminal",
    icon: TerminalIcon,
    disabled: true,
  },
  {
    id: "artifacts",
    labelKey: "workspace.home.artifacts",
    icon: PackageIcon,
    disabled: true,
  },
]

export function isWorkspaceModuleId(id: string): id is WorkspaceModuleId {
  return WORKSPACE_MODULE_IDS.some((moduleId) => moduleId === id)
}

export function getWorkspaceModule(id: WorkspaceModuleId): WorkspaceModule {
  const module = WORKSPACE_MODULES.find((item) => item.id === id)

  if (!module) {
    throw new Error(`Unknown workspace module: ${id}`)
  }

  return module
}
