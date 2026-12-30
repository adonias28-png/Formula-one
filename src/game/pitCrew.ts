import * as THREE from 'three';
import { PitLaneInfo } from './track';
import { PitPhase, TIRE_COMPOUNDS, TireCompound } from './types';

export interface AnimatedPitCrewRig {
  group: THREE.Group;
  update: (
    dt: number,
    time: number,
    pitPhase: PitPhase,
    pitRequested: boolean,
    pitStopProgress: number,
    fuelPct: number,
    nextCompound: TireCompound,
    onAirPuff?: (pos: THREE.Vector3, dirX: number, dirZ: number) => void
  ) => void;
  getChassisLiftY: () => number;
  getWheelOutwardOffset: () => number;
  dispose: () => void;
}

interface CrewMemberRig {
  root: THREE.Group;
  torso: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  baseX: number;
  baseZ: number;
  side: number;
  isFront?: boolean;
}

function buildCrewMember(
  suitMat: THREE.Material,
  carbonMat: THREE.Material,
  accentMat: THREE.Material,
  helmetMat: THREE.Material,
  visorMat: THREE.Material,
  crouched: boolean,
  ownedGeos: THREE.BufferGeometry[]
): CrewMemberRig {
  const root = new THREE.Group();

  // Legs (standing or crouched beside wheel)
  const legGeo = new THREE.CylinderGeometry(0.085, 0.075, crouched ? 0.56 : 0.84, 8);
  const bootGeo = new THREE.BoxGeometry(0.14, 0.09, 0.24);
  const torsoGeo = new THREE.BoxGeometry(0.42, 0.54, 0.24);
  const chestStripeGeo = new THREE.BoxGeometry(0.43, 0.11, 0.25);
  const armGeo = new THREE.CylinderGeometry(0.06, 0.052, 0.54, 8);
  const headGeo = new THREE.SphereGeometry(0.145, 12, 10);
  const visorGeo = new THREE.BoxGeometry(0.22, 0.085, 0.08);
  ownedGeos.push(legGeo, bootGeo, torsoGeo, chestStripeGeo, armGeo, headGeo, visorGeo);

  const hipY = crouched ? 0.54 : 0.84;

  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, carbonMat);
    leg.position.set(s * 0.12, hipY * 0.5, crouched ? -0.08 : 0);
    if (crouched) leg.rotation.x = 0.42;
    leg.castShadow = true;
    root.add(leg);

    const boot = new THREE.Mesh(bootGeo, carbonMat);
    boot.position.set(s * 0.12, 0.045, 0.04);
    root.add(boot);
  }

  const torso = new THREE.Group();
  torso.position.set(0, hipY, 0);
  root.add(torso);

  const bodyMesh = new THREE.Mesh(torsoGeo, suitMat);
  bodyMesh.position.set(0, 0.27, 0);
  bodyMesh.castShadow = true;
  torso.add(bodyMesh);

  const stripe = new THREE.Mesh(chestStripeGeo, accentMat);
  stripe.position.set(0, 0.34, 0);
  torso.add(stripe);

  // Full-face FIA pit crew helmet + dark reflective visor
  const helmet = new THREE.Mesh(headGeo, helmetMat);
  helmet.position.set(0, 0.68, 0.01);
  helmet.castShadow = true;
  torso.add(helmet);

  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.position.set(0, 0.68, 0.12);
  torso.add(visor);

  const leftArm = new THREE.Group();
  leftArm.position.set(0.26, 0.48, 0);
  const lArmMesh = new THREE.Mesh(armGeo, suitMat);
  lArmMesh.position.set(0, -0.24, 0);
  leftArm.add(lArmMesh);
  torso.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(-0.26, 0.48, 0);
  const rArmMesh = new THREE.Mesh(armGeo, suitMat);
  rArmMesh.position.set(0, -0.24, 0);
  rightArm.add(rArmMesh);
  torso.add(rightArm);

  return {
    root,
    torso,
    leftArm,
    rightArm,
    baseX: 0,
    baseZ: 0,
    side: 1,
  };
}

/**
 * Animated 3D F1 Pit Crew, Front/Rear Jack Men, 4 Tire Mechanics, Refueling Rig + Hose,
 * and Live Dynamic CanvasTexture Lollipop Pit Board directly ahead of the player's pit box.
 */
export function createAnimatedPitCrew(
  pitLane: PitLaneInfo,
  castShadows: boolean
): AnimatedPitCrewRig {
  const group = new THREE.Group();
  group.position.set(pitLane.pitCenterX, 0, pitLane.playerBoxZ);

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];

  // Team Pit Crew Materials (Glossy White / Dark Carbon / Racing Red matching player car)
  const suitMat = new THREE.MeshStandardMaterial({
    color: 0xeef1f5,
    roughness: 0.72,
    metalness: 0.04,
    envMapIntensity: 0.2,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x161920,
    roughness: 0.65,
    metalness: 0.16,
    envMapIntensity: 0.25,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xdc1e2a,
    roughness: 0.42,
    metalness: 0.15,
    envMapIntensity: 0.28,
  });
  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: 0xdc1e2a,
    roughness: 0.24,
    metalness: 0.2,
    clearcoat: 0.75,
    envMapIntensity: 0.35,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x0a1220,
    roughness: 0.12,
    metalness: 0.85,
    envMapIntensity: 0.5,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4b2,
    roughness: 0.34,
    metalness: 0.8,
  });
  const hoseMat = new THREE.MeshStandardMaterial({
    color: 0x121418,
    roughness: 0.82,
    metalness: 0.1,
  });
  const spareTireMat = new THREE.MeshStandardMaterial({
    color: 0x17181c,
    roughness: 0.86,
    metalness: 0.04,
  });
  const spareRingMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.55,
    metalness: 0.1,
  });

  ownedMats.push(
    suitMat,
    carbonMat,
    accentMat,
    helmetMat,
    visorMat,
    metalMat,
    hoseMat,
    spareTireMat,
    spareRingMat
  );

  // -------------------------------------------------------------------------
  // 1. FRONT & REAR JACK MEN + 3D WHEELED F1 JACKS
  // -------------------------------------------------------------------------
  const frontJackMan = buildCrewMember(
    suitMat,
    carbonMat,
    accentMat,
    helmetMat,
    visorMat,
    false,
    ownedGeos
  );
  frontJackMan.baseX = 0.0;
  frontJackMan.baseZ = 3.25;
  frontJackMan.root.position.set(frontJackMan.baseX, 0, frontJackMan.baseZ);
  frontJackMan.root.rotation.y = Math.PI; // faces -Z toward car nose
  group.add(frontJackMan.root);

  const frontJackPivot = new THREE.Group();
  frontJackPivot.position.set(0, 0.14, 2.72);
  const jackPadGeo = new THREE.BoxGeometry(0.42, 0.06, 0.34);
  const jackHandleGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.35, 8);
  const jackWheelGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.06, 10);
  jackWheelGeo.rotateZ(Math.PI / 2);
  ownedGeos.push(jackPadGeo, jackHandleGeo, jackWheelGeo);

  const fjPad = new THREE.Mesh(jackPadGeo, accentMat);
  fjPad.position.set(0, -0.06, -0.35);
  const fjHandle = new THREE.Mesh(jackHandleGeo, metalMat);
  fjHandle.position.set(0, 0.45, 0.24);
  fjHandle.rotation.x = 0.58;
  frontJackPivot.add(fjPad, fjHandle);
  for (const wx of [-0.18, 0.18]) {
    const jw = new THREE.Mesh(jackWheelGeo, carbonMat);
    jw.position.set(wx, -0.07, -0.08);
    frontJackPivot.add(jw);
  }
  group.add(frontJackPivot);

  const rearJackMan = buildCrewMember(
    suitMat,
    carbonMat,
    accentMat,
    helmetMat,
    visorMat,
    false,
    ownedGeos
  );
  rearJackMan.baseX = 0.0;
  rearJackMan.baseZ = -2.95;
  rearJackMan.root.position.set(rearJackMan.baseX, 0, rearJackMan.baseZ);
  rearJackMan.root.rotation.y = 0; // faces +Z toward car diffuser
  group.add(rearJackMan.root);

  const rearJackPivot = new THREE.Group();
  rearJackPivot.position.set(0, 0.14, -2.42);
  const rjPad = new THREE.Mesh(jackPadGeo, accentMat);
  rjPad.position.set(0, -0.06, 0.35);
  const rjHandle = new THREE.Mesh(jackHandleGeo, metalMat);
  rjHandle.position.set(0, 0.45, -0.24);
  rjHandle.rotation.x = -0.58;
  rearJackPivot.add(rjPad, rjHandle);
  group.add(rearJackPivot);

  // -------------------------------------------------------------------------
  // 2. FOUR CROUCHED TIRE MECHANICS WITH WHEEL GUNS & SPARE TIRES
  // -------------------------------------------------------------------------
  const wheelGunGeo = new THREE.BoxGeometry(0.11, 0.14, 0.28);
  const spareTireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.28, 16);
  spareTireGeo.rotateX(Math.PI / 2);
  const spareRingGeo = new THREE.TorusGeometry(0.25, 0.025, 8, 16);
  ownedGeos.push(wheelGunGeo, spareTireGeo, spareRingGeo);

  const wheelMechanics: {
    crew: CrewMemberRig;
    spareWheel: THREE.Group;
    wheelWorldOffset: THREE.Vector3;
  }[] = [];

  const wheelSpecs: { side: number; z: number; isFront: boolean }[] = [
    { side: 1, z: 1.66, isFront: true },
    { side: -1, z: 1.66, isFront: true },
    { side: 1, z: -1.46, isFront: false },
    { side: -1, z: -1.46, isFront: false },
  ];

  for (const ws of wheelSpecs) {
    const crew = buildCrewMember(
      suitMat,
      carbonMat,
      accentMat,
      helmetMat,
      visorMat,
      true,
      ownedGeos
    );
    crew.baseX = ws.side * 1.92;
    crew.baseZ = ws.z;
    crew.side = ws.side;
    crew.isFront = ws.isFront;
    crew.root.position.set(crew.baseX, 0, crew.baseZ);
    crew.root.rotation.y = ws.side > 0 ? -Math.PI / 2 : Math.PI / 2;

    // Pneumatic wheel gun in right hand
    const gun = new THREE.Mesh(wheelGunGeo, metalMat);
    gun.position.set(0, -0.46, 0.14);
    crew.rightArm.add(gun);

    // Fresh spare compound slick tire resting beside mechanic
    const spareWheel = new THREE.Group();
    const stMesh = new THREE.Mesh(spareTireGeo, spareTireMat);
    stMesh.castShadow = castShadows;
    const srMesh = new THREE.Mesh(spareRingGeo, spareRingMat);
    srMesh.position.z = 0.145;
    const srBack = new THREE.Mesh(spareRingGeo, spareRingMat);
    srBack.position.z = -0.145;
    spareWheel.add(stMesh, srMesh, srBack);
    spareWheel.position.set(ws.side * 2.35, 0.34, ws.z + (ws.isFront ? 0.52 : -0.52));
    spareWheel.rotation.y = Math.PI / 2;
    group.add(spareWheel);

    group.add(crew.root);
    wheelMechanics.push({
      crew,
      spareWheel,
      wheelWorldOffset: new THREE.Vector3(ws.side * 1.02, 0.36, ws.z),
    });
  }

  // -------------------------------------------------------------------------
  // 3. REFUELING GARAGE RIG + 2 REFUELING MECHANICS + ARTICULATED FUEL HOSE
  // -------------------------------------------------------------------------
  const garageSide = pitLane.pitSide; // garage is on outer pitSide edge
  const rigGeo = new THREE.BoxGeometry(0.95, 2.05, 1.15);
  const nozzleGeo = new THREE.CylinderGeometry(0.065, 0.055, 0.42, 10);
  nozzleGeo.rotateZ(Math.PI / 2);
  const hoseGeo = new THREE.CylinderGeometry(0.055, 0.055, 2.45, 10);
  hoseGeo.rotateZ(Math.PI / 2);
  ownedGeos.push(rigGeo, nozzleGeo, hoseGeo);

  const fuelRig = new THREE.Mesh(rigGeo, carbonMat);
  fuelRig.position.set(garageSide * 3.35, 1.02, -0.35);
  fuelRig.castShadow = castShadows;
  group.add(fuelRig);

  const rigBandGeo = new THREE.BoxGeometry(0.98, 0.24, 1.18);
  ownedGeos.push(rigBandGeo);
  const rigBand = new THREE.Mesh(rigBandGeo, accentMat);
  rigBand.position.set(garageSide * 3.35, 1.65, -0.35);
  group.add(rigBand);

  const fuelCrew1 = buildCrewMember(
    suitMat,
    carbonMat,
    accentMat,
    helmetMat,
    visorMat,
    false,
    ownedGeos
  );
  fuelCrew1.baseX = garageSide * 2.15;
  fuelCrew1.baseZ = -0.22;
  fuelCrew1.side = garageSide;
  fuelCrew1.root.position.set(fuelCrew1.baseX, 0, fuelCrew1.baseZ);
  fuelCrew1.root.rotation.y = garageSide > 0 ? -Math.PI / 2 : Math.PI / 2;
  group.add(fuelCrew1.root);

  const fuelCrew2 = buildCrewMember(
    suitMat,
    carbonMat,
    accentMat,
    helmetMat,
    visorMat,
    false,
    ownedGeos
  );
  fuelCrew2.baseX = garageSide * 2.48;
  fuelCrew2.baseZ = -0.88;
  fuelCrew2.side = garageSide;
  fuelCrew2.root.position.set(fuelCrew2.baseX, 0, fuelCrew2.baseZ);
  fuelCrew2.root.rotation.y = garageSide > 0 ? -Math.PI / 2 : Math.PI / 2;
  group.add(fuelCrew2.root);

  // Articulated Fuel Hose + Coupling Nozzle swinging from garage rig into sidepod
  const fuelHosePivot = new THREE.Group();
  fuelHosePivot.position.set(garageSide * 2.95, 1.05, -0.28);
  const hosePipe = new THREE.Mesh(hoseGeo, hoseMat);
  hosePipe.position.set(-garageSide * 1.15, -0.18, 0);
  hosePipe.rotation.z = garageSide * 0.16;
  const fuelNozzle = new THREE.Mesh(nozzleGeo, metalMat);
  fuelNozzle.position.set(-garageSide * 2.28, -0.36, 0);
  fuelHosePivot.add(hosePipe, fuelNozzle);
  group.add(fuelHosePivot);

  // -------------------------------------------------------------------------
  // 4. LOLLIPOP / PIT BOARD MECHANIC WITH DYNAMIC 3D CANVASTEXTURE SIGN
  // -------------------------------------------------------------------------
  const lollipopMan = buildCrewMember(
    suitMat,
    carbonMat,
    accentMat,
    helmetMat,
    visorMat,
    false,
    ownedGeos
  );
  lollipopMan.baseX = -garageSide * 0.78;
  lollipopMan.baseZ = 4.35;
  lollipopMan.root.position.set(lollipopMan.baseX, 0, lollipopMan.baseZ);
  lollipopMan.root.rotation.y = Math.PI; // facing car cockpit (-Z)
  group.add(lollipopMan.root);

  // Dynamic 512x256 CanvasTexture for Live 3D Pit Sign Board (STOP / HOLD / GO! GO! GO!)
  const boardCanvas = document.createElement('canvas');
  boardCanvas.width = 512;
  boardCanvas.height = 256;
  const boardCtx = boardCanvas.getContext('2d')!;
  const boardTex = new THREE.CanvasTexture(boardCanvas);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  ownedTexs.push(boardTex);

  const boardFaceMat = new THREE.MeshStandardMaterial({
    map: boardTex,
    emissiveMap: boardTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.55,
    roughness: 0.35,
    metalness: 0.08,
  });
  ownedMats.push(boardFaceMat);

  const pitBoardPivot = new THREE.Group();
  pitBoardPivot.position.set(0, 1.38, 4.18);
  const signPoleGeo = new THREE.CylinderGeometry(0.024, 0.024, 1.85, 8);
  const signPlateGeo = new THREE.BoxGeometry(1.56, 0.78, 0.06);
  ownedGeos.push(signPoleGeo, signPlateGeo);

  const signPole = new THREE.Mesh(signPoleGeo, metalMat);
  signPole.position.set(-garageSide * 0.65, -0.45, 0.04);
  signPole.rotation.z = garageSide * 0.25;
  pitBoardPivot.add(signPole);

  const signPlateMats = [
    carbonMat,
    carbonMat,
    carbonMat,
    carbonMat,
    carbonMat,
    boardFaceMat, // -Z face points directly at player's cockpit / T-Cam!
  ];
  const signPlate = new THREE.Mesh(signPlateGeo, signPlateMats);
  signPlate.castShadow = castShadows;
  pitBoardPivot.add(signPlate);
  group.add(pitBoardPivot);

  let lastBoardKey = '';
  const drawPitBoard = (
    mode: 'idle' | 'stop' | 'hold' | 'go',
    flashOn: boolean,
    fuelPct: number,
    tireDone: boolean,
    compoundName: string
  ) => {
    const roundedFuel = Math.round(fuelPct / 4) * 4;
    const key = `${mode}|${flashOn ? 1 : 0}|${roundedFuel}|${tireDone ? 1 : 0}|${compoundName}`;
    if (key === lastBoardKey) return;
    lastBoardKey = key;

    const ctx = boardCtx;
    ctx.clearRect(0, 0, 512, 256);

    if (mode === 'go') {
      ctx.fillStyle = '#15803d';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, 498, 242);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 92px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('GO! GO! GO!', 256, 118);

      ctx.fillStyle = '#dcfce7';
      ctx.font = 'bold 28px "Chakra Petch", sans-serif';
      ctx.fillText('PISTA LIBERADA · ACELERE', 256, 198);
    } else if (mode === 'hold') {
      ctx.fillStyle = '#18181b';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, 500, 244);

      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(12, 12, 488, 66);
      ctx.fillStyle = '#09090b';
      ctx.font = '900 42px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('HOLD · REFUELING', 256, 46);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 34px "JetBrains Mono", monospace';
      ctx.fillText(`FUEL ${Math.min(100, Math.round(fuelPct))}%`, 256, 124);

      // Fuel fill progress bar
      ctx.fillStyle = '#27272a';
      ctx.fillRect(46, 152, 420, 24);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(46, 152, Math.round(420 * Math.min(1, fuelPct / 100)), 24);

      ctx.fillStyle = tireDone ? '#4ade80' : '#fde047';
      ctx.font = 'bold 24px "Chakra Petch", sans-serif';
      ctx.fillText(
        tireDone ? `PNEUS ${compoundName.toUpperCase()} OK!` : `TROCANDO PNEUS · ${compoundName.toUpperCase()}`,
        256,
        214
      );
    } else if (mode === 'stop') {
      ctx.fillStyle = flashOn ? '#dc2626' : '#7f1d1d';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, 498, 242);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 74px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('STOP / BRAKE', 256, 112);

      ctx.fillStyle = '#fee2e2';
      ctx.font = 'bold 30px "Chakra Petch", sans-serif';
      ctx.fillText('PARE NA MARCA DO BOX', 256, 194);
    } else {
      ctx.fillStyle = '#14171f';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#dc1e2a';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, 502, 246);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '900 62px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('APEX·F1 BOX', 256, 108);

      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 26px "Chakra Petch", sans-serif';
      ctx.fillText('EQUIPE PRONTA', 256, 184);
    }

    boardTex.needsUpdate = true;
  };

  drawPitBoard('idle', false, 100, false, 'Médio');

  // Animation state
  let currentLiftY = 0;
  let currentWheelOffset = 0;
  let puffCooldown = 0;
  const tmpPuffPos = new THREE.Vector3();

  return {
    group,
    update: (
      dt: number,
      time: number,
      pitPhase: PitPhase,
      pitRequested: boolean,
      pitStopProgress: number,
      fuelPct: number,
      nextCompound: TireCompound,
      onAirPuff?: (pos: THREE.Vector3, dirX: number, dirZ: number) => void
    ) => {
      // Tint spare tires to match the selected next compound
      spareRingMat.color.setHex(TIRE_COMPOUNDS[nextCompound].colorHex);

      const inBox = pitPhase === 'box';
      const approaching = pitPhase === 'entry' || pitPhase === 'lane' || (pitRequested && pitPhase === 'none');
      const releasing = pitPhase === 'exit' || (inBox && pitStopProgress >= 0.90);

      // 1. Car Jack Lift (+0.12m) & Drop with subtle suspension bounce
      let targetLift = 0;
      let targetWheelOff = 0;
      let crewEngage = 0;
      let hoseEngage = 0;

      if (inBox) {
        if (pitStopProgress < 0.08) {
          crewEngage = pitStopProgress / 0.08;
        } else if (pitStopProgress < 0.82) {
          crewEngage = 1.0;
          const liftRamp = Math.min(1, (pitStopProgress - 0.08) / 0.08);
          targetLift = 0.125 * liftRamp;
        } else if (pitStopProgress < 0.91) {
          // Drop off jacks with realistic subtle suspension compression bounce!
          const dropT = (pitStopProgress - 0.82) / 0.09;
          const dropCurve = 1 - Math.min(1, dropT * 1.45);
          const bounce = dropT > 0.65 ? -Math.sin(((dropT - 0.65) / 0.35) * Math.PI) * 0.024 : 0;
          targetLift = Math.max(-0.025, 0.125 * dropCurve + bounce);
          crewEngage = Math.max(0, 1 - dropT * 1.2);
        } else {
          targetLift = 0;
          crewEngage = 0;
        }

        // Wheel removal & fresh tire installation window (progress 0.22..0.70)
        if (pitStopProgress >= 0.22 && pitStopProgress <= 0.68) {
          const swapT = (pitStopProgress - 0.22) / 0.46;
          targetWheelOff = Math.sin(swapT * Math.PI) * 0.44;
        }

        // Fuel hose connects smoothly to sidepod (0.08..0.85)
        if (pitStopProgress >= 0.06 && pitStopProgress <= 0.85) {
          const inR = Math.min(1, (pitStopProgress - 0.06) / 0.08);
          const outR = Math.min(1, (0.85 - pitStopProgress) / 0.08);
          hoseEngage = Math.min(inR, outR);
        }

        // Pneumatic wheel-gun air puffs during loosen (0.14..0.28) & tighten (0.64..0.78)
        const gunActive =
          (pitStopProgress >= 0.14 && pitStopProgress <= 0.28) ||
          (pitStopProgress >= 0.64 && pitStopProgress <= 0.78);
        puffCooldown = Math.max(0, puffCooldown - dt);
        if (gunActive && puffCooldown <= 0 && onAirPuff) {
          puffCooldown = 0.09;
          for (const wm of wheelMechanics) {
            tmpPuffPos
              .copy(wm.wheelWorldOffset)
              .add(group.position);
            onAirPuff(tmpPuffPos, wm.crew.side, 0);
          }
        }
      }

      currentLiftY = THREE.MathUtils.damp(currentLiftY, targetLift, 16, dt);
      currentWheelOffset = THREE.MathUtils.damp(currentWheelOffset, targetWheelOff, 14, dt);

      // 2. Animate Front & Rear Jack Men + Jacks
      const jackPull = inBox && pitStopProgress > 0.08 && pitStopProgress < 0.84 ? 1 : 0;
      const jackClear = releasing ? 1 : 0;
      frontJackMan.root.position.x = THREE.MathUtils.damp(
        frontJackMan.root.position.x,
        jackClear ? -garageSide * 1.65 : 0,
        7,
        dt
      );
      frontJackMan.root.position.z = THREE.MathUtils.damp(
        frontJackMan.root.position.z,
        approaching ? 3.55 : inBox ? 3.05 : 3.45,
        8,
        dt
      );
      frontJackMan.torso.rotation.x = THREE.MathUtils.damp(
        frontJackMan.torso.rotation.x,
        jackPull ? -0.22 : 0.18,
        10,
        dt
      );
      frontJackMan.leftArm.rotation.x = -0.95;
      frontJackMan.rightArm.rotation.x = -0.95;

      frontJackPivot.position.x = frontJackMan.root.position.x;
      frontJackPivot.position.z = frontJackMan.root.position.z - 0.52;
      frontJackPivot.rotation.x = THREE.MathUtils.damp(
        frontJackPivot.rotation.x,
        jackPull ? 0.34 : 0,
        12,
        dt
      );

      rearJackMan.root.position.z = THREE.MathUtils.damp(
        rearJackMan.root.position.z,
        inBox ? -2.72 : -3.1,
        8,
        dt
      );
      rearJackMan.torso.rotation.x = THREE.MathUtils.damp(
        rearJackMan.torso.rotation.x,
        jackPull ? -0.22 : 0.15,
        10,
        dt
      );
      rearJackMan.leftArm.rotation.x = -0.95;
      rearJackMan.rightArm.rotation.x = -0.95;
      rearJackPivot.rotation.x = THREE.MathUtils.damp(
        rearJackPivot.rotation.x,
        jackPull ? -0.34 : 0,
        12,
        dt
      );

      // 3. Animate 4 Tire Mechanics kneeling & swapping tires
      const buzz = inBox ? Math.sin(time * 65) * 0.045 * crewEngage : 0;
      for (const wm of wheelMechanics) {
        const targetX = wm.crew.side * (inBox ? 1.48 : approaching ? 1.85 : 2.15);
        wm.crew.root.position.x = THREE.MathUtils.damp(wm.crew.root.position.x, targetX, 10, dt);
        wm.crew.torso.rotation.x = THREE.MathUtils.damp(
          wm.crew.torso.rotation.x,
          inBox ? 0.32 + buzz : 0.1,
          12,
          dt
        );
        wm.crew.rightArm.rotation.x = -1.15 + buzz * 2.2;
        wm.crew.leftArm.rotation.x = -0.95 - buzz;
        // Spare tire disappears once mounted onto hub (after 52% of stop)
        wm.spareWheel.visible = !(inBox && pitStopProgress > 0.52);
      }

      // 4. Animate Refueling Mechanics & Articulated Black Fuel Hose
      fuelCrew1.root.position.x = THREE.MathUtils.damp(
        fuelCrew1.root.position.x,
        garageSide * (2.25 - hoseEngage * 0.72),
        9,
        dt
      );
      fuelCrew1.leftArm.rotation.x = -1.05;
      fuelCrew1.rightArm.rotation.x = -1.05;
      fuelCrew2.leftArm.rotation.x = -0.85;
      fuelCrew2.rightArm.rotation.x = -0.85;

      // Swing fuel hose from stowed angle (parallel to garage) directly into car's sidepod
      fuelHosePivot.rotation.y = THREE.MathUtils.damp(
        fuelHosePivot.rotation.y,
        (1 - hoseEngage) * garageSide * 1.15,
        10,
        dt
      );
      fuelHosePivot.position.x = THREE.MathUtils.damp(
        fuelHosePivot.position.x,
        garageSide * (3.15 - hoseEngage * 0.28),
        10,
        dt
      );

      // 5. Animate Lollipop / Pit Board Mechanic & Dynamic Sign Canvas
      const targetBoardY = releasing ? 2.28 : approaching || inBox ? 1.38 : 1.75;
      const targetBoardPitch = releasing ? -0.45 : 0;
      pitBoardPivot.position.y = THREE.MathUtils.damp(pitBoardPivot.position.y, targetBoardY, 12, dt);
      pitBoardPivot.rotation.x = THREE.MathUtils.damp(
        pitBoardPivot.rotation.x,
        targetBoardPitch,
        12,
        dt
      );

      const armLift = releasing ? -2.35 : -1.05;
      lollipopMan.leftArm.rotation.x = THREE.MathUtils.damp(
        lollipopMan.leftArm.rotation.x,
        armLift,
        12,
        dt
      );
      lollipopMan.rightArm.rotation.x = THREE.MathUtils.damp(
        lollipopMan.rightArm.rotation.x,
        armLift,
        12,
        dt
      );

      // Update live 3D Pit Board text & color
      const flashOn = Math.floor(time * 5.5) % 2 === 0;
      if (releasing) {
        drawPitBoard('go', true, 100, true, TIRE_COMPOUNDS[nextCompound].name);
      } else if (inBox) {
        drawPitBoard(
          'hold',
          flashOn,
          fuelPct,
          pitStopProgress > 0.68,
          TIRE_COMPOUNDS[nextCompound].name
        );
      } else if (approaching) {
        drawPitBoard('stop', flashOn, fuelPct, false, TIRE_COMPOUNDS[nextCompound].name);
      } else {
        drawPitBoard('idle', false, fuelPct, false, TIRE_COMPOUNDS[nextCompound].name);
      }
    },
    getChassisLiftY: () => currentLiftY,
    getWheelOutwardOffset: () => currentWheelOffset,
    dispose: () => {
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      for (const t of ownedTexs) t.dispose();
    },
  };
}
