import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/index.css', 'utf8')

describe('desktop scroll containment', () => {
  it('keeps the document fixed while main and sidebar scroll independently', () => {
    expect(css).toMatch(/html, body, #root\s*\{[^}]*height:\s*100%[^}]*overflow:\s*hidden/)
    expect(css).toMatch(/\.app-shell\s*\{[^}]*height:\s*100vh[^}]*overflow:\s*hidden/)
    expect(css).toMatch(/\.content-area\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/)
    expect(css).toMatch(/\.sidebar\s*\{[^}]*min-height:\s*0[^}]*height:\s*100%[^}]*overflow-y:\s*auto/)
  })
})
