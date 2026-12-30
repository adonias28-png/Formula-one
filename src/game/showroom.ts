import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';
import { ConstructorTeamSpec } from './types';

export interface ShowroomStage {
  group: THREE.Group;
  setConstructor: (spec: ConstructorTeamSpec, triggerSpotlightSweep?: boolean) => void;
  setVisible: (visible: boolean) => void;
  update: (
    dt: number,
    elapsedTime: number,
    anchorPos: THREE.Vector3,
    baseYaw: number
  ) => number; // returns animated car yaw on turntable
  dispose: () => void;
}

function createTurntableSurfaceTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;

  // Deep reflective dark studio carbon-asphalt base
  const rad = ctx.createRadialGradient(cx, cy, 18, cx, cy, cx);
  rad.addColorStop(0, '#171c26');
  rad.addColorStop(0.58, '#10141c');
  rad.addColorStop(0.92, '#0a0d13');
  rad.addColorStop(1, '#07090d');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, size, size);

  // Fine brushed metallic concentric technical rings
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1.5;
  for (const r of [95, 168, 218, 236]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle architectural degree ticks around outer perimeter
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const isMajor = i % 6 === 0;
    const r0 = isMajor ? 220 : 228;
    const r1 = 238;
    ctx.lineWidth = isMajor ? 2.2 : 1.0;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Center longitudinal grid crosshair
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, 38);
  ctx.lineTo(cx, size - 38);
  ctx.moveTo(38, cy);
  ctx.lineTo(size - 38, cy);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createShowroomStage(
  textures: ProceduralTextureSet,
  enableShadows: boolean
): ShowroomStage {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  // 1. Expansive Matte Dark Studio Concrete/Asphalt Floor (roughness 0.65 — zero mirror glare)
  const floorGeo = new THREE.CircleGeometry(24, 48);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x0e1218,
    map: textures.asphaltMap,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.65,
    metalness: 0.08,
    envMapIntensity: 0.22,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.y = -0.02;
  floorMesh.receiveShadow = true;
  group.add(floorMesh);
  disposables.push(floorGeo, floorMat);

  // 2. Rotating Matte Carbon/Concrete Circular Turntable Deck (roughness 0.65 — crisp, zero hotspot)
  const turntableGroup = new THREE.Group();
  const deckTex = createTurntableSurfaceTexture(textures.maxAniso);
  const deckGeo = new THREE.CylinderGeometry(4.45, 4.65, 0.1, 64);
  const deckTopMat = new THREE.MeshStandardMaterial({
    color: 0xd8dee8,
    map: deckTex,
    roughness: 0.65,
    metalness: 0.14,
    envMapIntensity: 0.25,
  });
  const deckSideMat = new THREE.MeshStandardMaterial({
    color: 0x1e2430,
    roughness: 0.58,
    metalness: 0.35,
    envMapIntensity: 0.28,
  });
  const deckMesh = new THREE.Mesh(deckGeo, [deckSideMat, deckTopMat, deckSideMat]);
  deckMesh.position.y = -0.05;
  deckMesh.receiveShadow = true;
  turntableGroup.add(deckMesh);

  // Subtle Team-Colored Perimeter LED Ring around Turntable (tone-mapped so it never blooms white)
  const ledRingGeo = new THREE.TorusGeometry(4.56, 0.032, 12, 72);
  ledRingGeo.rotateX(Math.PI / 2);
  const ledRingMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: new THREE.Color(0xdc2626),
    emissiveIntensity: 0.85,
    roughness: 0.42,
    metalness: 0.1,
    toneMapped: true,
  });
  const ledRingMesh = new THREE.Mesh(ledRingGeo, ledRingMat);
  ledRingMesh.position.y = 0.008;
  turntableGroup.add(ledRingMesh);

  // Outer satin-titanium bezel frame
  const outerBezelGeo = new THREE.RingGeometry(4.62, 4.86, 64);
  outerBezelGeo.rotateX(-Math.PI / 2);
  const outerBezelMat = new THREE.MeshStandardMaterial({
    color: 0x262c38,
    roughness: 0.58,
    metalness: 0.35,
    envMapIntensity: 0.25,
  });
  const outerBezelMesh = new THREE.Mesh(outerBezelGeo, outerBezelMat);
  outerBezelMesh.position.y = 0.003;
  turntableGroup.add(outerBezelMesh);

  group.add(turntableGroup);
  disposables.push(
    deckTex,
    deckGeo,
    deckTopMat,
    deckSideMat,
    ledRingGeo,
    ledRingMat,
    outerBezelGeo,
    outerBezelMat
  );

  // 3. Curved Architectural Pit-Garage Studio Enclosure & Ribbed Carbon Pillars
  const wallGeo = new THREE.CylinderGeometry(17.5, 17.5, 10.5, 40, 1, true);
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x0d1119,
    roughness: 0.85,
    metalness: 0.12,
    envMapIntensity: 0.2,
    side: THREE.BackSide,
  });
  const wallMesh = new THREE.Mesh(wallGeo, wallMat);
  wallMesh.position.y = 5.1;
  group.add(wallMesh);

  const ceilingGeo = new THREE.CircleGeometry(17.6, 36);
  ceilingGeo.rotateX(Math.PI / 2);
  const ceilingMesh = new THREE.Mesh(ceilingGeo, wallMat);
  ceilingMesh.position.y = 10.3;
  group.add(ceilingMesh);

  const ribGeo = new THREE.BoxGeometry(0.45, 9.6, 0.9);
  const ribMat = new THREE.MeshStandardMaterial({
    color: 0x161b26,
    roughness: 0.65,
    metalness: 0.25,
    envMapIntensity: 0.25,
  });
  const accentStripGeo = new THREE.BoxGeometry(0.08, 6.2, 0.08);
  const accentStripMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: new THREE.Color(0xdc2626),
    emissiveIntensity: 0.72,
    roughness: 0.45,
    toneMapped: true,
  });

  const pillarCount = 12;
  for (let i = 0; i < pillarCount; i++) {
    const a = (i / pillarCount) * Math.PI * 2;
    const px = Math.sin(a) * 16.9;
    const pz = Math.cos(a) * 16.9;

    const rib = new THREE.Mesh(ribGeo, ribMat);
    rib.position.set(px, 4.8, pz);
    rib.rotation.y = a;
    group.add(rib);

    if (i % 2 === 0) {
      const strip = new THREE.Mesh(accentStripGeo, accentStripMat);
      strip.position.set(Math.sin(a) * 16.35, 3.3, Math.cos(a) * 16.35);
      strip.rotation.y = a;
      group.add(strip);
    }
  }

  // Overhead Linear Studio Diffuser Fixtures (soft, muted visual panels — zero blinding glare)
  const softboxHousingGeo = new THREE.BoxGeometry(1.15, 0.12, 8.8);
  const softboxDiffuserGeo = new THREE.PlaneGeometry(0.92, 8.4);
  softboxDiffuserGeo.rotateX(Math.PI / 2);
  const softboxHousingMat = new THREE.MeshStandardMaterial({
    color: 0x11151d,
    roughness: 0.65,
    metalness: 0.35,
  });
  const softboxLightMat = new THREE.MeshBasicMaterial({
    color: 0x9aa8bc,
    toneMapped: true,
  });

  for (const bx of [-3.4, 0, 3.4]) {
    const housing = new THREE.Mesh(softboxHousingGeo, softboxHousingMat);
    housing.position.set(bx, 6.95, 0);
    group.add(housing);

    const diffuser = new THREE.Mesh(softboxDiffuserGeo, softboxLightMat);
    diffuser.position.set(bx, 6.88, 0);
    group.add(diffuser);
  }

  disposables.push(
    wallGeo,
    wallMat,
    ceilingGeo,
    ribGeo,
    ribMat,
    accentStripGeo,
    accentStripMat,
    softboxHousingGeo,
    softboxDiffuserGeo,
    softboxHousingMat,
    softboxLightMat
  );

  // 4. Balanced Diffused 3-Point Studio Lighting Rig (Zero PointLights / SpotLights — Zero Hotspots!)
  const lightTarget = new THREE.Object3D();
  lightTarget.position.set(0, 0.55, 0);
  group.add(lightTarget);

  // 4a. Soft Sky-to-Floor Diffused Fill (intensity 0.6)
  const studioHemi = new THREE.HemisphereLight(0xdce6f5, 0x1c212b, 0.6);
  studioHemi.position.set(0, 12, 0);
  group.add(studioHemi);

  // 4b. Soft High-Angle Key Directional Light (intensity 1.3, angled off-axis from camera)
  const keyDir = new THREE.DirectionalLight(0xfff6ea, 1.3);
  keyDir.position.set(6.5, 9.8, 3.2);
  keyDir.target = lightTarget;
  keyDir.castShadow = enableShadows;
  if (enableShadows) {
    keyDir.shadow.mapSize.set(1024, 1024);
    keyDir.shadow.camera.near = 1;
    keyDir.shadow.camera.far = 26;
    keyDir.shadow.camera.left = -6.5;
    keyDir.shadow.camera.right = 6.5;
    keyDir.shadow.camera.top = 6.5;
    keyDir.shadow.camera.bottom = -6.5;
    keyDir.shadow.bias = -0.0005;
    keyDir.shadow.normalBias = 0.025;
  }
  group.add(keyDir);

  // 4c. Subtle Rear-Side Rim Directional Light (intensity 0.7) for clean bodywork contour separation
  const rimDir = new THREE.DirectionalLight(0xa5c8f0, 0.7);
  rimDir.position.set(-7.2, 6.2, -5.8);
  rimDir.target = lightTarget;
  group.add(rimDir);

  // Animation state
  let turntableAngle = 0.42;
  let lightAzimuth = 0.85;
  let targetLightAzimuth = 0.85;
  const currentTeamColor = new THREE.Color(0xdc2626);
  const targetTeamColor = new THREE.Color(0xdc2626);

  const setConstructor = (spec: ConstructorTeamSpec, triggerSweep = true) => {
    targetTeamColor.setHex(spec.spotlightHex);
    if (triggerSweep) {
      targetLightAzimuth += 0.75; // Subtle directional angle shift on team switch without glare
    }
  };

  const setVisible = (visible: boolean) => {
    group.visible = visible;
  };

  const update = (
    dt: number,
    _elapsedTime: number,
    anchorPos: THREE.Vector3,
    baseYaw: number
  ): number => {
    group.position.copy(anchorPos);
    group.rotation.y = baseYaw;

    // Gentle luxury turntable rotation
    turntableAngle += dt * 0.14;
    turntableGroup.rotation.y = turntableAngle;

    // Keep key & rim directional lights elevated off-axis so no direct specular reflects straight into camera
    lightAzimuth = THREE.MathUtils.damp(lightAzimuth, targetLightAzimuth, 3.2, dt);
    const keyR = 8.4;
    keyDir.position.set(
      Math.sin(lightAzimuth) * keyR,
      9.8,
      Math.cos(lightAzimuth) * keyR
    );
    rimDir.position.set(
      Math.sin(lightAzimuth + Math.PI * 0.88) * 8.6,
      6.4,
      Math.cos(lightAzimuth + Math.PI * 0.88) * 8.6
    );

    currentTeamColor.lerp(targetTeamColor, 1 - Math.exp(-6.5 * dt));
    ledRingMat.color.copy(currentTeamColor);
    ledRingMat.emissive.copy(currentTeamColor);
    accentStripMat.color.copy(currentTeamColor);
    accentStripMat.emissive.copy(currentTeamColor);

    return baseYaw + turntableAngle;
  };

  return {
    group,
    setConstructor,
    setVisible,
    update,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
