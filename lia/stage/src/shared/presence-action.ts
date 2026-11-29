import type { PresenceBounds } from '../../../core/src/presence/index.ts'

const edge = 8
const maxWidth = 184
const height = 38

export function presenceActionBounds(bounds: PresenceBounds): PresenceBounds | undefined {
  const width = Math.min(maxWidth, bounds.width - edge * 2)
  if (width > 0 && bounds.height >= height + edge * 2)
    return { x: bounds.x + Math.floor((bounds.width - width) / 2), y: bounds.y + bounds.height - edge - height, width, height }
}

export function containsPresencePoint(bounds: PresenceBounds, point: { x: number, y: number }): boolean {
  return point.x >= bounds.x && point.x < bounds.x + bounds.width && point.y >= bounds.y && point.y < bounds.y + bounds.height
}
