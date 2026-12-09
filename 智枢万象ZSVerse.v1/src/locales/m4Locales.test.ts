import { describe, expect, it } from 'vitest'
import en from './m4-en-US.json'
import zh from './m4-zh-CN.json'

describe('M4 locale resources', () => {
  it('keeps the complete daily workflow bilingual', () => {
    const paths = [
      ['title'], ['generatePlan'], ['startProduction'], ['batchTitle'],
      ['readinessValues', 'ready'], ['readinessValues', 'needs_reference'],
      ['statusValues', 'queued_for_publish'], ['settings', 'autoImages'],
      ['publish', 'readyYes'], ['noImageProvider'],
      ['errors', 'poolExhausted'], ['errors', 'itemAlreadyProcessed'],
      ['errors', 'batchAlreadyRunning'],
    ]
    for (const path of paths) {
      expect(read(zh.m4, path)).toBeTruthy()
      expect(read(en.m4, path)).toBeTruthy()
    }
  })
})

function read(value: object, path: string[]) {
  return path.reduce<unknown>((current, key) => (
    typeof current === 'object' && current !== null
      ? (current as Record<string, unknown>)[key]
      : undefined
  ), value)
}
