// End-to-end fixture only. No page shell or workbench is installed in the app.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const requireRunner = createRequire(new URL('../../../services/agent-runner/ts/package.json', import.meta.url))
const puppeteer = requireRunner('puppeteer-core')
const { WebSocketServer, createWebSocketStream } = requireRunner('ws')
const novnc = new URL('../../../agent-ui/node_modules/@novnc/novnc/', import.meta.url)
const [container, output, app] = process.argv.slice(2)
assert(['blender', 'freecad'].includes(app))
let endpoint = 'watch'
assert.match(container, /^priva-3d-stream-probe-[a-z\d-]+$/)
mkdirSync(output, { recursive: true })
const dockerArgs = ['exec', '-u', 'node', '-e', 'DISPLAY=:100', '-e', 'XAUTHORITY=/tmp/native/Xauthority', container]
const run = (...args) => execFileSync('docker', [...dockerArgs, ...args], { encoding: 'utf8', timeout: 10000 }).trim()
const inspect = (command = 'inspect') => JSON.parse(run('bash', '-ec', `cd /tmp/native
  test ! -f reply
  printf %s "$1" >pending && mv pending request
  for i in {1..100}; do if test -f reply; then cat reply; rm reply; exit 0; fi; sleep .05; done
  exit 1`, 'inspect', command))
const screen = () => run('wmctrl', '-lG')
const path = '/' + randomUUID()
const server = createServer((req, res) => {
  if (req.url === '/') return res.writeHead(200, {'Content-Type':'text/html'}).end('<!doctype html><body style="margin:0;height:100vh"></body>')
  if (req.url === '/favicon.ico') return res.writeHead(204).end()
  if (!/^\/(core|vendor)\/[A-Za-z0-9_./-]+\.js$/.test(req.url) || req.url.includes('..')) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': 'text/javascript' })
  createReadStream(new URL(req.url.slice(1), novnc)).on('error', () => res.destroy()).pipe(res)
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`
const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 })
const bridges = new Set()
server.on('upgrade', (request, socket, head) => {
  if (request.headers.origin !== origin || request.url !== path || bridges.size) return socket.destroy()
  wss.handleUpgrade(request, socket, head, ws => {
    const relay = spawn('docker', ['exec', '-i', '-u', 'node', container, 'node', '-e', `
      const socket = require('node:net').connect('/tmp/native/run/${endpoint}')
      process.stdin.pipe(socket).pipe(process.stdout)
      socket.on('close', () => process.exit())`])
    bridges.add(relay)
    const stream = createWebSocketStream(ws)
    stream.on('error', () => ws.terminate())
    relay.stderr.pipe(process.stderr)
    relay.stdin.on('error', () => ws.terminate())
    stream.pipe(relay.stdin)
    relay.stdout.pipe(stream)
    ws.once('close', () => relay.stdin.end())
    relay.once('exit', () => { bridges.delete(relay); ws.close() })
  })
})
const result = { windows: screen(), resolution: '1280x800' }
let browser
try {
  const sockets = run('cat', '/proc/net/tcp', '/proc/net/tcp6')
  assert(!sockets.split('\n').some(line => line.trim().split(/\s+/)[3] === '0A'), sockets)
  assert.match(result.windows, /\s0\s+0\s+1280\s+800\s+/)
  assert.match(result.windows, app === 'blender' ? /Camera.*Blender/ : /Mount-left.*FreeCAD/)
  assert.equal(result.windows.split('\n').length, 1)
  browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', console.error)
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
  await page.setViewport({ width: 1280, height: 800 })
  const shot = async name => page.screenshot({ path: resolve(output, `${name}.png`) })
  const attach = async () => {
    await page.goto(origin)
    await page.evaluate(async path => {
      const RFB = (await import('/core/rfb.js')).default
      const rfb = new RFB(document.body, `ws://${location.host}${path}`)
      rfb.scaleViewport = true
      rfb.resizeSession = false
      rfb.focusOnClick = true
      window.rfb = rfb
      rfb.addEventListener('connect', () => { window.connected = true })
      window.sample = () => {
        const c = document.querySelector('canvas')
        if (!c || c.width !== 1280) return {}
        const pixels = c.getContext('2d').getImageData(0, 0, 1280, 800).data
        let blue = 0, white = 0
        for (let i = 0; i < pixels.length; i += 64) {
          if (pixels[i+2] - pixels[i] > 46) blue++
          if (pixels[i] > 150 && pixels[i+1] > 140) white++
        }
        return {blue, white}
      }
    }, path)
    await page.waitForFunction(() => window.connected && window.sample().white > 150)
    await delay(450)
  }
  const detach = async () => {
    await page.evaluate(() => { window.rfb.blur(); window.rfb.disconnect() })
    for (let i=0; i<60 && bridges.size; i++) await delay(50)
    assert.equal(bridges.size, 0)
  }
  await attach()
  if (app === 'freecad') {
    await delay(1200)
    result.pixels = await page.evaluate(() => window.sample())
    await shot('07-freecad')
    await detach()
  } else {
    // The browser sends real input even while the server only allows viewing.
    assert.equal(await page.evaluate(() => window.rfb.viewOnly), false)
    const watching = inspect()
    await page.mouse.move(480, 385)
    await page.evaluate(() => window.rfb.focus())
    await page.keyboard.press('Tab')
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(620, 400, { steps: 12 })
    await page.mouse.up({ button: 'middle' })
    await delay(600)
    assert.deepEqual(inspect(), watching)
    result.readOnlyInputBlocked = true
    await detach()
    endpoint = 'screen'
    await attach()
    result.initial = inspect()
    assert.equal(result.initial.mode, 'OBJECT')
    await shot('01-native')
    await page.mouse.move(480, 385)
    await page.evaluate(() => window.rfb.focus())
    await page.keyboard.press('Tab')
    await delay(550)
    result.keyboard = inspect().mode
    await shot('02-edit')
    assert.equal(result.keyboard, 'EDIT')
    await page.keyboard.press('Tab')
    await delay(500)
    assert.equal(inspect().mode, 'OBJECT')
    await page.mouse.down({ button: 'middle' })
    await page.evaluate(() => {
      const c = document.querySelector('canvas').getContext('2d')
      let previous, samples=0, updates=0
      window.t0 = performance.now()
      const frame = () => {
        const pixels = c.getImageData(225, 390, 580, 1).data
        let value = 0
        for (let i=0; i<pixels.length; i+=16) value += pixels[i]
        if (previous !== undefined && value !== previous) updates++
        previous = value
        samples++
        window.metric = { samples, updates, durationMs: Math.round(performance.now()-window.t0) }
        if (!window.stopSampling) requestAnimationFrame(frame)
      }
      frame()
    })
    for (let i=1; i<=84; i++) {
      await page.mouse.move(480 + 64*Math.sin(i/13) + i*.5, 385 + 35*Math.sin(i/10))
      await delay(24)
    }
    await page.mouse.up({ button: 'middle' })
    result.drag = await page.evaluate(() => { window.stopSampling=true; return window.metric })
    await delay(600)
    result.afterOrbit = inspect()
    assert.notDeepEqual(result.afterOrbit.rotation, result.initial.rotation)
    assert(result.drag.updates > 0)
    await shot('03-orbit')
    const before = await page.evaluate(() => window.sample())
    result.modified = inspect('finish')
    assert.equal(result.modified.pid, result.initial.pid)
    await page.waitForFunction(n => window.sample().blue > n + 250, {}, before.blue)
    await delay(350)
    result.color = { before, after: await page.evaluate(() => window.sample()) }
    await shot('04-live')
    inspect('save')
    await detach()
    result.detached = inspect()
    await attach()
    result.reconnected = inspect()
    assert.deepEqual(result.reconnected, result.detached)
    assert.equal(result.reconnected.pid, result.initial.pid)
    assert.deepEqual(result.reconnected.color, result.modified.color)
    await page.waitForFunction(n => window.sample().blue > n + 250, {}, before.blue)
    await shot('05-reconnect')
    inspect('preferences')
    await delay(1200)
    result.popup = screen()
    await shot('06-preferences')
    assert.match(result.popup, /Preferences/)
    assert.equal(inspect().windows, 2)
    result.rssKiB = run('ps', '-C', 'blender,Xvfb,xfwm4,x11vnc', '-o', 'comm=,rss=')
    await detach()
  }
  console.log(JSON.stringify(result, null, 2))
  writeFileSync(resolve(output, app === 'blender' ? 'probe.json' : 'freecad.json'), JSON.stringify(result, null, 2)+'\n')
} finally {
  if (browser) await browser.close()
  for (const bridge of bridges) bridge.kill()
  wss.close()
  server.close()
}
