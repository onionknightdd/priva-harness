import type RFB from "@novnc/novnc"

type Surface = Pick<RFB, "blur" | "viewOnly" | "focusOnClick" | "background" | "scaleViewport" | "resizeSession" | "disconnect">

export function configureSurface(client: Surface, viewOnly: boolean, background = "var(--background)") {
  client.scaleViewport = true
  client.resizeSession = false
  client.focusOnClick = true
  client.viewOnly = viewOnly
  client.background = background
}

export function disconnectSurface(client: Surface) {
  // Release held keys while the connection can still send input.
  client.blur()
  client.viewOnly = true
  client.disconnect()
}
