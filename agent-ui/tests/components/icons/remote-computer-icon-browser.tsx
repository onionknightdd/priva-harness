import { MotionConfig } from "motion/react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { AnimatedRemoteComputerIcon, RemoteComputerIcon } from "@/components/icons/remote-computer-icon"
import "@/index.css"

const host = document.querySelector("#icons")!
const result = document.querySelector("#results")!
const root = createRoot(host)
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
flushSync(() => root.render(
  <>
    {["light", "dark"].map(theme => (
      <section key={theme} className={`${theme} flex items-center gap-4 bg-background p-4 text-foreground`}>
        <RemoteComputerIcon size={48} />
        <AnimatedRemoteComputerIcon size={48} />
        <RemoteComputerIcon />
        <AnimatedRemoteComputerIcon className="size-(--text-ui)" />
        <MotionConfig reducedMotion="always"><AnimatedRemoteComputerIcon /></MotionConfig>
        <span inert><AnimatedRemoteComputerIcon /></span>
      </section>
    ))}
  </>
))

function check(condition: boolean, message: string) {
  if (!condition) throw new Error(message)
}

try {
  const gradients = host.querySelectorAll("linearGradient")
  check(new Set(Array.from(gradients, gradient => gradient.id)).size === 24, "Each icon needs two independent gradients")
  const palettes = new Set<string>()
  for (const section of host.querySelectorAll("section")) {
    const icons = section.querySelectorAll<SVGSVGElement>('svg[data-icon="remote computer"]')
    check(icons.length === 6, "Both variants share the remote computer name")
    check(icons[2].getBoundingClientRect().width === 16 && icons[3].getBoundingClientRect().width === 15, "Default and CSS sizes")
    icons.forEach((icon, index) => {
      const cloud = icon.querySelector("path")!
      const [screenPaint, cloudPaint] = icon.querySelectorAll("linearGradient")
      check(getComputedStyle(icon.querySelector("rect")!).stroke.includes(screenPaint.id), "Screen uses its own gradient")
      check(getComputedStyle(cloud).fill.includes(cloudPaint.id), "Cloud uses its own gradient")
      palettes.add(Array.from(icon.querySelectorAll("stop"), stop => getComputedStyle(stop).stopColor).join())
      const motions = icon.getAnimations({ subtree: true })
      const moving = !reduced && (index === 1 || index === 3)
      check(motions.length === Number(moving), "Static, reduced motion and inert icons stay still")
      if (moving) {
        const effect = motions[0].effect as KeyframeEffect
        check(effect.target === cloud && effect.getTiming().duration === 3000, "Only the cloud floats, once every three seconds")
      }
    })
  }
  check(palettes.size === 2, "Static and animated icons share a palette per theme")
  result.textContent = "PASS"
} catch (error) {
  result.textContent = "FAIL " + String(error)
}
