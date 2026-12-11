// Only the intended quantity and order references belong on the device.
// The API owns prices, eligibility, order status and balances.
export interface CheckoutPlan {
  skuVersion: string
  quantity: number
  orderIds: string[]
}

export const planKey = (scope: string) => 'zsverse-checkout-v1:' + scope
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function readPlan(scope: string): CheckoutPlan | null {
  if (!scope) throw new Error('Missing account scope')
  const raw = localStorage.getItem(planKey(scope))
  if (raw === null) return null
  const plan = JSON.parse(raw)
  if (!plan || typeof plan.skuVersion !== 'string' || !Number.isInteger(plan.quantity) ||
      plan.quantity < 1 || plan.quantity > 20 || !Array.isArray(plan.orderIds) ||
      !plan.orderIds.length || plan.orderIds.length > plan.quantity ||
      !plan.orderIds.every((id: unknown) => typeof id === 'string' && uuid.test(id)) ||
      new Set(plan.orderIds).size !== plan.orderIds.length) throw new Error('Invalid saved checkout')
  return plan
}

export async function reservePart(scope: string, previous: CheckoutPlan | null, skuVersion: string,
    quantity: number, index: number, pendingId?: string): Promise<CheckoutPlan> {
  return navigator.locks.request(planKey(scope), () => {
    const stored = readPlan(scope)
    if (JSON.stringify(stored) !== JSON.stringify(previous)) throw new Error('Checkout has changed')
    if (stored && (stored.quantity !== quantity || stored.skuVersion !== skuVersion)) throw new Error('Checkout mismatch')
    const ids = stored?.orderIds ?? []
    if (index < 0 || index >= quantity || index > ids.length) throw new Error('Invalid installment')
    if (stored && ids[index]) return stored
    const next = { skuVersion, quantity, orderIds: [...ids, pendingId ?? crypto.randomUUID()] }
    localStorage.setItem(planKey(scope), JSON.stringify(next))
    return next
  })
}

export async function finishPlan(scope: string, previous: CheckoutPlan) {
  await navigator.locks.request(planKey(scope), () => {
    if (JSON.stringify(readPlan(scope)) === JSON.stringify(previous)) localStorage.removeItem(planKey(scope))
  })
}
