export function allocateDailyCounts(target: number, ratios: [number, number, number]): [number, number, number] {
  if (target <= 0) return [0, 0, 0]
  const counts = ratios.map((ratio) => Math.floor(target * ratio / 100))
  const remainders = ratios
    .map((ratio, index) => ({ remainder: target * ratio % 100, index }))
    .sort((left, right) => right.remainder - left.remainder || left.index - right.index)
  let remaining = target - counts.reduce((sum, value) => sum + value, 0)
  for (const { index } of remainders) {
    if (remaining <= 0) break
    counts[index] = (counts[index] ?? 0) + 1
    remaining -= 1
  }
  return [counts[0] ?? 0, counts[1] ?? 0, counts[2] ?? 0]
}
