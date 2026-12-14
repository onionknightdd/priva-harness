// Exercise GLB selection with the workspace's Three.js installation, without WebGL.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Raycaster, Vector3 } from '../../../agent-ui/node_modules/three/build/three.module.js'
import { GLTFLoader } from '../../../agent-ui/node_modules/three/examples/jsm/loaders/GLTFLoader.js'

const [container, output] = process.argv.slice(2)
assert.match(container, /^priva-3d-stream-probe-\d+$/)
const load = async (input, name, selection = []) => {
  execFileSync('docker', ['exec', '-u', 'node', '-e', 'HOME=/tmp/native', container,
    'env', '-u', 'DISPLAY', 'timeout', '40', 'blender', '-b', '--factory-startup', '--disable-autoexec',
    `/tmp/native/${input}.blend`, '--python-exit-code', '1', '--python', '/tmp/preview.py', '--', ...selection],
  { stdio: 'inherit' })
  for (const ext of ['blend', 'glb']) {
    const file = `${name}.${ext}`
    execFileSync('docker', ['cp', `${container}:/tmp/native/${file}`, resolve(output, file)])
  }
  const data = readFileSync(resolve(output, `${name}.glb`))
  const { scene } = await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '')
  scene.updateMatrixWorld(true)
  const materials = {}
  scene.traverse(obj => {
    if (!obj.isMesh) return
    const id = obj.userData.part_id
    assert.equal(typeof id, 'string')
    assert(!Object.hasOwn(materials, id))
    materials[id] = { color: obj.material.color.toArray(), roughness: obj.material.roughness }
  })
  assert.equal(Object.keys(materials).length, 8)
  const pick = y => {
    const ray = new Raycaster(new Vector3(.28, y, 3), new Vector3(0, 0, -1))
    return ray.intersectObject(scene, true)[0]?.object.userData.part_id
  }
  // The optical axis is 0.14 below the origin. Check both adjacent parts too.
  assert.equal(pick(-.14 + .89), 'Mount')
  assert.equal(pick(-.14 + .68), 'Barrel')
  return { id: pick(-.14 + .75), materials }
}
const before = await load('Camera', 'Preview')
assert.equal(before.id, 'Ring')
const after = await load('Preview', 'Finish', [before.id])
assert.equal(after.id, before.id)
const diff = Object.keys(before.materials).filter(id => JSON.stringify(before.materials[id]) !== JSON.stringify(after.materials[id]))
assert.deepEqual(diff, [before.id])
assert.equal(before.materials.Ring.roughness, .25)
assert(Math.abs(after.materials.Ring.roughness - .62) < 1e-5)
assert.notDeepEqual(after.materials.Ring.color, before.materials.Ring.color)
writeFileSync(resolve(output, 'selection.json'), JSON.stringify({ before, after, diff }, null, 2) + '\n')
