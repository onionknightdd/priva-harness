// Shared by the header, the transcript underlay, and its sticky offsets.
export const AGENT_CHAT_HEADER_HEIGHT = 35

// Keep the reading column centered until the details card needs its right gutter.
// 17.5rem card + 1rem inset + 2rem gap, less the existing 1.25rem padding.
export const agentColumnClassName =
  "mx-auto w-full max-w-3xl group-data-[details-inline]/session:mr-[max(19.25rem,calc(50%_-_24rem))]"
