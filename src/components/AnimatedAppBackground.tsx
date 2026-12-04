import React, { useEffect, useRef, useState } from 'react';
import type { BackgroundAnimationStyle } from '../types/cbt';
import { isValidBackgroundAnimation } from '../utils/proEntitlements';

function readDocumentAnimState(): {
  style: BackgroundAnimationStyle;
  isDark: boolean;
  accentHex: string;
  accentSoftHex: string;
} {
  if (typeof document === 'undefined') {
    return {
      style: 'none',
      isDark: false,
      accentHex: '#4f46e5',
      accentSoftHex: '#818cf8',
    };
  }
  const root = document.documentElement;
  const rawAnim = root.getAttribute('data-bg-anim');
  const style: BackgroundAnimationStyle = isValidBackgroundAnimation(rawAnim)
    ? rawAnim
    : 'none';
  const isDark = root.classList.contains('dark');
  const computed = window.getComputedStyle(root);
  const accentHex =
    computed.getPropertyValue('--color-indigo-600').trim() || '#4f46e5';
  const accentSoftHex =
    computed.getPropertyValue('--color-indigo-400').trim() || '#818cf8';
  return { style, isDark, accentHex, accentSoftHex };
}

function hexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '').trim();
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [79, 70, 229];
}

function ParticleOrConstellationCanvas({
  mode,
  isDark,
  accentHex,
}: {
  mode: 'particles' | 'constellation';
  isDark: boolean;
  accentHex: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const [r, g, b] = hexToRgb(accentHex);

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const count = mode === 'constellation' ? 42 : 48;
    const nodes = Array.from({ length: count }, (_, idx) => {
      const seed = (idx + 1) * 9301 + 49297;
      const randA = ((seed * 17) % 1000) / 1000;
      const randB = ((seed * 31) % 1000) / 1000;
      const randC = ((seed * 47) % 1000) / 1000;
      const speed = mode === 'constellation' ? 0.32 : 0.45;
      const angle = randC * Math.PI * 2;
      return {
        x: randA * width,
        y: randB * height,
        vx: Math.cos(angle) * (0.14 + randA * speed),
        vy: Math.sin(angle) * (0.14 + randB * speed),
        radius: mode === 'constellation' ? 1.8 + randC * 1.8 : 2 + randC * 3.8,
        alpha: 0.22 + randA * 0.34,
        phase: randC * Math.PI * 2,
      };
    });

    let rafId = 0;
    let tick = 0;

    const renderFrame = () => {
      tick += 0.015;
      ctx.clearRect(0, 0, width, height);

      for (const n of nodes) {
        if (!reducedMotion) {
          n.x += n.vx;
          n.y += n.vy;
          if (n.x < -20) n.x = width + 20;
          if (n.x > width + 20) n.x = -20;
          if (n.y < -20) n.y = height + 20;
          if (n.y > height + 20) n.y = -20;
        }
      }

      if (mode === 'constellation') {
        const maxDist = Math.min(180, Math.max(120, width * 0.14));
        ctx.lineWidth = 1;
        for (let i = 0; i < nodes.length; i += 1) {
          for (let j = i + 1; j < nodes.length; j += 1) {
            const dx = nodes[i].x - nodes[j].x;
            const dy = nodes[i].y - nodes[j].y;
            const dist = Math.hypot(dx, dy);
            if (dist < maxDist) {
              const strength = (1 - dist / maxDist) * (isDark ? 0.28 : 0.2);
              ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${strength.toFixed(3)})`;
              ctx.beginPath();
              ctx.moveTo(nodes[i].x, nodes[i].y);
              ctx.lineTo(nodes[j].x, nodes[j].y);
              ctx.stroke();
            }
          }
        }
      }

      for (const n of nodes) {
        const pulse = reducedMotion ? 1 : 0.72 + Math.sin(tick * 1.6 + n.phase) * 0.28;
        const opacity = n.alpha * pulse * (isDark ? 0.95 : 0.78);
        if (mode === 'particles') {
          const grad = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.radius * 3.2);
          grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${opacity.toFixed(3)})`);
          grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.radius * 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(opacity * 1.15).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [accentHex, isDark, mode]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="h-full w-full block"
    />
  );
}

/**
 * Global ambient animated background layer controlled via `<html data-bg-anim="...">`
 * (Mode Pro feature configurable from both Super Admin and School Admin settings).
 * Uses `pointer-events-none` and gentle translucent layering so text readability stays crisp.
 */
export function AnimatedAppBackground() {
  const [state, setState] = useState(readDocumentAnimState);

  useEffect(() => {
    const sync = () => setState(readDocumentAnimState());
    sync();

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-bg-anim', 'data-theme', 'class'],
    });
    window.addEventListener('cbt-theme-updated', sync);
    return () => {
      observer.disconnect();
      window.removeEventListener('cbt-theme-updated', sync);
    };
  }, []);

  if (state.style === 'none') {
    return null;
  }

  return (
    <div
      data-testid="animated-app-background"
      data-animation-style={state.style}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[1] overflow-hidden select-none"
    >
      {state.style === 'aurora' && (
        <div className="relative h-full w-full">
          <div
            className="bg-anim-aurora-a absolute -top-32 -left-24 h-[520px] w-[520px] rounded-full blur-3xl"
            style={{
              background: `radial-gradient(circle, ${state.accentHex} 0%, transparent 70%)`,
              opacity: state.isDark ? 0.16 : 0.11,
            }}
          />
          <div
            className="bg-anim-aurora-b absolute -bottom-32 -right-20 h-[560px] w-[560px] rounded-full blur-3xl"
            style={{
              background: `radial-gradient(circle, ${state.accentSoftHex} 0%, transparent 72%)`,
              opacity: state.isDark ? 0.15 : 0.12,
            }}
          />
          <div
            className="bg-anim-aurora-a absolute top-1/3 right-1/4 h-[380px] w-[380px] rounded-full blur-3xl"
            style={{
              background: `radial-gradient(circle, ${state.accentHex} 0%, transparent 70%)`,
              opacity: state.isDark ? 0.1 : 0.07,
              animationDelay: '-9s',
            }}
          />
        </div>
      )}

      {state.style === 'geometric' && (
        <div className="relative h-full w-full">
          <svg
            className="bg-anim-geo-a absolute top-[8%] left-[7%] h-52 w-52"
            viewBox="0 0 200 200"
            fill="none"
            style={{ opacity: state.isDark ? 0.16 : 0.12 }}
          >
            <polygon
              points="100,12 184,56 184,144 100,188 16,144 16,56"
              stroke={state.accentHex}
              strokeWidth="1.5"
            />
            <circle cx="100" cy="100" r="48" stroke={state.accentSoftHex} strokeWidth="1" strokeDasharray="6 6" />
          </svg>
          <svg
            className="bg-anim-geo-b absolute bottom-[10%] right-[8%] h-64 w-64"
            viewBox="0 0 220 220"
            fill="none"
            style={{ opacity: state.isDark ? 0.15 : 0.11 }}
          >
            <rect
              x="36"
              y="36"
              width="148"
              height="148"
              rx="22"
              stroke={state.accentHex}
              strokeWidth="1.4"
            />
            <rect
              x="64"
              y="64"
              width="92"
              height="92"
              rx="14"
              stroke={state.accentSoftHex}
              strokeWidth="1.2"
              transform="rotate(45 110 110)"
            />
          </svg>
          <svg
            className="bg-anim-geo-a absolute top-[54%] left-[12%] h-36 w-36"
            viewBox="0 0 140 140"
            fill="none"
            style={{ opacity: state.isDark ? 0.13 : 0.1, animationDelay: '-12s' }}
          >
            <circle cx="70" cy="70" r="54" stroke={state.accentHex} strokeWidth="1.2" />
            <polygon points="70,22 114,98 26,98" stroke={state.accentSoftHex} strokeWidth="1.2" />
          </svg>
          <svg
            className="bg-anim-geo-b absolute top-[14%] right-[16%] h-40 w-40"
            viewBox="0 0 160 160"
            fill="none"
            style={{ opacity: state.isDark ? 0.12 : 0.09, animationDelay: '-18s' }}
          >
            <circle cx="80" cy="80" r="64" stroke={state.accentSoftHex} strokeWidth="1.2" strokeDasharray="10 8" />
            <circle cx="80" cy="80" r="32" stroke={state.accentHex} strokeWidth="1.2" />
          </svg>
        </div>
      )}

      {state.style === 'waves' && (
        <div className="relative h-full w-full">
          <div
            className="absolute inset-x-0 bottom-0 h-56 overflow-hidden"
            style={{ opacity: state.isDark ? 0.16 : 0.13 }}
          >
            <svg
              className="bg-anim-wave-a absolute bottom-0 left-0 h-full w-[200%]"
              viewBox="0 0 1440 220"
              preserveAspectRatio="none"
            >
              <path
                fill={state.accentHex}
                d="M0,128 C180,192 360,64 540,128 C720,192 900,64 1080,128 C1260,192 1350,140 1440,128 L1440,220 L0,220 Z"
              />
            </svg>
            <svg
              className="bg-anim-wave-b absolute bottom-0 left-0 h-full w-[200%]"
              viewBox="0 0 1440 220"
              preserveAspectRatio="none"
              style={{ opacity: 0.65 }}
            >
              <path
                fill={state.accentSoftHex}
                d="M0,156 C240,92 480,206 720,156 C960,106 1200,206 1440,156 L1440,220 L0,220 Z"
              />
            </svg>
          </div>
        </div>
      )}

      {(state.style === 'particles' || state.style === 'constellation') && (
        <ParticleOrConstellationCanvas
          mode={state.style}
          isDark={state.isDark}
          accentHex={state.accentHex}
        />
      )}
    </div>
  );
}
