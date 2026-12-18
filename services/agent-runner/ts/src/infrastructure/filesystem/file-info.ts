import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { basename } from 'node:path'
import { lookup as lookupMimeType } from 'mime-types'

import type { UserFileInfo } from '../../core/resource/user-file.js'

export function detectMimeType(filePath: string): string {
  return lookupMimeType(filePath) || 'application/octet-stream'
}

// mime-types maps TypeScript source extensions to MPEG transport streams.
export function isVideoFile(path: string, mimeType: string): boolean {
  return mimeType.startsWith('video/') && !/\.m?ts$/iu.test(path)
}

export function fileRevision(stats: Stats): string {
  return createHash('sha256').update(`${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`).digest('hex')
}

export function userFileInfo(path: string, stats: Stats): UserFileInfo {
  return {
    path,
    name: basename(path),
    mimeType: detectMimeType(path),
    size: stats.size,
    modified: stats.mtimeMs / 1000,
    revision: fileRevision(stats),
  }
}
