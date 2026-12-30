import * as THREE from 'three';

export interface RaceParticleSystem {
  group: THREE.Group;
  emitSmoke: (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => void;
  emitSparks: (pos: THREE.Vector3, vel: THREE.Vector3, count?: number) => void;
  emitDust: (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => void;
  emitGrassDirt: (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => void;
  emitWaterSpray: (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => void;
  emitPitAirPuff: (pos: THREE.Vector3, dirX: number, dirZ: number) => void;
  emitSlipstreamStreak: (
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    fwdX: number,
    fwdZ: number
  ) => void;
  emitHeatHaze: (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => void;
  setRainIntensity: (intensity: number) => void;
  update: (dt: number, cameraPos?: THREE.Vector3, focusVel?: THREE.Vector3) => void;
  reset: () => void;
  dispose: () => void;
}

interface Pool {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  maxCount: number;
  cursor: number;
  positions: Float32Array;
  velocities: Float32Array;
  ages: Float32Array;
  lifetimes: Float32Array;
  sizes: Float32Array;
  colors: Float32Array;
  gravity: number;
  drag: number;
  sizeGrowth: number;
}

function createPool(
  maxCount: number,
  spriteTex: THREE.Texture,
  additive: boolean,
  gravity: number,
  drag: number,
  sizeGrowth: number,
  hdrBoost: number
): Pool {
  const positions = new Float32Array(maxCount * 3);
  const velocities = new Float32Array(maxCount * 3);
  const ages = new Float32Array(maxCount);
  const lifetimes = new Float32Array(maxCount);
  const sizes = new Float32Array(maxCount);
  const colors = new Float32Array(maxCount * 3);

  for (let i = 0; i < maxCount; i++) {
    ages[i] = 10;
    lifetimes[i] = 1;
    positions[i * 3 + 1] = -999;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(maxCount), 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: !additive,
    uniforms: {
      uMap: { value: spriteTex },
      uHdrBoost: { value: hdrBoost },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      attribute vec3 aColor;
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        vAlpha = aAlpha;
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * (290.0 / max(-mvPosition.z, 1.0));
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uHdrBoost;
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        if (vAlpha <= 0.004) discard;
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float a = tex.a * vAlpha;
        if (a <= 0.004) discard;
        gl_FragColor = vec4(vColor * uHdrBoost, a);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;

  return {
    points,
    geometry,
    material,
    maxCount,
    cursor: 0,
    positions,
    velocities,
    ages,
    lifetimes,
    sizes,
    colors,
    gravity,
    drag,
    sizeGrowth,
  };
}

function spawnParticle(
  pool: Pool,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  life: number,
  size: number,
  r: number,
  g: number,
  b: number
) {
  const i = pool.cursor;
  pool.cursor = (pool.cursor + 1) % pool.maxCount;

  const i3 = i * 3;
  pool.positions[i3] = x;
  pool.positions[i3 + 1] = y;
  pool.positions[i3 + 2] = z;

  pool.velocities[i3] = vx;
  pool.velocities[i3 + 1] = vy;
  pool.velocities[i3 + 2] = vz;

  pool.ages[i] = 0;
  pool.lifetimes[i] = life;
  pool.sizes[i] = size;

  pool.colors[i3] = r;
  pool.colors[i3 + 1] = g;
  pool.colors[i3 + 2] = b;
}

function stepPool(pool: Pool, dt: number, maxAlpha: number) {
  const posAttr = pool.geometry.attributes.position as THREE.BufferAttribute;
  const sizeAttr = pool.geometry.attributes.aSize as THREE.BufferAttribute;
  const alphaAttr = pool.geometry.attributes.aAlpha as THREE.BufferAttribute;
  const colorAttr = pool.geometry.attributes.aColor as THREE.BufferAttribute;
  const alphas = alphaAttr.array as Float32Array;

  const damp = Math.exp(-pool.drag * dt);
  for (let i = 0; i < pool.maxCount; i++) {
    const age = pool.ages[i] + dt;
    pool.ages[i] = age;
    const life = pool.lifetimes[i];

    if (age >= life) {
      alphas[i] = 0;
      continue;
    }

    const t = age / life;
    const i3 = i * 3;

    pool.velocities[i3] *= damp;
    pool.velocities[i3 + 1] = pool.velocities[i3 + 1] * damp + pool.gravity * dt;
    pool.velocities[i3 + 2] *= damp;

    pool.positions[i3] += pool.velocities[i3] * dt;
    pool.positions[i3 + 1] += pool.velocities[i3 + 1] * dt;
    pool.positions[i3 + 2] += pool.velocities[i3 + 2] * dt;

    if (pool.gravity < -2 && pool.positions[i3 + 1] < 0.04) {
      pool.positions[i3 + 1] = 0.04;
      pool.velocities[i3 + 1] = Math.abs(pool.velocities[i3 + 1]) * 0.42;
    }

    pool.sizes[i] += pool.sizeGrowth * dt;
    const fadeIn = Math.min(1, t * 7);
    const fadeOut = 1 - t;
    alphas[i] = fadeIn * fadeOut * fadeOut * maxAlpha;
  }

  posAttr.needsUpdate = true;
  sizeAttr.needsUpdate = true;
  alphaAttr.needsUpdate = true;
  colorAttr.needsUpdate = true;
}

/**
 * Zero-GC GPU Particle & 3D Rain Volume System:
 * 1) Tire smoke under braking / hard cornering
 * 2) HDR titanium underbody skid-block sparks (selective bloom trigger)
 * 3) Off-track gravel & grass dirt kicks
 * 4) Heavy Rain rooster-tail water spray plumes behind every car
 * 5) 3D camera-centered falling rain streaks volume
 */
export function createRaceParticleSystem(
  particleSprite: THREE.Texture
): RaceParticleSystem {
  const group = new THREE.Group();

  const smokePool = createPool(280, particleSprite, false, 0.85, 2.2, 2.3, 1.0);
  const dustPool = createPool(240, particleSprite, false, 0.35, 2.4, 2.8, 1.0);
  const sprayPool = createPool(380, particleSprite, false, 0.45, 3.1, 1.85, 1.0);
  const sparkPool = createPool(280, particleSprite, true, -9.8, 1.2, -0.35, 3.1);
  const slipstreamPool = createPool(140, particleSprite, true, 0.0, 0.8, 0.45, 1.35);
  const heatHazePool = createPool(120, particleSprite, true, 1.15, 3.0, 1.8, 1.1);

  group.add(
    smokePool.points,
    dustPool.points,
    sprayPool.points,
    sparkPool.points,
    slipstreamPool.points,
    heatHazePool.points
  );

  // -------------------------------------------------------------------------
  // 3D FALLING RAIN STREAKS VOLUME (Zero-GC camera-wrapped LineSegments)
  // -------------------------------------------------------------------------
  const RAIN_COUNT = 680;
  const RAIN_BOX_XZ = 50;
  const RAIN_BOX_Y = 22;
  const rainOffsets = new Float32Array(RAIN_COUNT * 3); // relative x,y,z in [-half, +half]
  const rainSpeeds = new Float32Array(RAIN_COUNT);
  const rainVerts = new Float32Array(RAIN_COUNT * 2 * 3);

  for (let i = 0; i < RAIN_COUNT; i++) {
    rainOffsets[i * 3] = (Math.random() - 0.5) * RAIN_BOX_XZ;
    rainOffsets[i * 3 + 1] = Math.random() * RAIN_BOX_Y;
    rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * RAIN_BOX_XZ;
    rainSpeeds[i] = 26 + Math.random() * 12;
  }

  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainVerts, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0x6f8196,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  group.add(rainLines);

  let rainIntensity = 0;

  const setRainIntensity = (intensity: number) => {
    rainIntensity = THREE.MathUtils.clamp(intensity, 0, 1);
    rainLines.visible = rainIntensity > 0.02;
    rainMat.opacity = rainIntensity * 0.25;
  };

  const emitSmoke = (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => {
    const count = intensity > 0.7 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const shade = 0.84 + Math.random() * 0.12;
      spawnParticle(
        smokePool,
        pos.x + (Math.random() - 0.5) * 0.35,
        pos.y + 0.12 + Math.random() * 0.12,
        pos.z + (Math.random() - 0.5) * 0.35,
        vel.x * 0.25 + (Math.random() - 0.5) * 1.4,
        0.55 + Math.random() * 0.8,
        vel.z * 0.25 + (Math.random() - 0.5) * 1.4,
        0.48 + Math.random() * 0.35,
        0.55 + intensity * 0.55,
        shade,
        shade,
        shade * 1.02
      );
    }
  };

  const emitWaterSpray = (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => {
    // Subtle translucent slate-mist (#9aa6b5) so rival cars remain completely legible
    const variance = 0.94 + Math.random() * 0.12;
    spawnParticle(
      sprayPool,
      pos.x + (Math.random() - 0.5) * 0.32,
      pos.y + 0.08 + Math.random() * 0.14,
      pos.z + (Math.random() - 0.5) * 0.32,
      vel.x * 0.18 + (Math.random() - 0.5) * 1.45,
      0.52 + Math.random() * 0.88 * intensity,
      vel.z * 0.18 + (Math.random() - 0.5) * 1.45,
      0.26 + Math.random() * 0.16,
      0.38 + intensity * 0.44,
      0.604 * variance,
      0.651 * variance,
      0.710 * variance
    );
  };

  const emitSparks = (pos: THREE.Vector3, vel: THREE.Vector3, count = 3) => {
    for (let i = 0; i < count; i++) {
      const hot = Math.random();
      spawnParticle(
        sparkPool,
        pos.x + (Math.random() - 0.5) * 0.45,
        pos.y + 0.08,
        pos.z + (Math.random() - 0.5) * 0.3,
        vel.x * 0.45 + (Math.random() - 0.5) * 4.5,
        1.1 + Math.random() * 3.0,
        vel.z * 0.45 + (Math.random() - 0.5) * 4.5,
        0.22 + Math.random() * 0.24,
        0.24 + Math.random() * 0.2,
        1.0,
        0.55 + hot * 0.38,
        0.12 + hot * 0.25
      );
    }
  };

  const emitDust = (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => {
    const count = intensity > 0.6 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const tone = 0.62 + Math.random() * 0.16;
      spawnParticle(
        dustPool,
        pos.x + (Math.random() - 0.5) * 0.6,
        pos.y + 0.14,
        pos.z + (Math.random() - 0.5) * 0.6,
        vel.x * 0.22 + (Math.random() - 0.5) * 2.2,
        0.9 + Math.random() * 1.4,
        vel.z * 0.22 + (Math.random() - 0.5) * 2.2,
        0.55 + Math.random() * 0.4,
        0.75 + intensity * 0.7,
        tone * 1.05,
        tone * 0.92,
        tone * 0.68
      );
    }
  };

  const emitSlipstreamStreak = (
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    fwdX: number,
    fwdZ: number
  ) => {
    const rightX = -fwdZ;
    const rightZ = fwdX;
    for (let i = 0; i < 2; i++) {
      const side = (Math.random() - 0.5) * 2.5;
      const h = 0.28 + Math.random() * 0.95;
      const ahead = 2.5 + Math.random() * 5.0;
      spawnParticle(
        slipstreamPool,
        pos.x + fwdX * ahead + rightX * side,
        pos.y + h,
        pos.z + fwdZ * ahead + rightZ * side,
        vel.x * 0.18 - fwdX * 14,
        (Math.random() - 0.5) * 0.4,
        vel.z * 0.18 - fwdZ * 14,
        0.16 + Math.random() * 0.12,
        0.22 + Math.random() * 0.16,
        0.72,
        0.9,
        1.0
      );
    }
  };

  const emitHeatHaze = (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => {
    spawnParticle(
      heatHazePool,
      pos.x + (Math.random() - 0.5) * 0.16,
      pos.y + (Math.random() - 0.5) * 0.08,
      pos.z + (Math.random() - 0.5) * 0.16,
      vel.x * 0.18 + (Math.random() - 0.5) * 0.65,
      0.45 + Math.random() * 0.55,
      vel.z * 0.18 + (Math.random() - 0.5) * 0.65,
      0.2 + Math.random() * 0.14,
      0.34 + intensity * 0.32,
      1.0,
      0.86,
      0.66
    );
  };

  const emitGrassDirt = (pos: THREE.Vector3, vel: THREE.Vector3, intensity: number) => {
    const count = intensity > 0.55 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const isGrass = Math.random() > 0.36;
      const r = isGrass ? 0.24 + Math.random() * 0.14 : 0.32 + Math.random() * 0.12;
      const g = isGrass ? 0.5 + Math.random() * 0.22 : 0.24 + Math.random() * 0.08;
      const b = isGrass ? 0.14 + Math.random() * 0.08 : 0.14 + Math.random() * 0.06;
      spawnParticle(
        dustPool,
        pos.x + (Math.random() - 0.5) * 0.55,
        pos.y + 0.12,
        pos.z + (Math.random() - 0.5) * 0.55,
        vel.x * 0.28 + (Math.random() - 0.5) * 3.0,
        1.2 + Math.random() * 1.9,
        vel.z * 0.28 + (Math.random() - 0.5) * 3.0,
        0.42 + Math.random() * 0.32,
        0.42 + intensity * 0.45,
        r,
        g,
        b
      );
    }
  };

  const emitPitAirPuff = (pos: THREE.Vector3, dirX: number, dirZ: number) => {
    for (let i = 0; i < 4; i++) {
      spawnParticle(
        smokePool,
        pos.x + (Math.random() - 0.5) * 0.14,
        pos.y + 0.28 + (Math.random() - 0.5) * 0.1,
        pos.z + (Math.random() - 0.5) * 0.14,
        dirX * (2.6 + Math.random() * 2.2) + (Math.random() - 0.5) * 0.8,
        0.35 + Math.random() * 0.65,
        dirZ * (2.6 + Math.random() * 2.2) + (Math.random() - 0.5) * 0.8,
        0.26 + Math.random() * 0.18,
        0.36 + Math.random() * 0.24,
        0.92,
        0.95,
        0.98
      );
    }
  };

  const allPools = [
    smokePool,
    dustPool,
    sprayPool,
    sparkPool,
    slipstreamPool,
    heatHazePool,
  ];

  const reset = () => {
    for (const p of allPools) {
      p.ages.fill(10);
      (p.geometry.attributes.aAlpha as THREE.BufferAttribute).array.fill(0);
      (p.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }
  };

  return {
    group,
    emitSmoke,
    emitSparks,
    emitDust,
    emitGrassDirt,
    emitWaterSpray,
    emitPitAirPuff,
    emitSlipstreamStreak,
    emitHeatHaze,
    setRainIntensity,
    update: (dt: number, cameraPos?: THREE.Vector3, focusVel?: THREE.Vector3) => {
      stepPool(smokePool, dt, 0.48);
      stepPool(dustPool, dt, 0.52);
      stepPool(sprayPool, dt, 0.21);
      stepPool(sparkPool, dt, 0.95);
      stepPool(slipstreamPool, dt, 0.36);
      stepPool(heatHazePool, dt, 0.18);

      if (rainIntensity > 0.02 && cameraPos) {
        const halfXZ = RAIN_BOX_XZ * 0.5;
        const speedMag = focusVel ? focusVel.length() : 0;
        const vx = focusVel ? -focusVel.x * 0.48 : 0;
        const vz = focusVel ? -focusVel.z * 0.48 : 0;
        const streakScale = 0.019 + Math.min(0.024, speedMag * 0.00032);

        for (let i = 0; i < RAIN_COUNT; i++) {
          const i3 = i * 3;
          let rx = rainOffsets[i3] + (vx - 1.8) * dt;
          let ry = rainOffsets[i3 + 1] - rainSpeeds[i] * dt;
          let rz = rainOffsets[i3 + 2] + (vz - 0.9) * dt;

          if (ry < -1.5) ry += RAIN_BOX_Y;
          if (rx > halfXZ) rx -= RAIN_BOX_XZ;
          else if (rx < -halfXZ) rx += RAIN_BOX_XZ;
          if (rz > halfXZ) rz -= RAIN_BOX_XZ;
          else if (rz < -halfXZ) rz += RAIN_BOX_XZ;

          rainOffsets[i3] = rx;
          rainOffsets[i3 + 1] = ry;
          rainOffsets[i3 + 2] = rz;

          const wx = cameraPos.x + rx;
          const wy = cameraPos.y - 2.5 + ry;
          const wz = cameraPos.z + rz;

          const v6 = i * 6;
          rainVerts[v6] = wx;
          rainVerts[v6 + 1] = wy;
          rainVerts[v6 + 2] = wz;
          rainVerts[v6 + 3] = wx - (vx - 1.8) * streakScale;
          rainVerts[v6 + 4] = wy + rainSpeeds[i] * streakScale;
          rainVerts[v6 + 5] = wz - (vz - 0.9) * streakScale;
        }
        (rainGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    },
    reset,
    dispose: () => {
      for (const p of allPools) {
        p.geometry.dispose();
        p.material.dispose();
      }
      rainGeo.dispose();
      rainMat.dispose();
    },
  };
}
