import type { ImageReference } from './libraryApi'
import { invoke } from '@tauri-apps/api/core'
import type { DiscoveryOutput, DiscoveryRequest, SavedDiscoveryPost } from './discovery'
export type Platform = 'xiaohongshu' | 'xianyu' | 'douyin'
export interface Draft { referenceImages?: ImageReference[]; cloudAssetIds?: string[]; id: string; topic: string; platform: Platform; title: string; body: string; tags: string; sellingPoints: string; imageSuggestion: string; createdAt: string; updatedAt: string; referenceContext?: string; titleOptions?: string[] }
export interface Config { name: string; baseUrl: string; model: string; family: string; protocol: string; configured: boolean; lastTest: string | null }
export interface ConfigInput { name: string; baseUrl: string; model: string; family: string; protocol: string; apiKey: string }
export interface GenerateInput { topic: string; platform: Platform; count: number; style: string; referenceContext?: string; confirmed?: boolean; imageReferences?: ImageReference[] }
export const mvpApi = {
  status: () => invoke<Config | null>('mvp_status'),
  saveConfig: (input: ConfigInput) => invoke<Config>('mvp_save_config', { input }),
  testText: () => invoke<string>('mvp_test_text', { confirmed: true }),
  generate: (input: GenerateInput, managed = false, quoteId?: string) => invoke<Draft[]>('mvp_generate', { input, ...(managed ? { managed: true, ...(quoteId ? {quoteId, requestId:crypto.randomUUID()} : {}) } : {}), ...(input.imageReferences?.length ? {imageReferences:input.imageReferences}: {}) }),
  list: () => invoke<Draft[]>('mvp_list_drafts'),
  save: (input: Draft) => invoke<Draft>('mvp_save_draft', { input, ...(input.referenceImages?.length ? {imageIds:input.referenceImages.map(i=>i.id)}:{}) }),
  delete: (id: string) => invoke<void>('mvp_delete_draft', { id }),
  openFolder: async () => { const path = await invoke<string>('mvp_data_directory'); return invoke<void>('open_local_folder', { path, create: false }) },
  searchDiscovery: (input: DiscoveryRequest, workflowId: string) => invoke<{ runId: string; output: DiscoveryOutput }>('mvp_search_discovery', { input, workflowId }),
  saveDiscoverySelection: (runId: string, postIndices: number[]) => invoke<SavedDiscoveryPost[]>('mvp_save_discovery_selection', { runId, postIndices }),
  readDiscoveryBody: (id: string) => invoke<{ selection: SavedDiscoveryPost; bodyRead: boolean }>('mvp_read_discovery_body', { id }),
  listDiscoverySelections: () => invoke<SavedDiscoveryPost[]>('mvp_list_discovery_selections'),
  deleteDiscoverySelection: (id: string) => invoke<void>('mvp_delete_discovery_selection', { id }),
}
