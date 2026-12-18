// Shared by the header, the transcript underlay, and its sticky offsets.
export const AGENT_CHAT_HEADER_HEIGHT = 35

// The outer gutter already supplies 16px on the left. When docked, reserve
// another 8px only until centering the 3xl column provides that space.
// Center the column between the sidebar and the inline card without reflow.
// With pl-4 and pr-5, the shift is (17.5rem card + 1rem inset - 0.25rem) / 2.
// Target the columns directly. Group variants emit a descendant wildcard
// that invalidates every node in a long transcript on a details change.
export const agentColumnClassName =
  "mx-auto max-w-3xl [[data-workspace-docked]_&]:ml-[max(--spacing(2),calc((100%_-_var(--container-3xl))/2))] " +
  "[[data-details-inline]_&]:-translate-x-[9.125rem] transition-[translate] duration-200 ease-out [[data-details-instant]_&]:transition-none motion-reduce:transition-none"
