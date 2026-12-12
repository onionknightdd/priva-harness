import {
  Color, DepthTexture, DoubleSide, Matrix4, MeshNormalMaterial, NearestFilter, ShaderMaterial, Vector2,
  WebGLRenderTarget, type Scene, type WebGLRenderer,
} from "three"
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js"
import type { ModelCamera } from "./model-camera"

const fragmentShader = `
  uniform sampler2D normals;
  uniform highp sampler2D depths;
  uniform mat4 inverseProjection;
  uniform vec2 texel;
  uniform float pixelRatio;
  uniform float creaseCosine;
  uniform bool drawing;
  uniform vec3 ink;
  varying vec2 screenUV;

  vec3 viewPosition(vec2 coord, float depth) {
    vec4 projected = inverseProjection * vec4(vec3(coord, depth) * 2.0 - 1.0, 1.0);
    return projected.xyz / projected.w;
  }

  vec3 viewNormal(vec2 coord) {
    return normalize(texture2D(normals, coord).rgb * 2.0 - 1.0);
  }

  vec2 sampleAt(vec2 offset) {
    return clamp(screenUV + texel * round(offset), texel * 0.5, 1.0 - texel * 0.5);
  }

  void main() {
    float depth = texture2D(depths, screenUV).r;
    if (depth >= 1.0) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, drawing ? 1.0 : 0.0);
      return;
    }
    vec3 position = viewPosition(screenUV, depth);
    vec3 normal = viewNormal(screenUV);
    float pixel = length(viewPosition(screenUV + vec2(texel.x, 0.0), depth) - position);
    float crease = 0.0;
    float contour = 0.0;
    float occlusion = 0.0;
    for (int index = 0; index < 8; index++) {
      float angle = float(index) * 0.7853981634;
      vec2 direction = vec2(cos(angle), sin(angle));
      vec2 neighbor = sampleAt(direction * pixelRatio);
      float adjacent = texture2D(depths, neighbor).r;
      if (adjacent >= 1.0) {
        contour += 1.0;
      } else {
        vec3 delta = viewPosition(neighbor, adjacent) - position;
        float gap = abs(dot(normal, delta)) / (pixel * pixelRatio);
        contour += smoothstep(2.0, 5.0, gap);
        if (dot(normal, viewNormal(neighbor)) <= creaseCosine) crease += 1.0;
      }
      if (!drawing) {
        for (int ring = 1; ring <= 2; ring++) {
          float radius = float(ring * ring) * 3.5 * pixelRatio;
          vec2 coord = sampleAt(direction * radius);
          float sampleDepth = texture2D(depths, coord).r;
          if (sampleDepth >= 1.0) continue;
          vec3 offset = viewPosition(coord, sampleDepth) - position;
          float distanceToSample = length(offset);
          float weight = 1.0 - smoothstep(12.0, 55.0, distanceToSample / (pixel * pixelRatio));
          occlusion += max(0.0, dot(normal, offset) / max(distanceToSample, pixel) - 0.055) * weight;
        }
      }
    }
    if (drawing) {
      gl_FragColor = vec4(max(crease, contour), 1.0, 0.0, 1.0);
    } else {
      float shade = max(smoothstep(0.0, 3.5, crease) * 0.54, smoothstep(0.0, 3.5, contour) * 0.8);
      gl_FragColor = vec4(ink, min(0.9, shade + occlusion * 0.105));
      #include <colorspace_fragment>
    }
  }
`

export class EngineeringPass {
  private readonly surfaces = new WebGLRenderTarget(1, 1, {
    minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(1, 1),
  })
  private readonly normalMaterial = new MeshNormalMaterial({ flatShading: true, side: DoubleSide })
  private readonly material = new ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: {
      normals: { value: this.surfaces.texture }, depths: { value: this.surfaces.depthTexture },
      inverseProjection: { value: new Matrix4() }, texel: { value: new Vector2() },
      pixelRatio: { value: 1 }, creaseCosine: { value: Math.cos(22 * Math.PI / 180) },
      drawing: { value: false }, ink: { value: new Color() },
    },
    vertexShader: `
      varying vec2 screenUV;
      void main() {
        screenUV = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader,
  })
  private readonly screen = new FullScreenQuad(this.material)

  render(renderer: WebGLRenderer, scene: Scene, camera: ModelCamera, width: number, height: number, ink: Color, drawing?: WebGLRenderTarget) {
    const target = renderer.getRenderTarget()
    const override = scene.overrideMaterial
    const clear = renderer.autoClear
    this.surfaces.setSize(width, height)
    try {
      renderer.setRenderTarget(this.surfaces)
      scene.overrideMaterial = this.normalMaterial
      renderer.render(scene, camera)
      renderer.setRenderTarget(drawing ?? target)
      const uniforms = this.material.uniforms
      uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse)
      uniforms.texel.value.set(1 / width, 1 / height)
      uniforms.pixelRatio.value = drawing ? 1 : renderer.getPixelRatio()
      uniforms.ink.value.copy(ink)
      uniforms.drawing.value = Boolean(drawing)
      renderer.autoClear = false
      this.screen.render(renderer)
    } finally {
      scene.overrideMaterial = override
      renderer.autoClear = clear
      renderer.setRenderTarget(target)
    }
  }

  dispose() {
    this.surfaces.dispose()
    this.normalMaterial.dispose()
    this.material.dispose()
    this.screen.dispose()
  }
}
