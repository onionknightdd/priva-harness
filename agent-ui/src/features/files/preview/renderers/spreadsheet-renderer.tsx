import { XlsxRenderer } from "./xlsx-renderer"
import type { OfficeLayer } from "../../office-preview/office-view"

export function SpreadsheetRenderer(props: {
  fileId: string
  fileName: string
  mediaType: string
  source: string
  layer?: OfficeLayer
}) {
  return <XlsxRenderer {...props} />
}
