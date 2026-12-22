import { useEffect, useRef, useState } from 'react'
import { bladePaths } from '../lib/aperture'
import { prefersReducedMotion } from '../lib/theme'

export type SceneState = 'idle' | 'attentive' | 'waiting' | 'verifying' | 'success' | 'error'

const BLADES = 11
const OUTER = 372
const OPENING: Record<SceneState, number> = {
  idle: 0.2,
  attentive: 0.29,
  waiting: 0.46,
  verifying: 0.12,
  success: 0.94,
  error: 0,
}

/** Drives the blades with a spring; the loop runs only while they move. */
function useBlades(state: SceneState) {
  const group = useRef<SVGGElement>(null)
  const motion = useRef({ open: 0.02, speed: 0 })

  useEffect(() => {
    const target = OPENING[state]
    const draw = (open: number) => {
      const paths = bladePaths(BLADES, OUTER, Math.max(0, open))
      group.current?.childNodes.forEach((child, i) => (child as SVGPathElement).setAttribute('d', paths[i] ?? ''))
    }
    const current = motion.current
    if (prefersReducedMotion()) {
      current.open = target
      current.speed = 0
      draw(target)
      return
    }
    const [stiffness, damping] = state === 'error' ? [420, 30] : state === 'success' ? [60, 13] : [90, 13]
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const dt = Math.min(0.032, (now - last) / 1000)
      last = now
      current.speed += ((target - current.open) * stiffness - current.speed * damping) * dt
      current.open += current.speed * dt
      if (Math.abs(target - current.open) < 0.0008 && Math.abs(current.speed) < 0.004) {
        current.open = target
        current.speed = 0
        draw(target)
        return
      }
      draw(current.open)
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [state])

  return group
}

const ticks = Array.from({ length: 120 }, (_, i) => ({ angle: i * 3, long: i % 10 === 0 }))

/** Blades facing the light source's far side are lit; the others stay dark. */
const shade = (i: number) => Math.round(50 + 50 * Math.cos((i / BLADES) * Math.PI * 2 + 0.9))

export function Scene({ state }: { state: SceneState }) {
  const blades = useBlades(state)
  const [initial] = useState(() => bladePaths(BLADES, OUTER, 0.02))
  return (
    <div className="scene" data-state={state} data-testid="scene" aria-hidden="true">
      <div className="scene-lens">
        <svg viewBox="-500 -500 1000 1000">
          <defs>
            <radialGradient id="lens-core" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={OUTER}>
              <stop offset="0" stopColor="var(--core)" />
              <stop offset="0.07" stopColor="var(--core)" />
              <stop offset="0.34" stopColor="var(--glow)" />
              <stop offset="0.75" stopColor="var(--ember)" />
              <stop offset="1" stopColor="var(--ember)" />
            </radialGradient>
            <radialGradient id="lens-edge" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={OUTER}>
              <stop offset="0" stopColor="var(--blade-edge)" />
              <stop offset="0.55" stopColor="var(--blade-edge)" stopOpacity="0.55" />
              <stop offset="1" stopColor="var(--blade-edge)" stopOpacity="0.12" />
            </radialGradient>
            <radialGradient id="lens-spill" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={OUTER}>
              <stop offset="0" stopColor="var(--core)" stopOpacity="0.8" />
              <stop offset="0.16" stopColor="var(--glow)" stopOpacity="0.6" />
              <stop offset="0.5" stopColor="var(--ember)" stopOpacity="0.28" />
              <stop offset="1" stopColor="var(--ember)" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle r="478" fill="none" stroke="var(--barrel)" strokeOpacity="0.18" />
          <g className="lens-dial" stroke="var(--barrel)">
            {ticks.map(({ angle, long }) => (
              <line
                key={angle}
                x1={long ? 424 : 440}
                x2="462"
                y1="0"
                y2="0"
                strokeOpacity={long ? 0.8 : 0.35}
                strokeWidth={long ? 3 : 1.5}
                transform={`rotate(${angle})`}
              />
            ))}
            <circle cx="410" cy="0" r="7" fill="var(--ember)" stroke="none" />
          </g>
          <circle r={OUTER + 14} fill="var(--blade-dark)" />
          <circle r={OUTER + 14} fill="none" stroke="var(--blade-lit)" strokeWidth="2" />
          <circle r={OUTER} fill="url(#lens-core)" className="lens-light" />
          <g ref={blades} stroke="url(#lens-edge)" strokeWidth="2" strokeLinejoin="round">
            {initial.map((d, i) => (
              <path
                key={i}
                d={d}
                style={{ fill: `color-mix(in oklab, var(--blade-lit) ${shade(i)}%, var(--blade-dark))` }}
              />
            ))}
          </g>
          <circle r={OUTER} fill="url(#lens-spill)" className="lens-light" />
        </svg>
      </div>
      <div className="scene-beam" />
      <div className="scene-flood" />
    </div>
  )
}

const MARK = bladePaths(7, 44, 0.34)
const MARK_CLOSED = bladePaths(7, 44, 0)

/** The small aperture: brand mark, loader and "closed" illustration. */
export function Mark({ size = 28, turning = false, closed = false }: { size?: number; turning?: boolean; closed?: boolean }) {
  return (
    <svg viewBox="-50 -50 100 100" width={size} height={size} aria-hidden="true" className="flex-none">
      <circle r="48" fill="var(--blade-dark)" stroke="var(--line-strong)" strokeWidth="2" />
      <circle r="44" fill="var(--glow)" />
      <g
        className={turning ? 'mark-turning' : undefined}
        fill="var(--blade-lit)"
        stroke={closed ? 'var(--blade-edge)' : 'var(--blade-dark)'}
        strokeWidth={closed ? 0.6 : 2.5}
      >
        {(closed ? MARK_CLOSED : MARK).map((d, i) => (
          <path
            key={d}
            d={d}
            style={closed ? { fill: `color-mix(in oklab, var(--blade-lit) ${shade(i * 1.57)}%, var(--blade-dark))` } : undefined}
          />
        ))}
      </g>
    </svg>
  )
}
