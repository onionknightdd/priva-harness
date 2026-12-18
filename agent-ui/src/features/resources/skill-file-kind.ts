import { getModelFormat } from "@/features/files/preview/model/model-format"

export function skillFileKind(path: string): "markdown" | "image" | "pdf" | "text" | "binary" | "model" | "video" {
  if (getModelFormat(path)) return "model"
  const extension = path.split(".").at(-1)?.toLowerCase()
  if (extension && ["md", "markdown", "mdown", "mkd"].includes(extension)) return "markdown"
  if (extension && ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg", "apng"].includes(extension)) return "image"
  if (extension === "pdf") return "pdf"
  if (extension && ["mp4", "m4v", "mov", "qt", "webm", "ogv", "mkv", "avi", "mpeg", "mpg", "3gp", "3gpp", "3g2", "wmv", "flv", "m2ts", "m2t", "mp4v", "f4v"].includes(extension)) return "video"
  if (extension && ["zip", "skill", "tar", "gz", "tgz", "7z", "rar", "exe", "dll", "so", "dylib", "wasm", "woff", "woff2", "ttf", "otf", "mp3", "wav", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "sqlite", "db", "pyc"].includes(extension)) return "binary"
  return "text"
}
