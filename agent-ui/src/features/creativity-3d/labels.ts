import { useTranslation } from "react-i18next"
import type { creativityZh } from "@/i18n/locales/creativity"
import type { Selection, Source } from "./api"

const names: Record<string, keyof typeof creativityZh> = {
  Body: "body", Grip: "grip", Shutter: "shutter", Finder: "finder", Mount: "mount", "Lens ring": "ring", Glass: "glass", Barrel: "barrel",
  "Mounting plate": "plate", "Left hole": "leftHole", "Right hole": "rightHole",
}
export function useLabels() {
  const { t } = useTranslation()
  const label = (key: keyof typeof creativityZh, args?: Record<string, string | number>) => t("creativity." + key, args)
  const title = (name: string) => {
    const small = /^(Optic|Rib) (\d+)$/.exec(name)
    if (small) return label(small[1] === "Optic" ? "optic" : "rib") + " " + small[2]
    return Object.hasOwn(names, name) ? label(names[name]) : name
  }
  const selected = (source?: Source, pick?: Selection) => source ? title(source.objects?.find(o => o.id === pick?.objectId)?.name
    ?? source.design?.holes.find(h => h.id === pick?.featureId)?.name ?? source.title) : label("selection")
  const changeTitle = (change: string) => {
    const dimension = /^(length|width|height) (.+ mm)$/.exec(change)
    if (dimension) return label(dimension[1] as "length" | "width" | "height") + " " + dimension[2]
    const [name, diameter] = change.split(" Ø")
    if (diameter) return title(name) + " Ø " + diameter
    return change.startsWith("− ") ? "− " + title(change.slice(2)) : title(change)
  }
  return { label, title, selected, changeTitle }
}
