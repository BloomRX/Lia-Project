/**
 * Phase 8.0A-3: the Home page view-model - small, PURE and metadata-only.
 *
 * The view stays declarative: every fact below derives from state the
 * launcher already owns (home status, voice readiness). No preparation
 * logic, no runtime knowledge, no invented capabilities - Home consumes,
 * it never decides.
 */

export interface HomeAiChipVm {
  label: string
  variant: 'ready' | 'warning'
}

/** IA/conversation readiness, in product words (never infrastructure detail). */
export function homeAiChipVm(status: unknown, language?: string): HomeAiChipVm {
  const ready = Boolean((status as Record<string, any> | undefined)?.ai?.ready)
  const english = language?.startsWith('en')
  return ready
    ? { label: english ? 'AI ready' : 'IA pronta', variant: 'ready' }
    : { label: english ? 'AI needs setup' : 'IA a configurar', variant: 'warning' }
}

/**
 * The honest blocker shown when conversation cannot start (existing
 * behavior, same words) - undefined once IA is configured.
 */
export function homeBlockerHintVm(status: unknown, language?: string): string | undefined {
  const s = status as Record<string, any> | undefined
  if (s?.ai?.ready !== false)
    return undefined
  return language?.startsWith('en')
    ? 'Set up an AI connection in AI & Resources to start a conversation.'
    : 'Configure uma conexão em IA & Recursos para conversar com a Lia.'
}

/** The primary action label follows the Stage phase (existing contract). */
export function homeConversationLabelVm(status: unknown, language?: string): string {
  const s = status as Record<string, any> | undefined
  const phase = s?.stage?.state?.phase
  const english = language?.startsWith('en')
  if (phase === 'running')
    return english ? 'Conversation open' : 'Conversando…'
  if (phase === 'starting')
    return english ? 'Opening the Stage…' : 'Abrindo o palco…'
  if (s?.ai?.ready === false)
    return english ? 'Set up AI' : 'Configurar IA'
  if (s?.ai?.ready !== true)
    return english ? 'Checking readiness…' : 'Verificando prontidão…'
  return english ? 'Talk to Lia' : 'Conversar com Lia'
}

/** The action blocks while the Stage is starting (existing contract). */
export function homeConversationStartingVm(status: unknown): boolean {
  return (status as Record<string, any> | undefined)?.stage?.state?.phase === 'starting'
}

export function homeConversationStoppingVm(status: unknown): boolean {
  return (status as Record<string, any> | undefined)?.stage?.state?.phase === 'stopping'
}

export function homeConversationStopRetryVm(status: unknown): boolean {
  const state = (status as Record<string, any> | undefined)?.stage?.state
  return state?.phase === 'error' && typeof state.pid === 'number' && state.pid > 0
}

export function homeConversationStopVisibleVm(status: unknown): boolean {
  const phase = (status as Record<string, any> | undefined)?.stage?.state?.phase
  return phase === 'running' || phase === 'stopping' || homeConversationStopRetryVm(status)
}

export function homeConversationStopMessagesVm(language?: string) {
  return language?.startsWith('en')
    ? { label: 'End conversation', stopping: 'Ending…', success: 'Conversation ended.', error: 'Could not end the conversation. Try again.' }
    : { label: 'Encerrar conversa', stopping: 'Encerrando…', success: 'Conversa encerrada.', error: 'Não foi possível encerrar a conversa. Tente novamente.' }
}

export function firstRunPanelVisible(setup: { completed?: boolean } | undefined): boolean {
  return setup?.completed !== true
}

export type FirstRunChoice = 'complete' | 'textOnly'
export type AiSource = 'local' | 'internet'
export type FirstRunProgress =
  | { step: 1, source?: AiSource, providerId?: string, hasSavedConnection?: true }
  | { step: 2 | 3 }

// Chromium already isolates Launcher state in its profile. Store only the
// UI checkpoint. Voice and AI settings still belong to the product document.
const progressKey = 'lia.launcher.first-run'

export function readFirstRunProgress(storage: Pick<Storage, 'getItem'>): FirstRunProgress | undefined {
  try {
    const entry = JSON.parse(storage.getItem(progressKey) ?? 'null')
    if (entry?.step === 2 || entry?.step === 3)
      return { step: entry.step }
    if (entry?.step === 1) {
      const source = entry.source === 'local' || entry.source === 'internet' ? entry.source as AiSource : undefined
      const providerId = source && typeof entry.providerId === 'string' && /^[\w-]{1,128}$/.test(entry.providerId)
        ? entry.providerId as string
        : undefined
      return { step: 1, source, providerId, ...(entry.hasSavedConnection === true ? { hasSavedConnection: true } : {}) }
    }
  }
  catch { /* A broken or unavailable checkpoint can be started again. */ }
}

export function writeFirstRunProgress(storage: Pick<Storage, 'setItem' | 'removeItem'>, progress?: FirstRunProgress): void {
  if (progress)
    storage.setItem(progressKey, JSON.stringify(progress))
  else
    storage.removeItem(progressKey)
}

export function firstRunStep(progress: FirstRunProgress | undefined, hasModel: boolean): 1 | 2 | 3 {
  const step = progress?.step ?? 1
  return step === 1 && hasModel ? 2 : step
}

export function firstRunChoicePayload(choice: FirstRunChoice) {
  return { update: { voice: { enabled: choice === 'complete' } } }
}

export function firstRunFromSavedConnections(connections: { definitionId: string, localOnly?: boolean }[]): FirstRunProgress | undefined {
  if (connections.length === 0)
    return undefined
  // With several saved connections, let the user choose a source again.
  if (connections.length > 1)
    return { step: 1, hasSavedConnection: true }
  const connection = connections[0]!
  return { step: 1, source: connection.localOnly ? 'local' : 'internet', providerId: connection.definitionId }
}

export function offersLocalAi(catalog: unknown): boolean {
  return Array.isArray(catalog) && catalog.some(provider => provider?.availability === 'ready' && provider.localOnly === true)
}

export function firstRunAiCopy(english: boolean) {
  return english
    ? {
        title: 'How will Lia think?',
        local: 'On this computer',
        localNote: 'Use local AI without a key. You’ll need a model running on your computer.',
        recommended: 'Recommended',
        internet: 'An online service',
        internetNote: 'Choose a service to help me think. It may require a key or charge for use.',
        later: 'Set up later',
      }
    : {
        title: 'Como a Lia vai pensar?',
        local: 'Neste computador',
        localNote: 'Use IA local sem chave. Você precisa ter um modelo rodando neste computador.',
        recommended: 'Recomendado',
        internet: 'Um serviço na internet',
        internetNote: 'Escolha quem vai me ajudar a pensar. O serviço pode pedir uma chave ou cobrar pelo uso.',
        later: 'Configurar depois',
      }
}
