import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { ThemeProvider } from "next-themes"
import App from "@/App"
import i18n from "@/i18n"
import "@/index.css"
import { installProjectDirectoryFixtures } from "../project-directory/project-directory-fixtures"

await i18n.changeLanguage("zh-CN")
const fixtures = installProjectDirectoryFixtures(true)
const timer = setInterval(() => {
  const socket = fixtures.sockets[0]
  const init = socket?.sent[0]
  if (!init) return
  clearInterval(timer)
  const sessionId = socket.bindSession()
  document.body.dataset.session = JSON.stringify({ provider: init.harness, sessionId })
  socket.reply({ v: 2, type: "run.completed", sessionId, runId: init.runId, streamId: "stream-" + sessionId, seq: 2 })
}, 80)
createRoot(document.getElementById("root")!).render(<StrictMode><ThemeProvider attribute="class" forcedTheme="light"><App /></ThemeProvider></StrictMode>)
