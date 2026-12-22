/**
 * Geometry of an iris diaphragm. The opening is a regular polygon; each blade
 * is the wedge between two neighbouring blade edges. Neighbours share an edge,
 * so any opening from 0 to 1 closes without gaps or overlap.
 */
const point = (radius: number, angle: number) =>
  [radius * Math.cos(angle), radius * Math.sin(angle)] as const

const text = ([x, y]: readonly [number, number]) => `${x.toFixed(2)} ${y.toFixed(2)}`

export function bladePaths(count: number, outer: number, open: number): string[] {
  const step = (Math.PI * 2) / count
  const radius = outer * Math.max(0.012, Math.min(0.96, open))
  const twist = open * 1.5
  const bend = outer * 1.15

  const corners = Array.from({ length: count }, (_, i) => point(radius, twist + i * step))
  const rims = corners.map((corner, i) => {
    // Extend the side (i-1 → i) beyond the corner until it meets the rim.
    const previous = corners[(i + count - 1) % count] ?? corner
    const dx = corner[0] - previous[0]
    const dy = corner[1] - previous[1]
    const length = Math.hypot(dx, dy)
    const along = (corner[0] * dx + corner[1] * dy) / length
    const reach = Math.sqrt(along * along + outer * outer - radius * radius) - along
    return [corner[0] + (dx / length) * reach, corner[1] + (dy / length) * reach] as const
  })

  return corners.map((corner, i) => {
    const next = (i + 1) % count
    const nextCorner = corners[next] ?? corner
    const rim = rims[i] ?? corner
    const nextRim = rims[next] ?? corner
    return [
      `M${text(corner)}`,
      `A${bend} ${bend} 0 0 1 ${text(rim)}`,
      `A${outer} ${outer} 0 0 1 ${text(nextRim)}`,
      `A${bend} ${bend} 0 0 0 ${text(nextCorner)}`,
      'Z',
    ].join('')
  })
}
