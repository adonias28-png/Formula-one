import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { CircuitDefinition, CountryCode } from '../game/circuits';

interface CountryFlagProps {
  code: CountryCode;
  className?: string;
}

/** Razor-sharp inline SVG country flags for each iconic Grand Prix host nation */
export const CountryFlag: React.FC<CountryFlagProps> = ({
  code,
  className = 'w-7 h-5 rounded-[3px] shrink-0 overflow-hidden',
}) => {
  switch (code) {
    case 'BR':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Brasil">
          <rect width="36" height="24" fill="#009c3b" />
          <polygon points="18,3 32,12 18,21 4,12" fill="#ffdf00" />
          <circle cx="18" cy="12" r="5.2" fill="#002776" />
          <path
            d="M13.2 11.2 Q18 9.2 22.9 12.6"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.25"
          />
        </svg>
      );
    case 'IT':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Itália">
          <rect width="12" height="24" x="0" fill="#009246" />
          <rect width="12" height="24" x="12" fill="#f8fafc" />
          <rect width="12" height="24" x="24" fill="#ce2b37" />
        </svg>
      );
    case 'BE':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Bélgica">
          <rect width="12" height="24" x="0" fill="#111318" />
          <rect width="12" height="24" x="12" fill="#facc15" />
          <rect width="12" height="24" x="24" fill="#dc2626" />
        </svg>
      );
    case 'MC':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Mônaco">
          <rect width="36" height="12" y="0" fill="#ce1126" />
          <rect width="36" height="12" y="12" fill="#f8fafc" />
        </svg>
      );
    case 'GB':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Reino Unido">
          <rect width="36" height="24" fill="#012169" />
          <path d="M0,0 L36,24 M36,0 L0,24" stroke="#ffffff" strokeWidth="4.2" />
          <path d="M0,0 L36,24 M36,0 L0,24" stroke="#c8102e" strokeWidth="2.1" />
          <path d="M18,0 V24 M0,12 H36" stroke="#ffffff" strokeWidth="6.4" />
          <path d="M18,0 V24 M0,12 H36" stroke="#c8102e" strokeWidth="3.6" />
        </svg>
      );
    case 'DE':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Alemanha">
          <rect width="36" height="8" y="0" fill="#111827" />
          <rect width="36" height="8" y="8" fill="#dc2626" />
          <rect width="36" height="8" y="16" fill="#facc15" />
        </svg>
      );
    case 'ES':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Espanha">
          <rect width="36" height="6" y="0" fill="#c60b1e" />
          <rect width="36" height="12" y="6" fill="#ffc400" />
          <rect width="36" height="6" y="18" fill="#c60b1e" />
        </svg>
      );
    case 'US':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="EUA">
          <rect width="36" height="24" fill="#b91c1c" />
          <rect width="36" height="3.4" y="3.4" fill="#f8fafc" />
          <rect width="36" height="3.4" y="10.2" fill="#f8fafc" />
          <rect width="36" height="3.4" y="17" fill="#f8fafc" />
          <rect width="16" height="13.6" fill="#1e3a8a" />
          <circle cx="4.5" cy="4" r="1" fill="#fff" />
          <circle cx="10.5" cy="4" r="1" fill="#fff" />
          <circle cx="7.5" cy="7" r="1" fill="#fff" />
          <circle cx="4.5" cy="10" r="1" fill="#fff" />
          <circle cx="10.5" cy="10" r="1" fill="#fff" />
        </svg>
      );
    case 'AE':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="Emirados Árabes">
          <rect width="27" height="8" x="9" y="0" fill="#00732f" />
          <rect width="27" height="8" x="9" y="8" fill="#f8fafc" />
          <rect width="27" height="8" x="9" y="16" fill="#111827" />
          <rect width="9" height="24" x="0" y="0" fill="#ff0000" />
        </svg>
      );
    case 'FR':
      return (
        <svg viewBox="0 0 36 24" className={className} aria-label="França">
          <rect width="12" height="24" x="0" fill="#002395" />
          <rect width="12" height="24" x="12" fill="#f8fafc" />
          <rect width="12" height="24" x="24" fill="#ed2939" />
        </svg>
      );
  }
};

interface SampledTrackPoint {
  x: number;
  y: number;
  z: number;
  t: number;
  isDrs: boolean;
  sector: 1 | 2 | 3;
}

interface TrackPreview3DProps {
  circuit: CircuitDefinition;
  accentColor?: string;
  className?: string;
}

/**
 * Smoothly rotating 3D elevated holographic circuit model built directly from
 * each circuit's real CatmullRomCurve3 control points (including elevation like Spa's Eau Rouge).
 */
export const TrackPreview3D: React.FC<TrackPreview3DProps> = ({
  circuit,
  accentColor = '#38bdf8',
  className = 'w-full h-full',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const trackData = useMemo(() => {
    const pts = circuit.controlPoints.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.45);
    const count = 148;
    const raw: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      raw.push(curve.getPointAt(i / count));
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of raw) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const maxHoriz = Math.max(1, maxX - minX, maxZ - minZ);
    const elevRange = maxY - minY;
    // Normalize horizontal span into [-1..1] and lift vertical hills cleanly for 3D legibility
    const scaleXZ = 1.72 / maxHoriz;
    const scaleY = elevRange > 1 ? Math.min(0.46 / elevRange, scaleXZ * 3.8) : scaleXZ * 2.0;

    const samples: SampledTrackPoint[] = raw.map((p, idx) => {
      const t = idx / count;
      const isDrs = circuit.drsZones.some(([a, b]) => t >= a && t <= b);
      const sector: 1 | 2 | 3 = t < 0.333 ? 1 : t < 0.666 ? 2 : 3;
      return {
        x: (p.x - cx) * scaleXZ,
        y: (p.y - minY) * scaleY + 0.055,
        z: (p.z - cz) * scaleXZ,
        t,
        isDrs,
        sector,
      };
    });

    return { samples, hasElevation: elevRange > 2.5 };
  }, [circuit]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 1;
    let height = 1;
    let dpr = 1;
    let rotY = 0.58;
    let pulseT = 0;
    let lastTime = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const pitch = 0.62; // ~35.5 deg elevated isometric viewing angle
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const project = (
      x: number,
      y: number,
      z: number,
      cosY: number,
      sinY: number,
      cx: number,
      cy: number,
      scale: number
    ) => {
      const rx = x * cosY - z * sinY;
      const rz = x * sinY + z * cosY;
      const ry = y * cosP - rz * sinP;
      const depth = y * sinP + rz * cosP + 3.4;
      const persp = scale / Math.max(1.2, depth);
      return {
        sx: cx + rx * persp,
        sy: cy - ry * persp,
        depth,
      };
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      rotY += dt * 0.34;
      pulseT = (pulseT + dt * 0.16) % 1;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.56;
      const scale = Math.min(width, height) * 1.48;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);

      // 1. Subtle Holographic Turntable Floor Rings
      ctx.save();
      for (const ringR of [0.55, 0.92]) {
        ctx.beginPath();
        const segs = 48;
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const pt = project(Math.cos(a) * ringR, 0, Math.sin(a) * ringR, cosY, sinY, cx, cy, scale);
          if (i === 0) ctx.moveTo(pt.sx, pt.sy);
          else ctx.lineTo(pt.sx, pt.sy);
        }
        ctx.strokeStyle = ringR > 0.7 ? 'rgba(148, 163, 184, 0.16)' : 'rgba(56, 189, 248, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();

      const samples = trackData.samples;
      const n = samples.length;
      const projTop = new Array<{ sx: number; sy: number; depth: number }>(n);
      const projBase = new Array<{ sx: number; sy: number; depth: number }>(n);

      for (let i = 0; i < n; i++) {
        const s = samples[i];
        projTop[i] = project(s.x, s.y, s.z, cosY, sinY, cx, cy, scale);
        projBase[i] = project(s.x, 0, s.z, cosY, sinY, cx, cy, scale);
      }

      // 2. Ground Shadow Projection
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = projBase[i];
        if (i === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // 3. Holographic Elevation Struts (makes Spa's Eau Rouge & Monaco Casino climb pop in 3D)
      if (trackData.hasElevation) {
        ctx.beginPath();
        for (let i = 0; i < n; i += 4) {
          if (samples[i].y < 0.09) continue;
          ctx.moveTo(projBase[i].sx, projBase[i].sy);
          ctx.lineTo(projTop[i].sx, projTop[i].sy);
        }
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // 4. Outer Holographic Glow Halo
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = projTop[i];
        if (i === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.closePath();
      ctx.strokeStyle = `${accentColor}38`;
      ctx.lineWidth = 10;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // 5. Crisp Sector-Colored 3D Track Ribbon + Highlighted Emerald DRS Zones
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const s = samples[i];
        const a = projTop[i];
        const b = projTop[next];

        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);

        if (s.isDrs) {
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 4.2;
        } else if (s.sector === 1) {
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 3.2;
        } else if (s.sector === 2) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 3.2;
        } else {
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 3.2;
        }
        ctx.stroke();
      }

      // 6. Start/Finish Checkered Pillar Marker at t = 0
      const sfTop = projTop[0];
      const sfBase = projBase[0];
      ctx.beginPath();
      ctx.moveTo(sfBase.sx, sfBase.sy);
      ctx.lineTo(sfTop.sx, sfTop.sy - 11);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(sfTop.sx, sfTop.sy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(sfTop.sx, sfTop.sy, 1.8, 0, Math.PI * 2);
      ctx.fill();

      // 7. Animated Glowing Racing Pulse + Comet Trail along the Exact Circuit Layout
      const trailSteps = 18;
      for (let k = trailSteps; k >= 1; k--) {
        const frac = 1 - k / trailSteps;
        const tA = (pulseT - (k / n) * 1.15 + 1) % 1;
        const tB = (pulseT - ((k - 1) / n) * 1.15 + 1) % 1;
        const idxA = Math.floor(tA * n) % n;
        const idxB = Math.floor(tB * n) % n;
        const pA = projTop[idxA];
        const pB = projTop[idxB];

        ctx.beginPath();
        ctx.moveTo(pA.sx, pA.sy);
        ctx.lineTo(pB.sx, pB.sy);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(frac * 0.85).toFixed(2)})`;
        ctx.lineWidth = 2.0 + frac * 3.6;
        ctx.stroke();
      }

      const headIdx = Math.floor(pulseT * n) % n;
      const head = projTop[headIdx];
      const glowGrad = ctx.createRadialGradient(head.sx, head.sy, 1, head.sx, head.sy, 13);
      glowGrad.addColorStop(0, '#ffffff');
      glowGrad.addColorStop(0.35, accentColor);
      glowGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = glowGrad;
      ctx.beginPath();
      ctx.arc(head.sx, head.sy, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(head.sx, head.sy, 3.2, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [trackData, accentColor]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-label={`Prévia 3D do circuito ${circuit.name}`}
    />
  );
};
