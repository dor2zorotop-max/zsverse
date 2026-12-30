import type { Draft } from './api'

export function draftImagePrompt(draft: Pick<Draft, 'title' | 'body' | 'platform' | 'tags'>): string {
  const excerpt = (text: string, count: number) => Array.from(text).slice(0, count).join('')
  return `为${draft.platform === 'xiaohongshu' ? '小红书帖子' : '闲鱼介绍'}创作一张主题配图。\n主题：${excerpt(draft.title, 200)}\n正文参考（节选）：\n${excerpt(draft.body, 1800)}\n关键词：${excerpt(draft.tags, 150)}\n画面要求：围绕正文重点选择具体物体或场景，主体清晰，留白适度，无水印。不要编造案例、订单、报价、资质或数据。`
}
