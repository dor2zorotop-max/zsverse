export function quoteFields(reserve:number, source:'ledger'|'hosted'|'acceptance'='ledger') {
  return {
    quoteId:'ca183750-3219-4fc3-a5a8-c8c9333d61c8', expiresAt:'2099-01-01T00:00:00Z',
    payloadSha256:'a'.repeat(64), reserveCredits:reserve, estimatedCredits:reserve,
    breakdown:{source,localReserveCredits:source==='hosted'?0:reserve,hostedReserveCredits:source==='hosted'?reserve:0},
  }
}
