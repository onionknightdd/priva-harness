// Preloaded only in the video worker and its Node children. HyperFrames calls
// fetch for font subsets in both the preview compiler and the renderer. A
// non-retryable response lets it use the project and installed system fonts.
const localFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.protocol === 'data:' || url.protocol === 'blob:') return localFetch(input, init)
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    return new Response('Only local video resources are available', { status: 403 })
  }
  return localFetch(input, { ...init, redirect: 'error' })
}
