import {
  BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, FloatType, IntType,
  RGBFormat, ShaderMaterial,
} from "three"

// Draw each triangle once with hidden edges removed by the depth buffer. At
// subpixel spacing a constant line width would turn a dense mesh solid black.
const vertexShader = `
  #include <clipping_planes_pars_vertex>
  varying vec3 barycentric;
  varying vec3 viewPosition;
  #ifdef INDEXED
    attribute uint sourceIndex;
    uniform highp sampler2D positions;
  #endif
  void main() {
    #ifdef INDEXED
      int width = textureSize(positions, 0).x;
      int index = int(sourceIndex);
      vec3 point = texelFetch(positions, ivec2(index % width, index / width), 0).xyz;
    #else
      vec3 point = position;
    #endif
    vec4 mvPosition = modelViewMatrix * vec4(point, 1.0);
    viewPosition = mvPosition.xyz;
    barycentric = vec3(0.0);
    barycentric[gl_VertexID % 3] = 1.0;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`

const fragmentShader = `
  #include <clipping_planes_pars_fragment>
  varying vec3 barycentric;
  varying vec3 viewPosition;
  uniform vec3 ink;
  uniform vec3 paper;
  void main() {
    #include <clipping_planes_fragment>
    vec3 normal = normalize(cross(dFdx(viewPosition), dFdy(viewPosition)));
    float light = 0.20 + 0.80 * max(0.0, dot(normal, normalize(vec3(-0.42, 0.65, 0.9))));
    vec3 width = max(fwidth(barycentric), vec3(0.000001));
    vec3 interior = smoothstep(vec3(0.0), width * 0.85, barycentric);
    float edge = 1.0 - min(interior.x, min(interior.y, interior.z));
    float density = max(width.x, max(width.y, width.z));
    float weight = mix(0.98, 0.22, smoothstep(0.18, 1.3, density));
    gl_FragColor = vec4(mix(paper * light, ink, edge * weight), 1.0);
    #include <colorspace_fragment>
  }
`

function material(ink: Color, paper: Color, positions?: DataTexture) {
  return new ShaderMaterial({
    side: DoubleSide, clipping: true, toneMapped: false,
    vertexShader, fragmentShader, defines: positions ? { INDEXED: 1 } : {},
    uniforms: { ink: { value: ink }, paper: { value: paper }, positions: { value: positions } },
  })
}

/** Indexed draws reuse vertices, so gl_VertexID cannot identify the three
 * corners. Read vertex IDs in triangle order and look up each shared position
 * without expanding the mesh or generating a second list of every edge. */
export class ModelWireframe {
  private readonly ink = new Color(0x171717)
  private readonly paper = new Color(0xe8e8e8)
  private readonly plain = material(this.ink, this.paper)
  private readonly indexed = new Map<BufferGeometry, BufferGeometry>()
  private readonly surfaces = new Map<BufferAttribute, { texture: DataTexture; shader: ShaderMaterial }>()

  constructor(private maxTextureSize: number) {}

  setTheme(background: Color, foreground: Color) {
    this.ink.copy(foreground)
    this.paper.copy(background).lerp(foreground, background.r > foreground.r ? 0.12 : 0.22)
  }

  surface(source: BufferGeometry) {
    const index = source.index
    if (!index) return { geometry: source, material: this.plain }
    const attribute = source.getAttribute("position") as BufferAttribute
    let surface = this.surfaces.get(attribute)
    if (!surface) {
      const width = Math.min(attribute.count, this.maxTextureSize, 4096)
      const height = Math.ceil(attribute.count / width)
      if (height > this.maxTextureSize) throw new Error("Wireframe exceeds the device texture limit")
      const pixels = new Float32Array(width * height * 3)
      pixels.set(attribute.array)
      const texture = new DataTexture(pixels, width, height, RGBFormat, FloatType)
      texture.internalFormat = "RGB32F"
      texture.needsUpdate = true
      surface = { texture, shader: material(this.ink, this.paper, texture) }
      this.surfaces.set(attribute, surface)
    }
    let geometry = this.indexed.get(source)
    if (!geometry) {
      geometry = new BufferGeometry()
      const addresses = new BufferAttribute(index.array, 1)
      addresses.gpuType = IntType
      geometry.setAttribute("sourceIndex", addresses)
      geometry.setDrawRange(0, index.count)
      if (!source.boundingSphere) source.computeBoundingSphere()
      geometry.boundingSphere = source.boundingSphere
      this.indexed.set(source, geometry)
    }
    return { geometry, material: surface.shader }
  }

  clear() {
    for (const geometry of this.indexed.values()) geometry.dispose()
    for (const { texture, shader } of this.surfaces.values()) {
      texture.dispose()
      shader.dispose()
    }
    this.indexed.clear()
    this.surfaces.clear()
  }

  dispose() {
    this.clear()
    this.plain.dispose()
  }
}
