// Shared by the header, the transcript underlay, and its sticky offsets.
export const AGENT_CHAT_HEADER_HEIGHT = 35

// The outer gutter already supplies 16px on the left. When docked, reserve
// another 8px only until centering the 3xl column provides that space.
// Center the column between the sidebar and the inline card without reflow.
// With pl-4 and pr-5, the shift is (17.5rem card + 1rem inset - 0.25rem) / 2.
export const agentColumnClassName =
  "mx-auto max-w-3xl group-data-[workspace-docked]/session:ml-[max(--spacing(2),calc((100%_-_var(--container-3xl))/2))] " +
  "group-data-[details-inline]/session:-translate-x-[9.125rem] transition-[translate] duration-200 ease-out group-data-[details-instant]/session:transition-none motion-reduce:transition-none"
