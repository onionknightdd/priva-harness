// Keep large lists packed, including indices. A million facets should not
// require a DOM tree or a million per-triangle property objects.
export class Numbers<T extends Float32Array | Uint32Array | Uint8Array> {
  private data: T
  private create: new (length: number) => T
  length = 0
  constructor(create: new (length: number) => T) {
    this.create = create
    this.data = new create(48)
  }
  push(x: number, y?: number, z?: number, w?: number) {
    if (this.length + 4 > this.data.length) {
      const next = new this.create(this.data.length * 2)
      next.set(this.data)
      this.data = next
    }
    this.data[this.length++] = x
    if (y !== undefined) this.data[this.length++] = y
    if (z !== undefined) this.data[this.length++] = z
    if (w !== undefined) this.data[this.length++] = w
  }
  view() { return this.data.subarray(0, this.length) as T }

  // A transferred subarray otherwise pins the entire growth buffer.
  finish() {
    if (this.data.length > this.length) this.data = this.data.slice(0, this.length) as T
    return this.data
  }
}
