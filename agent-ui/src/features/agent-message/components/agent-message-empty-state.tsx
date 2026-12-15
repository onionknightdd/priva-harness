import { SparklesIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"

export function AgentMessageEmptyState() {
  const { t } = useTranslation()

  return (
    <Empty className="flex-none p-0">
      <EmptyHeader>
        <EmptyTitle className="flex items-center gap-2 [&_svg]:size-5">
          <SparklesIcon aria-hidden />
          {t("agentMessage.emptyTitle")}
        </EmptyTitle>
      </EmptyHeader>
    </Empty>
  )
}
