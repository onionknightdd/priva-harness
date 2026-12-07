export const DEFAULT_USER_FILE_UPLOAD_LIMIT_BYTES = 100 * 1024 * 1024
export const USER_FILE_PREVIEW_LIMIT_BYTES = 3 * 1024 * 1024

export type UserFileEntryType = 'file' | 'directory'

export interface UserFileEntry {
  readonly path: string
  readonly name: string
  readonly type: UserFileEntryType
  readonly size: number | null
  readonly modified: number | null
  readonly permissions: string | null
}

export interface UserFileDirectory {
  readonly root: string
  readonly path: string
  readonly parent: string | null
  readonly entries: readonly UserFileEntry[]
}

export interface CreatedUserDirectory {
  readonly path: string
  readonly name: string
}

export interface DeletedUserPath {
  readonly status: 'ok'
  readonly path: string
}

export interface UserFileInfo {
  readonly path: string
  readonly name: string
  readonly mimeType: string
  readonly size: number
  readonly modified: number
  readonly revision: string
}

export interface UserFilePreview {
  readonly path: string
  readonly name: string
  readonly mimeType: string
  readonly size: number
  readonly revision: string
  readonly content: string | null
  readonly isBinary: boolean
  readonly previewUrl: string | null
  readonly previewError: 'too-large' | null
}

export interface UserFileUploadResult {
  readonly status: 'ok'
  readonly path: string
  readonly name: string
  readonly size: number
}

export type UserFileErrorKind =
  | 'access-denied'
  | 'already-exists'
  | 'file-not-found'
  | 'invalid-path-segment'
  | 'invalid-request'
  | 'io-failure'
  | 'missing-field'
  | 'not-directory'
  | 'revision-mismatch'
  | 'unsupported-format'
  | 'upload-too-large'

export class UserFileError extends Error {
  readonly kind: UserFileErrorKind

  constructor(kind: UserFileErrorKind, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'UserFileError'
    this.kind = kind
  }
}
