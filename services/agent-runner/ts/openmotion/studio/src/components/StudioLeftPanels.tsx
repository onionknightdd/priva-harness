// Priva exposes the local composition, asset and manual caption panels.
import { memo, type ReactNode } from "react";
import { CaptionsPanel } from "../motion/CaptionsPanel";
import { AssetsTab } from "./sidebar/AssetsTab";
import { CompositionsPanel } from "./sidebar/CompositionsPanel";
import { Dock } from "./dock/Dock";
import { useStudioShellContext } from "../contexts/StudioContext";
import { useFileManagerContext } from "../contexts/FileManagerContext";

interface StudioLeftPanelsProps {
  onSelectComposition: (comp: string) => void;
  lintFindingsByFile?: Map<string, { count: number; messages: string[] }>;
  onAddAssetToTimeline?: (path: string) => unknown;
}

function PanelColumn({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

export const StudioLeftPanels = memo(function StudioLeftPanels({
  onSelectComposition,
  lintFindingsByFile,
  onAddAssetToTimeline,
}: StudioLeftPanelsProps) {
  const { projectId, renderQueue } = useStudioShellContext();
  const { compositions, assets, assetNames, handleRenameAsset, handleDeleteFile, handleImportFiles } =
    useFileManagerContext();

  return (
    <>
      <Dock.Panel id="compositions">
        <PanelColumn>
          <CompositionsPanel
            projectId={projectId}
            compositions={compositions}
            onSelect={onSelectComposition}
            isRendering={renderQueue.isRendering}
            lintFindingsByFile={lintFindingsByFile}
          />
        </PanelColumn>
      </Dock.Panel>
      <Dock.Panel id="assets">
        <PanelColumn>
          <AssetsTab
            projectId={projectId}
            assets={assets}
            onImport={async (files, entryPoint) => { await handleImportFiles(files, undefined, entryPoint); }}
            onDelete={handleDeleteFile}
            assetNames={assetNames}
            onRename={handleRenameAsset}
            onAddAssetToTimeline={onAddAssetToTimeline}
          />
        </PanelColumn>
      </Dock.Panel>
      <Dock.Panel id="captions"><CaptionsPanel /></Dock.Panel>
    </>
  );
});
