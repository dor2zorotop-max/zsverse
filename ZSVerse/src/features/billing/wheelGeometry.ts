export function wheelSectors(weights: number[]) {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (!Number.isFinite(total) || total <= 0 || weights.some(weight => !Number.isFinite(weight) || weight <= 0)) return []

  let cumulative = 0
  return weights.map(weight => {
    const start = cumulative * 360 / total
    cumulative += weight
    const end = cumulative * 360 / total
    return {start, end, midpoint: (start + end) / 2, percent: weight / total * 100}
  })
}

export function wheelTarget(prizes: {code: string; weight: number}[], code: string, previous: number) {
  const index = prizes.findIndex(prize => prize.code === code)
  const sector = wheelSectors(prizes.map(prize => prize.weight))[index]
  if (!sector) throw new Error('当前转盘没有该奖项，请查看抽奖记录。')
  return Math.ceil(previous / 360) * 360 + 1800 - sector.midpoint
}
