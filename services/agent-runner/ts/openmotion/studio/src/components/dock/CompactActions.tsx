import type { ReactNode } from "react";
import { IconButton } from "open-design-ui/icon-button";
import { DotsThree } from "../../icons/RemixIcons";
import { Popover } from "../ui/Popover";
import { useCompact } from "./CompactPanels";

/** Keep the same controls, commands and key bindings at every width. */
export function CompactActions({ label, children }: { label: string; children: ReactNode }) {
  const compact = useCompact(state => state.enabled);
  if (!compact) return <>{children}</>;
  return (
    <Popover side="top" aria-label={label} tooltip={label}
      trigger={<IconButton variant="plain" type="button" aria-label={label} icon={<DotsThree size={16} />} />}>
      <div className="workbench-extra-tools">{children}</div>
    </Popover>
  );
}
