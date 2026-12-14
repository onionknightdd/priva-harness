import * as React from "react"
import { useTheme } from "next-themes"
import type { TokensResult } from "shiki"

import {
  highlightSource,
  type SourceHighlightTheme,
  type SourceLanguage,
} from "./shiki-highlighter"
import { getSourceLanguage } from "./source-language"

type HighlightedSource = {
  code: string
  language: SourceLanguage
  result: TokensResult
  theme: SourceHighlightTheme
}

export function useSourceHighlight(content: string, fileName: string, highlight: boolean) {
  const { resolvedTheme } = useTheme()
  const language = highlight ? getSourceLanguage(fileName) : null
  const theme: SourceHighlightTheme =
    resolvedTheme === "dark" ? "github-dark" : "github-light"
  const [highlightedSource, setHighlightedSource] =
    React.useState<HighlightedSource | null>(null)

  React.useEffect(() => {
    if (!language) {
      setHighlightedSource(null)
      return
    }

    let active = true

    void highlightSource(content, language, theme)
      .then((result) => {
        if (!active) {
          return
        }

        React.startTransition(() => {
          setHighlightedSource({
            code: content,
            language,
            result,
            theme,
          })
        })
      })
      .catch((error: unknown) => {
        if (!active) {
          return
        }

        setHighlightedSource(null)
        console.error(
          `Shiki could not highlight ${fileName} as ${language}.`,
          error
        )
      })

    return () => {
      active = false
    }
  }, [content, fileName, language, theme])

  const currentHighlight =
    highlightedSource?.code === content &&
    highlightedSource.language === language &&
    highlightedSource.theme === theme
      ? highlightedSource.result
      : null

  return { language, currentHighlight }
}
