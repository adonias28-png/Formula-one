import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GraphicsTier } from './types';
import { WeatherLightingConfig } from './weather';

export interface PostProcessPipeline {
  composer: EffectComposer;
  setSize: (width: number, height: number, tier: GraphicsTier, effectiveDpr: number) => void;
  getRenderTargetSize: (target: THREE.Vector2) => void;
  applyWeather: (config: WeatherLightingConfig) => void;
  updateUniforms: (
    speedKmh: number,
    drsActive: boolean,
    time: number,
    sunScreenPos: THREE.Vector2,
    sunVisibility: number,
    suppressRain?: boolean
  ) => void;
  render: () => void;
  dispose: () => void;
}

/**
 * Unified Next-Gen Filmic Broadcast Post-Processing Shader (single pass for mobile speed):
 * - Animated refracting water droplets trickling down camera lens in Heavy Rain
 * - Peripheral-only capped speed-based radial motion blur above 265 km/h
 * - Broadcast Filmic Color Grading (crisp deep blacks, balanced highlights, selective foliage desaturation)
 * - Subtle edge vignette (zero bloom glare)
 */
const FilmicBroadcastShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0.0 },
    uMotionBlur: { value: 0.0 },
    uRainIntensity: { value: 0.0 },
    uSpeedNorm: { value: 0.0 },
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.75) },
    uSunVisibility: { value: 0.0 },
    uAspect: { value: 1.77 },
    uGradeTint: { value: new THREE.Vector3(1.01, 1.0, 0.99) },
    uGradeContrast: { value: 1.06 },
    uGradeSaturation: { value: 0.98 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uMotionBlur;
    uniform float uRainIntensity;
    uniform float uSpeedNorm;
    uniform vec2 uSunScreenPos;
    uniform float uSunVisibility;
    uniform float uAspect;
    uniform vec3 uGradeTint;
    uniform float uGradeContrast;
    uniform float uGradeSaturation;
    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;
      vec2 center = vec2(0.5, 0.54);
      vec2 dir = uv - center;
      float dist = length(dir);

      // 1. Crisp Peripheral-Only Motion Blur (>275 km/h — disabled in rain & center stays 100% razor-sharp)
      vec3 col = vec3(0.0);
      float blurAmt = uMotionBlur * (1.0 - uRainIntensity * 0.85);
      if (blurAmt > 0.002) {
        float edgeMask = smoothstep(0.48, 0.92, dist);
        vec2 stepVec = dir * blurAmt * edgeMask * 0.007;
        col += texture2D(tDiffuse, uv).rgb * 0.48;
        col += texture2D(tDiffuse, clamp(uv - stepVec * 0.5, 0.001, 0.999)).rgb * 0.24;
        col += texture2D(tDiffuse, clamp(uv - stepVec * 1.0, 0.001, 0.999)).rgb * 0.16;
        col += texture2D(tDiffuse, clamp(uv - stepVec * 1.5, 0.001, 0.999)).rgb * 0.12;
      } else {
        col = texture2D(tDiffuse, uv).rgb;
        // 1b. Adaptive Center Micro-Sharpening (crisp asphalt micro-grain, carbon weave & curbs)
        vec2 px = vec2(1.0 / max(640.0, uAspect * 720.0), 1.0 / 720.0);
        vec3 n = texture2D(tDiffuse, clamp(uv + vec2(0.0, px.y), 0.001, 0.999)).rgb;
        vec3 s = texture2D(tDiffuse, clamp(uv - vec2(0.0, px.y), 0.001, 0.999)).rgb;
        vec3 e = texture2D(tDiffuse, clamp(uv + vec2(px.x, 0.0), 0.001, 0.999)).rgb;
        vec3 w = texture2D(tDiffuse, clamp(uv - vec2(px.x, 0.0), 0.001, 0.999)).rgb;
        vec3 blurCross = (n + s + e + w) * 0.25;
        float sharpAmt = 0.22 * (1.0 - smoothstep(0.35, 0.9, dist));
        col = max(vec3(0.0), col + (col - blurCross) * sharpAmt);
      }

      // 1c. Subtle Selective HDR Specular Highlight Glow (only LEDs, rain light, brake glow & clearcoat sun glints)
      float hdrLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      if (hdrLuma > 1.05) {
        float glowBoost = min(0.26, (hdrLuma - 1.05) * 0.22);
        col += col * glowBoost;
      }

      // 2. Discreet Solar Lens Warm Halo only when looking directly toward the sun
      if (uSunVisibility > 0.02) {
        vec2 sunVec = uv - uSunScreenPos;
        float sunDist = length(vec2(sunVec.x * uAspect, sunVec.y));
        float halo = exp(-sunDist * 7.0) * 0.08 * uSunVisibility;
        col += vec3(1.0, 0.9, 0.74) * halo;
      }

      // 3. Broadcast Filmic Color Grading (GT7 / F1 24 inspired)
      // 3a. Selective realistic foliage green desaturation
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float greenDominance = clamp((col.g - max(col.r, col.b)) * 3.8, 0.0, 1.0);
      vec3 desaturatedGreen = mix(col, vec3(luma * 1.02, luma * 1.01, luma * 0.95), greenDominance * 0.34);
      col = desaturatedGreen;

      // 3b. Crisp deep blacks & balanced highlight response
      col *= uGradeTint;
      col = max(vec3(0.0), col - vec3(0.006)) * 1.008;
      col = pow(max(col, vec3(0.0001)), vec3(uGradeContrast));

      // Global saturation calibration
      float lumaPost = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lumaPost), col, uGradeSaturation);

      // 4. Subtle Edge Vignette
      float vig = 1.0 - smoothstep(0.64, 1.2, dist) * 0.12;
      col *= vig;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * Clean Filmic Post-Processing Pipeline (Bloom and blurry lens droplets completely disabled):
 * 1) RenderPass (HDR linear scene)
 * 2) Single Unified Filmic Broadcast Pass (Color Grading, Foliage Desaturation,
 *    Subtle Peripheral Motion Blur >275 km/h, Vignette)
 * 3) ACESFilmicToneMapping + sRGB OutputPass
 */
export function createPostProcessPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  tier: GraphicsTier,
  effectiveDpr: number
): PostProcessPipeline {
  const composer = new EffectComposer(renderer);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // Single unified Filmic Color Grading pass (NO bloom, NO blurry raindrop overlay)
  const filmicPass = new ShaderPass(FilmicBroadcastShader);
  composer.addPass(filmicPass);

  // Final ACES Filmic ToneMapping + sRGB OutputPass
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const setSize = (w: number, h: number, _t: GraphicsTier, dpr: number) => {
    const safeW = Math.max(1, w);
    const safeH = Math.max(1, h);
    composer.setPixelRatio(Math.max(1.0, dpr));
    composer.setSize(safeW, safeH);

    filmicPass.uniforms.uAspect.value = safeW / safeH;
  };

  let activeRainIntensity = 0;

  const applyWeather = (config: WeatherLightingConfig) => {
    activeRainIntensity = config.rainIntensity;
    filmicPass.uniforms.uRainIntensity.value = config.rainIntensity;
    filmicPass.uniforms.uGradeTint.value.set(
      config.gradeTint[0],
      config.gradeTint[1],
      config.gradeTint[2]
    );
    filmicPass.uniforms.uGradeContrast.value = config.gradeContrast;
    filmicPass.uniforms.uGradeSaturation.value = config.gradeSaturation;
  };

  setSize(width, height, tier, effectiveDpr);

  return {
    composer,
    setSize,
    applyWeather,
    getRenderTargetSize: (target: THREE.Vector2) => {
      target.set(composer.renderTarget1.width, composer.renderTarget1.height);
    },
    updateUniforms: (
      speedKmh: number,
      drsActive: boolean,
      time: number,
      sunScreenPos: THREE.Vector2,
      sunVisibility: number,
      suppressRain = false
    ) => {
      // Subtle peripheral motion blur activates gently above 275 km/h (keeps braking boards & wet track crisp)
      const speedFactor = THREE.MathUtils.clamp((speedKmh - 275) / 80, 0, 1);
      filmicPass.uniforms.uMotionBlur.value = Math.min(
        0.45,
        speedFactor * speedFactor * (drsActive ? 0.45 : 0.34)
      );
      filmicPass.uniforms.uSpeedNorm.value = THREE.MathUtils.clamp(speedKmh / 335, 0, 1);
      filmicPass.uniforms.uTime.value = time;
      filmicPass.uniforms.uSunScreenPos.value.copy(sunScreenPos);
      filmicPass.uniforms.uSunVisibility.value = sunVisibility;
      filmicPass.uniforms.uRainIntensity.value = suppressRain ? 0 : activeRainIntensity;
    },
    render: () => {
      composer.render();
    },
    dispose: () => {
      composer.dispose();
    },
  };
}
