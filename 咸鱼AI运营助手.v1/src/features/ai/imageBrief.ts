import type { ImageStudioSeed } from '../../types'

export function imageBriefPrompt(seed: ImageStudioSeed): string {
  const brief = seed.imageBrief
  const overlay = brief.textOverlaySuggestions.length
    ? `Text overlay suggestions: ${brief.textOverlaySuggestions.join('; ')}.`
    : ''
  return [
    `Create a polished product image for "${seed.productTitle}".`,
    `Purpose: ${brief.purpose}. Visual direction: ${brief.visualDirection}.`,
    `Main subject: ${brief.mainSubject}. Composition: ${brief.composition}.`,
    `Environment: ${brief.environment}. Lighting: ${brief.lighting}.`,
    `Recommended aspect ratio: ${brief.recommendedAspectRatio}. ${overlay}`,
  ].join('\n')
}

export function sizeForRatio(ratio: string): string {
  const normalized = ratio.replace(/\s/g, '')
  if (normalized.includes('16:9')) return '2048x1152'
  if (normalized.includes('1:1')) return '1024x1024'
  return '1152x2048'
}
