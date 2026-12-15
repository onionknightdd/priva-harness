import { InvalidThreeMfXml, MAX_PROFILE_JSON, MAX_SETTINGS_XML, type ThreeMfPackage } from "./model-3mf-package"
import type { Instance } from "./model-3mf-geometry"
import type { PrintMetadata } from "./model-types"

type Settings = { name?: string; extruder?: number }
export type BambuObject = Settings & { parts: Map<string, Settings> }
const modelConfig = "Metadata/model_settings.config"
const projectConfig = "Metadata/project_settings.config"

function text(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 256) || undefined : undefined
}

function positive(value: unknown) {
  const number = typeof value === "number" || typeof value === "string" ? Number(value) : 0
  return Number.isFinite(number) && number > 0 ? number : undefined
}

function readProfile(bytes: Uint8Array): Omit<PrintMetadata, "plates"> {
  const settings = JSON.parse(new TextDecoder().decode(bytes))
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new SyntaxError("Invalid print profile")
  const colors: unknown[] = Array.isArray(settings.filament_colour) ? settings.filament_colour : []
  const types: unknown[] = Array.isArray(settings.filament_type) ? settings.filament_type : []
  const nozzle = settings.nozzle_diameter
  return {
    printer: text(settings.printer_model), layerHeight: positive(settings.layer_height),
    nozzleDiameter: positive(Array.isArray(nozzle) ? nozzle[0] : nozzle),
    filaments: colors.slice(0, 254).map((color, i) => ({
      color: typeof color === "string" && /^#[a-f\d]{6}([a-f\d]{2})?$/i.test(color) ? color.slice(0, 7) : undefined,
      type: text(types[i]),
    })),
  }
}

async function readObjects(archive: ThreeMfPackage, path: string, build: Instance[]) {
  // A plate uses the zero-based occurrence of a root object, not its position
  // in the build list. Ignore assembly transforms and slicer-specific paths.
  const instances = new Map<string, number[]>()
  build.forEach((item, i) => {
    if (item.path !== path) return
    const indices = instances.get(item.id) ?? []
    indices.push(i)
    instances.set(item.id, indices)
  })
  const objects = new Map<string, BambuObject>()
  const plates: PrintMetadata["plates"] = []
  let object: BambuObject | undefined, part: Settings | undefined
  let plate: PrintMetadata["plates"][number] | undefined
  let instance: { id?: string; index?: number } | undefined
  const stack: string[] = []
  await archive.xml(modelConfig, ({ local, attributes: a }) => {
    const parent = stack.at(-1)
    stack.push(local)
    if (local === "object" && parent === "config" && a.id) {
      object = { parts: new Map() }
      objects.set(a.id.value, object)
    } else if (local === "part" && parent === "object" && object && a.id) {
      part = {}
      object.parts.set(a.id.value, part)
    } else if (local === "plate" && parent === "config") plate = { id: plates.length + 1, items: [] }
    else if (local === "model_instance" && parent === "plate") instance = {}
    else if (local === "metadata") {
      const key = a.key?.value, value = text(a.value?.value)
      if (!value) return
      const settings = parent === "part" ? part : parent === "object" ? object : undefined
      if (settings) {
        if (key === "name") settings.name = value
        if (key === "extruder" && Number.isSafeInteger(+value)) settings.extruder = positive(value)
      } else if (parent === "plate" && plate) {
        if (key === "plater_id" && Number.isSafeInteger(+value) && +value > 0) plate.id = +value
        if (key === "plater_name") plate.name = value
      } else if (parent === "model_instance" && instance) {
        if (key === "object_id") instance.id = value
        if (key === "instance_id" && Number.isSafeInteger(+value) && +value >= 0) instance.index = +value
      }
    }
  }, ({ local }) => {
    stack.pop()
    if (local === "part") part = undefined
    if (local === "object") object = undefined
    if (local === "model_instance" && instance) {
      const i = instance.id && instance.index !== undefined ? instances.get(instance.id)?.[instance.index] : undefined
      if (i !== undefined) plate?.items.push(i)
      instance = undefined
    }
    if (local === "plate" && plate) {
      plates.push(plate)
      plate = undefined
    }
  })
  return { objects, plates }
}

export async function readPrintMetadata(archive: ThreeMfPackage, warnings: Set<string>) {
  const model = archive.has(modelConfig), project = archive.has(projectConfig)
  if (!model && !project) return
  const print: PrintMetadata = { filaments: [], plates: [] }
  if (archive.size(projectConfig) > MAX_PROFILE_JSON) warnings.add(`Skipped oversized ${projectConfig}`)
  else if (project) {
    try { Object.assign(print, readProfile(await archive.bytes(projectConfig))) } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      warnings.add(`Invalid ${projectConfig}`)
    }
  }
  return print
}

export async function readBambuObjects(archive: ThreeMfPackage, path: string, build: Instance[], print: PrintMetadata | undefined, warnings: Set<string>) {
  if (archive.size(modelConfig) > MAX_SETTINGS_XML) warnings.add(`Skipped oversized ${modelConfig}`)
  else if (print && archive.has(modelConfig)) {
    try {
      const settings = await readObjects(archive, path, build)
      print.plates = settings.plates
      return settings.objects
    } catch (error) {
      if (!(error instanceof InvalidThreeMfXml)) throw error
      warnings.add(`Invalid ${modelConfig}`)
    }
  }
  return new Map<string, BambuObject>()
}
