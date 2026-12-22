import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderChannel } from '../../types'
import { ProviderSettings } from './ProviderSettings'

const mocks = vi.hoisted(() => ({
  listProviderChannels: vi.fn(), listProviderChannelTemplates: vi.fn(), providerCredentialStatus: vi.fn(),
  validateResearchChannel: vi.fn(), testResearchChannelLive: vi.fn(), setDefaultProviderChannel: vi.fn(),
  testProviderChannel: vi.fn(), createProviderChannelFromTemplate: vi.fn(), saveProviderChannel: vi.fn(), saveProviderCredential: vi.fn(), deleteProviderCredential: vi.fn(),
  t: (key: string) => key, notify: vi.fn(),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.t }) }))
vi.mock('../../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('../../services/ipc', () => ({ api: mocks, asAppError: (error: unknown) => error }))

const research: ProviderChannel = {
  id: 'research-test', role: 'research', providerFamily: 'openai_compatible_custom', channelKind: 'custom', presetId: null,
  displayName: 'Relay Research', isDefault: false, isEnabled: true, baseUrl: 'https://relay.example.test',
  textEndpointPath: '/v1/responses', imageGenerationPath: null, imageEditPath: null, authType: 'bearer', defaultModel: 'custom-model',
  capabilities: { supportsStructuredText: false, supportsImageGeneration: false, supportsImageEditing: false, supportsReferenceImages: false,
    maxReferenceImages: 0, supportedReferenceMimeTypes: [], supportsStrictJsonSchema: false, supportsCustomBaseUrl: true,
    acceptsB64Json: false, acceptsUrl: true, verification: 'custom_unverified', supportsWebSearch: true,
    researchProtocol: 'responses_web_search', researchCapabilityStatus: 'configured' },
  config: { apiProtocol: null, authHeaderName: null, timeoutMs: null, advancedModel: null, imageToolModel: null, hostedHostModel: null, hostedImagePath: null, connectionTestPath: null, responseMode: null, outputFormat: null, sizeEnforcement: null, qualityMapping: null, sendOutputFormat: false }, createdAt: '', updatedAt: '', runtimeStatus: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviderChannels.mockResolvedValue([research])
  mocks.listProviderChannelTemplates.mockResolvedValue([])
  mocks.providerCredentialStatus.mockResolvedValue({ configured: true, maskedPreview: 'masked-key' })
  mocks.validateResearchChannel.mockResolvedValue({ success: true })
  mocks.testResearchChannelLive.mockResolvedValue({ success: true })
  mocks.saveProviderChannel.mockResolvedValue(research)
})

describe('Research settings', () => {
  it('loads configured status and validates locally without live requests', async () => {
    render(<ProviderSettings />)
    expect(await screen.findByRole('button', { name: 'research.validateConfig' })).toBeInTheDocument()
    expect(mocks.testResearchChannelLive).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'research.validateConfig' }))
    await waitFor(() => expect(mocks.validateResearchChannel).toHaveBeenCalledWith('research-test'))
    expect(mocks.testResearchChannelLive).not.toHaveBeenCalled()
    expect(screen.queryByText('research.states.verified')).not.toBeInTheDocument()
  })

  it('requires cost confirmation for the explicit one-query live test', async () => {
    render(<ProviderSettings />)
    const live = await screen.findByRole('button', { name: 'research.liveTest' })
    await waitFor(() => expect(live).toBeEnabled())
    fireEvent.click(live)
    expect(screen.getByText('research.costNotice')).toBeInTheDocument()
    expect(mocks.testResearchChannelLive).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(mocks.testResearchChannelLive).not.toHaveBeenCalled()
    fireEvent.click(live)
    fireEvent.click(screen.getByRole('button', { name: 'research.confirm' }))
    await waitFor(() => expect(mocks.testResearchChannelLive).toHaveBeenCalledExactlyOnceWith('research-test', true))
  })

  it('preserves credential when editing model with a blank key', async () => {
    render(<ProviderSettings />)
    fireEvent.click(await screen.findByRole('button', { name: 'common.edit' }))
    fireEvent.change(screen.getByDisplayValue('custom-model'), { target: { value: 'new-model' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
    await waitFor(() => expect(mocks.saveProviderChannel).toHaveBeenCalledWith(expect.objectContaining({ defaultModel: 'new-model' })))
    expect(mocks.saveProviderCredential).not.toHaveBeenCalled()
    expect(mocks.deleteProviderCredential).not.toHaveBeenCalled()
  })

  it('uses one default AI channel while exposing separate capabilities', async () => {
    mocks.listProviderChannels.mockResolvedValue([
      { ...research, id: 'text', displayName: 'Text', role: 'text', isDefault: true, capabilities: { ...research.capabilities, supportsStructuredText: true, supportsStrictJsonSchema: true } },
      { ...research, id: 'image', displayName: 'Image', role: 'image', isDefault: true, capabilities: { ...research.capabilities, supportsImageGeneration: true } }, research,
    ])
    render(<ProviderSettings />)
    await screen.findByLabelText('默认 AI 通道')
    expect(screen.queryByLabelText('m3.providers.defaultText')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('m3.providers.defaultImage')).not.toBeInTheDocument()
    expect(screen.getByText('已配置 对话')).toBeInTheDocument()
    expect(screen.getAllByText(/联网/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/图片/).length).toBeGreaterThan(0)
    const select = screen.getAllByRole('combobox')[0]!
    fireEvent.change(select, { target: { value: 'text' } })
    await waitFor(() => expect(mocks.setDefaultProviderChannel).toHaveBeenCalledExactlyOnceWith('text'))
  })
})

  it('starts empty without reading credentials or creating template channels', async () => {
    mocks.listProviderChannels.mockResolvedValue([])
    mocks.listProviderChannelTemplates.mockResolvedValue([{ id: 'openai_official_text', displayName: 'OpenAI Official', channel: { ...research, role: 'text' } }])
    render(<ProviderSettings />)
    await screen.findByText('fresh.empty')
    expect(screen.getByText('fresh.hint')).toBeInTheDocument()
    expect(mocks.providerCredentialStatus).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'm3.providers.create' }))
    expect(await screen.findByRole('button', { name: 'fresh.saveTest' })).toBeInTheDocument()
    expect(mocks.createProviderChannelFromTemplate).not.toHaveBeenCalled()
    expect(mocks.saveProviderChannel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
    expect(mocks.testProviderChannel).not.toHaveBeenCalled()
  })
