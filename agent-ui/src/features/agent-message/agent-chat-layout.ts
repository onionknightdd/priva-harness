// Shared by the header, the transcript underlay, and its sticky offsets.
export const AGENT_CHAT_HEADER_HEIGHT = 35

// The outer gutter already supplies 16px on the left. When docked, reserve
// another 8px only until centering the 3xl column provides that space.
// The column stays centered until its right half (24rem) plus the card gutter
// (17.5rem + 1rem + 2rem - 1.25rem padding) no longer fit. Move it without reflow.
export const agentColumnClassName =
  "mx-auto max-w-3xl group-data-[workspace-docked]/session:ml-[max(--spacing(2),calc((100%_-_var(--container-3xl))/2))] " +
  "group-data-[details-inline]/session:translate-x-[min(0px,calc(50cqw_-_43.25rem))] transition-[translate] duration-200 ease-out group-data-[details-instant]/session:transition-none motion-reduce:transition-none"
