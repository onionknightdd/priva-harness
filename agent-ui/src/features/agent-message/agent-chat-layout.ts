// Shared by the header, the transcript underlay, and its sticky offsets.
export const AGENT_CHAT_HEADER_HEIGHT = 35

// The column stays centered until its right half (24rem) plus the card gutter
// (17.5rem + 1rem + 2rem - 1.25rem padding) no longer fit. Move it without reflow.
export const agentColumnClassName =
  "mx-auto w-full max-w-3xl group-data-[details-inline]/session:translate-x-[min(0px,calc(50cqw_-_43.25rem))] transition-[translate] duration-200 ease-out group-data-[details-instant]/session:transition-none motion-reduce:transition-none"
