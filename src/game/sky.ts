import * as THREE from 'three';
import { computeSunDirection, WeatherLightingConfig } from './weather';

export interface VolumetricSkyRig {
  skyMesh: THREE.Mesh;
  sunDirection: THREE.Vector3;
  applyWeather: (config: WeatherLightingConfig) => void;
  update: (time: number, cameraPosition: THREE.Vector3) => void;
  dispose: () => void;
}

const PHYSICAL_SKY_VERTEX_SHADER = `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const PHYSICAL_SKY_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uMidSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform float uMieStrength;
  uniform float uCloudCoverage;
  uniform vec3 uCloudLitColor;
  uniform vec3 uCloudShadowColor;
  uniform vec3 uGroundBounceColor;
  uniform float uIsEnvProbe;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float val = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      val += amp * noise(p);
      p = rot * p * 2.03 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return val;
  }

  // Henyey-Greenstein Mie phase function
  float hgPhase(float cosTheta, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 sunDir = normalize(uSunDir);
    float y = dir.y;
    float elev = max(y, 0.0);

    // 1. Physical Rayleigh atmospheric optical depth & vertical gradient
    float opticalDepth = 1.0 / (elev + 0.14);
    float rayleighMix = clamp(1.0 - exp(-opticalDepth * 0.24), 0.0, 1.0);
    vec3 sky = mix(uZenithColor, uMidSkyColor, smoothstep(0.08, 0.72, rayleighMix));
    sky = mix(sky, uHorizonColor, pow(1.0 - elev, 2.85));

    // Warm/cool horizon scatter band modulated by sun azimuth proximity
    float sunDot = dot(dir, sunDir);
    float sunCos = max(sunDot, 0.0);
    float horizonBelt = exp(-abs(y) * 9.5);
    float sunAzimuthGlow = pow(max(dot(normalize(vec3(dir.x, 0.0, dir.z) + 0.0001), normalize(vec3(sunDir.x, 0.0, sunDir.z) + 0.0001)), 0.0), 3.0);
    sky += uSunColor * horizonBelt * (0.16 + 0.42 * sunAzimuthGlow) * uMieStrength;

    // 2. Physical Mie forward scattering + glowing HDR solar disc
    float mieWide = hgPhase(sunDot, 0.72) * 0.18 * uMieStrength;
    float mieTight = hgPhase(sunDot, 0.92) * 0.075 * uMieStrength;
    float sunDisc = smoothstep(0.99905, 0.99972, sunCos) * uSunIntensity;
    float sunCorona = pow(sunCos, 160.0) * 0.45 * uSunIntensity * (0.35 + uMieStrength);

    // Suppress solar disc behind thick storm/overcast clouds
    float cloudSunAtten = 1.0 - smoothstep(0.65, 0.96, uCloudCoverage) * 0.88;
    sky += uSunColor * (mieWide + mieTight + (sunDisc + sunCorona) * cloudSunAtten);

    // 3. Multi-layered Volumetric-Style Clouds lit dynamically by uSunDir
    if (y > 0.012) {
      vec2 wind = vec2(uTime * 0.0042, uTime * 0.0018);
      vec2 uvLow = dir.xz / (y + 0.16) * 1.05 + wind;
      vec2 uvHigh = dir.xz / (y + 0.34) * 2.15 + wind * 1.45 + vec2(5.1, 2.7);

      float dLow = fbm(uvLow);
      float dHigh = fbm(uvHigh);
      float combined = dLow * 0.66 + dHigh * 0.34;

      // Coverage threshold shifts smoothly from crisp scattered cumulus to full rain deck
      float covThreshold = mix(0.62, 0.18, uCloudCoverage);
      float covSoftness = mix(0.28, 0.34, uCloudCoverage);
      float density = smoothstep(covThreshold, covThreshold + covSoftness, combined);

      // Directional sunlight self-shadowing (Beer-Lambert step along sun XZ)
      vec2 sunStep = normalize(sunDir.xz + vec2(0.0001)) * 0.085;
      float dSun = fbm(uvLow + sunStep);
      float lightTransmit = clamp(0.56 + (dLow - dSun) * 2.9 + (dHigh - 0.5) * 0.35, 0.12, 1.0);

      // Silver lining forward-scattering on cloud rims facing the sun
      float silverLining = pow(sunCos, 6.0) * (1.0 - density * 0.65) * (0.28 + uMieStrength * 0.55) * cloudSunAtten;

      vec3 cloudCol = mix(uCloudShadowColor, uCloudLitColor, lightTransmit);
      cloudCol += uSunColor * silverLining;

      // Distance aerial fade into horizon haze so clouds never clip sharply
      float horizonFade = smoothstep(0.012, 0.21, y);
      float cloudAlpha = density * horizonFade * mix(0.86, 0.96, uCloudCoverage);
      sky = mix(sky, cloudCol, cloudAlpha);
    } else {
      // Physically grounded lower hemisphere bounce for realistic IBL reflections & horizon continuity
      float below = smoothstep(0.012, -0.22, y);
      vec3 ground = mix(uHorizonColor * 0.72, uGroundBounceColor, below);
      // Slight asphalt specular strip in environment probe for car underside realism
      if (uIsEnvProbe > 0.5) {
        ground = mix(ground, uGroundBounceColor * 0.65, smoothstep(-0.1, -0.65, y));
      }
      sky = ground;
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

function createSkyUniforms(config: WeatherLightingConfig, isEnvProbe: boolean) {
  return {
    uTime: { value: 0 },
    uSunDir: { value: computeSunDirection(config.sunElevationDeg, config.sunAzimuthDeg) },
    uZenithColor: { value: new THREE.Color(config.zenithColor) },
    uMidSkyColor: { value: new THREE.Color(config.midSkyColor) },
    uHorizonColor: { value: new THREE.Color(config.horizonColor) },
    uSunColor: { value: new THREE.Color(config.sunColor) },
    uSunIntensity: { value: config.sunIntensity },
    uMieStrength: { value: config.mieStrength },
    uCloudCoverage: { value: config.cloudCoverage },
    uCloudLitColor: { value: new THREE.Color(config.cloudLitColor) },
    uCloudShadowColor: { value: new THREE.Color(config.cloudShadowColor) },
    uGroundBounceColor: { value: new THREE.Color(config.groundBounceColor) },
    uIsEnvProbe: { value: isEnvProbe ? 1.0 : 0.0 },
  };
}

function syncSkyUniforms(
  uniforms: ReturnType<typeof createSkyUniforms>,
  config: WeatherLightingConfig,
  sunOut: THREE.Vector3
) {
  computeSunDirection(config.sunElevationDeg, config.sunAzimuthDeg, sunOut);
  uniforms.uSunDir.value.copy(sunOut);
  uniforms.uZenithColor.value.setHex(config.zenithColor);
  uniforms.uMidSkyColor.value.setHex(config.midSkyColor);
  uniforms.uHorizonColor.value.setHex(config.horizonColor);
  uniforms.uSunColor.value.setHex(config.sunColor);
  uniforms.uSunIntensity.value = config.sunIntensity;
  uniforms.uMieStrength.value = config.mieStrength;
  uniforms.uCloudCoverage.value = config.cloudCoverage;
  uniforms.uCloudLitColor.value.setHex(config.cloudLitColor);
  uniforms.uCloudShadowColor.value.setHex(config.cloudShadowColor);
  uniforms.uGroundBounceColor.value.setHex(config.groundBounceColor);
}

/**
 * Physically Accurate Atmospheric Scattering Sky Dome (Rayleigh + Mie + Volumetric Clouds)
 * Supports live switching across Midday Sun, Golden Hour, Overcast Pro, and Heavy Rain.
 */
export function createVolumetricSky(
  initialConfig: WeatherLightingConfig
): VolumetricSkyRig {
  const skyGeo = new THREE.SphereGeometry(1500, 40, 28);
  const uniforms = createSkyUniforms(initialConfig, false);
  const sunDirection = uniforms.uSunDir.value.clone();

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false, // Preserve HDR solar disc luminance for ACES + selective bloom
    uniforms,
    vertexShader: PHYSICAL_SKY_VERTEX_SHADER,
    fragmentShader: PHYSICAL_SKY_FRAGMENT_SHADER,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;

  return {
    skyMesh,
    sunDirection,
    applyWeather: (config: WeatherLightingConfig) => {
      syncSkyUniforms(uniforms, config, sunDirection);
    },
    update: (time: number, cameraPosition: THREE.Vector3) => {
      uniforms.uTime.value = time;
      skyMesh.position.copy(cameraPosition);
    },
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
    },
  };
}

/**
 * High-Dynamic-Range Procedural IBL (PMREMGenerator) baked directly from the
 * physical atmospheric sky shader + ground bounce + HDR sun lobe so metallic clearcoat,
 * woven carbon fiber, helmet visors, and wet asphalt puddles reflect the live sky accurately.
 */
export function createWeatherEnvironment(
  renderer: THREE.WebGLRenderer,
  config: WeatherLightingConfig
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();

  const envScene = new THREE.Scene();

  // 1. Physical Sky & Ground Bounce Dome rendered into HDR cubemap
  const domeGeo = new THREE.SphereGeometry(60, 32, 20);
  const domeUniforms = createSkyUniforms(config, true);
  const isWetStorm = config.wetness > 0.5;
  // Bright overcast daytime storm PMREM so wet cars, clearcoat, and puddles glow with realistic sky reflections!
  domeUniforms.uSunIntensity.value = isWetStorm
    ? 0.65
    : Math.max(0.8, config.sunIntensity * 1.45);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    uniforms: domeUniforms,
    vertexShader: PHYSICAL_SKY_VERTEX_SHADER,
    fragmentShader: PHYSICAL_SKY_FRAGMENT_SHADER,
  });
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  envScene.add(domeMesh);

  // 2. Subtle sky reflection accent (omitted in Heavy Rain to prevent white puddle blowouts)
  const sunDir = computeSunDirection(config.sunElevationDeg, config.sunAzimuthDeg);
  let sunCardGeo: THREE.CircleGeometry | null = null;
  let sunCardMat: THREE.MeshBasicMaterial | null = null;
  if (!isWetStorm) {
    const accentCol = new THREE.Color(config.sunColor).multiplyScalar(
      config.id === 'golden' ? 2.4 : 1.75
    );
    sunCardGeo = new THREE.CircleGeometry(7.5, 24);
    sunCardMat = new THREE.MeshBasicMaterial({
      color: accentCol,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const sunCard = new THREE.Mesh(sunCardGeo, sunCardMat);
    sunCard.position.copy(sunDir).multiplyScalar(42);
    sunCard.lookAt(0, 0, 0);
    envScene.add(sunCard);
  }

  // 3. Cool opposite sky-fill card (bright diffuse overcast bounce in rain so cars & tarmac stay glossy and legible)
  const fillCol = new THREE.Color(
    isWetStorm ? 0x9cb0c7 : config.hemiSkyColor
  ).multiplyScalar(isWetStorm ? 1.12 : 0.95);
  const fillCardGeo = new THREE.PlaneGeometry(28, 12);
  const fillCardMat = new THREE.MeshBasicMaterial({
    color: fillCol,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const fillCard = new THREE.Mesh(fillCardGeo, fillCardMat);
  fillCard.position.set(-sunDir.x * 36, 16, -sunDir.z * 36);
  fillCard.lookAt(0, 0, 0);
  envScene.add(fillCard);

  const rt = pmrem.fromScene(envScene, isWetStorm ? 0.04 : 0.025);

  domeGeo.dispose();
  domeMat.dispose();
  sunCardGeo?.dispose();
  sunCardMat?.dispose();
  fillCardGeo.dispose();
  fillCardMat.dispose();
  pmrem.dispose();

  return rt.texture;
}
