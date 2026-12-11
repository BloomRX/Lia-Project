<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import PageHeading from '../components/concept/PageHeading.vue'
import LiaButton from '../components/lia/LiaButton.vue'
import LiaPanel from '../components/lia/LiaPanel.vue'
import { voiceStatusChipVm } from '../components/voice-engine-card.vm'
import { pickVoiceEngineLocale } from '../voice-engine-strings'

/**
 * Diagnostics / Advanced (Phase 7, architecture item 8): runtime health,
 * install state, stage availability, boot timings (the measured evidence
 * of item 15) and the stage log tail. Non-technical phrasing on the
 * surface; paths and logs one click deeper.
 */
const props = defineProps<{ api: any, status: any, language?: string }>()
const emit = defineEmits<{ refresh: [] }>()
const copy = computed(() => pickVoiceEngineLocale(props.language) === 'en-US'
  ? {
      title: 'Diagnostics', intro: 'Check the status of voice, the conversation window and settings.', voiceSummary: 'Local voice', stageSummary: 'Conversation window', storageSummary: 'Configuration and library', unknown: 'unknown', yes: 'yes', no: 'no',
      voiceInstalled: 'Local voice installed', voiceMissing: 'Missing for the local voice', voiceState: 'Process state', voiceReadiness: 'Voice readiness',
      voiceOnDemand: 'On demand in the conversation window', stageAvailable: 'Stage (companion) available',
      stageState: 'Stage state', voices: 'Imported voices', config: 'Configuration document',
      timings: 'Startup evidence', noTimings: 'no marks recorded yet', bridge: 'Stage contract (read only)',
      paths: 'Canonical paths', userData: 'User data', voiceLibrary: 'Voice library',
      loading: 'Loading…', retry: 'Try again',
      refresh: 'Refresh readings', refreshPending: 'Refreshing readings…',
      voiceFailed: 'Could not check the local voice requirements.',
      readinessFailed: 'Could not check voice readiness.',
      bridgeDetails: 'Show contract details', noBridge: 'No contract details available.',
      timingsFailed: 'Could not read the startup marks.', bridgeFailed: 'Could not read the Stage contract.',
      hub: 'Lia Agent Hub', hubFailed: 'Could not read the Lia Agent Hub catalog.',
      hubMissing: 'Lia Agent Hub has not published a catalog for this profile.',
      hubEmpty: 'The catalog has no active capability.',
      hubCount: (count: number) => count === 1 ? '1 active capability published' : `${count} active capabilities published`,
      hubCli: 'Local Hub CLI for the Stage', hubList: 'See capabilities', hubRefresh: 'Read catalog again',
      hubNote: 'Being listed grants no permission: the Stage still asks before using the Hub.',
      hubType: {
        'agent-skill': 'Agent skill', 'mcp-server': 'MCP server', 'cli-tool': 'Command-line tool',
        'api-service': 'API service', 'plugin': 'Plugin', 'framework': 'Framework',
        'provider-model': 'Provider model', 'workflow': 'Workflow', 'template': 'Template', 'reference': 'Reference',
      },
      phases: { error: 'error', notInstalled: 'not installed', ready: 'ready', running: 'running', starting: 'starting', stopped: 'stopped', stopping: 'stopping' },
      configStates: { invalid: 'invalid', missing: 'not created', ok: 'available', 'read-error': 'could not read' },
    }
  : {
      title: 'Diagnósticos', intro: 'Confira o estado da voz, da janela de conversa e da configuração.', voiceSummary: 'Voz local', stageSummary: 'Janela da conversa', storageSummary: 'Configuração e biblioteca', unknown: 'desconhecido', yes: 'sim', no: 'não',
      voiceInstalled: 'Voz local instalada', voiceMissing: 'Falta para a voz local', voiceState: 'Estado do processo', voiceReadiness: 'Prontidão da voz',
      voiceOnDemand: 'Sob demanda na janela da conversa', stageAvailable: 'Stage (companhia) disponível',
      stageState: 'Estado do stage', voices: 'Vozes importadas', config: 'Documento de configuração',
      timings: 'Evidência de inicialização', noTimings: 'nenhuma marca registrada ainda', bridge: 'Contrato com o stage (somente leitura)',
      paths: 'Caminhos canônicos', userData: 'Dados do usuário', voiceLibrary: 'Biblioteca de vozes',
      loading: 'Carregando…', retry: 'Tentar de novo',
      refresh: 'Atualizar leituras', refreshPending: 'Atualizando leituras…',
      voiceFailed: 'Não foi possível conferir os requisitos da voz local.',
      readinessFailed: 'Não foi possível conferir a prontidão da voz.',
      bridgeDetails: 'Mostrar detalhes do contrato', noBridge: 'Nenhum detalhe do contrato disponível.',
      timingsFailed: 'Não foi possível ler as marcas de inicialização.', bridgeFailed: 'Não foi possível ler o contrato com o stage.',
      hub: 'Lia Agent Hub', hubFailed: 'Não foi possível ler o catálogo do Lia Agent Hub.',
      hubMissing: 'O Lia Agent Hub ainda não publicou um catálogo neste perfil.',
      hubEmpty: 'O catálogo não tem capacidade ativa.',
      hubCount: (count: number) => count === 1 ? '1 capacidade ativa publicada' : `${count} capacidades ativas publicadas`,
      hubCli: 'CLI local do Hub para o Stage', hubList: 'Ver capacidades', hubRefresh: 'Ler catálogo de novo',
      hubNote: 'Estar na lista não dá permissão: o Stage continua perguntando antes de usar o Hub.',
      hubType: {
        'agent-skill': 'Habilidade de agente', 'mcp-server': 'Servidor MCP', 'cli-tool': 'Ferramenta de linha de comando',
        'api-service': 'Serviço de API', 'plugin': 'Extensão', 'framework': 'Framework',
        'provider-model': 'Modelo de provedor', 'workflow': 'Fluxo de trabalho', 'template': 'Modelo reutilizável', 'reference': 'Referência',
      },
      phases: { error: 'erro', notInstalled: 'não instalado', ready: 'pronto', running: 'em execução', starting: 'iniciando', stopped: 'parado', stopping: 'encerrando' },
      configStates: { invalid: 'inválido', missing: 'ainda não criado', ok: 'disponível', 'read-error': 'não foi possível ler' },
    })

type LoadState = 'failed' | 'loading' | 'ready'
const voiceMissing = ref<string>()
const voiceState = ref<LoadState>('loading')
const readinessState = ref<LoadState>('loading')
const readiness = ref<Parameters<typeof voiceStatusChipVm>[0]>()
const timings = ref<{ ms: number, name: string }[]>([])
const timingsState = ref<LoadState>('loading')
const bridge = ref<any>(undefined)
const bridgeState = ref<LoadState>('loading')
type HubCapabilityType = keyof typeof copy.value.hubType
interface HubCatalog { status: 'missing' | 'ready' | 'unavailable', capabilities?: { name: string, type: HubCapabilityType }[], cliConfigured: boolean }
const hub = ref<HubCatalog>()
const hubState = ref<LoadState>('loading')
const reading = computed(() => [voiceState.value, readinessState.value, timingsState.value, bridgeState.value].includes('loading'))

// Each reading fails on its own: this page is where someone looks when
// something is already wrong, so a failure must not read as an empty result.
async function load(state: typeof timingsState, read: () => Promise<void>): Promise<void> {
  state.value = 'loading'
  try {
    await read()
    state.value = 'ready'
  }
  catch {
    state.value = 'failed'
  }
}
const loadTimings = () => load(timingsState, async () => { timings.value = await props.api?.timings?.() ?? [] })
const loadBridge = () => load(bridgeState, async () => { bridge.value = await props.api?.bridge?.() })
// An unreadable index is a failure of this reading, not an empty catalog.
const loadHub = () => load(hubState, async () => {
  hub.value = undefined
  hub.value = await props.api?.hubCatalog?.()
  if (!hub.value || hub.value.status === 'unavailable')
    throw new Error('hub-catalog')
})
const hubTypes = computed(() => {
  const counts = new Map<string, number>()
  for (const { type } of hub.value?.capabilities ?? []) {
    const label = copy.value.hubType[type]
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], pickVoiceEngineLocale(props.language)))
    .map(([label, count]) => `${label} (${count})`).join(' · ')
})
const hubMessage = computed(() => {
  if (hubState.value === 'loading')
    return copy.value.loading
  if (hubState.value === 'failed')
    return ''
  if (hub.value?.status === 'missing')
    return copy.value.hubMissing
  const count = hub.value?.capabilities?.length ?? 0
  return count ? copy.value.hubCount(count) : copy.value.hubEmpty
})

// The voice card speaks in product words; the component is named here.
const loadVoiceMissing = () => load(voiceState, async () => {
  voiceMissing.value = (await props.api?.voiceEngineState?.())?.missingRequirement
})
const loadVoiceReadiness = () => load(readinessState, async () => {
  readiness.value = await props.api?.voiceProvisioningState?.()
})

function loadReadings() {
  void loadVoiceMissing()
  void loadVoiceReadiness()
  void loadTimings()
  void loadBridge()
}

onMounted(() => {
  loadReadings()
  if (props.api?.hubCatalog)
    void loadHub()
})

function refreshReadings() {
  if (reading.value)
    return
  emit('refresh')
  loadReadings()
}

function availability(value: unknown): string {
  return value === true ? copy.value.yes : value === false ? copy.value.no : copy.value.unknown
}

function stateLabel(labels: Record<string, string>, state: unknown): string {
  return typeof state === 'string' && Object.hasOwn(labels, state) ? labels[state]! : copy.value.unknown
}

const summaryGroups = computed(() => [
  {
    id: 'voice',
    name: copy.value.voiceSummary,
    rows: [
      { label: copy.value.voiceInstalled, value: availability(props.status?.voice?.installed) },
      { label: copy.value.voiceReadiness, value: readinessState.value === 'loading'
        ? copy.value.loading
        : readinessState.value === 'ready' && readiness.value
          ? voiceStatusChipVm(readiness.value, props.language).label
          : copy.value.unknown },
      { label: copy.value.voiceState, value: props.status?.voice?.phase === 'stopped' && props.status.voice.installed
        ? copy.value.voiceOnDemand
        : stateLabel(copy.value.phases, props.status?.voice?.phase) },
      ...(voiceState.value === 'ready' && voiceMissing.value ? [{ label: copy.value.voiceMissing, value: voiceMissing.value }] : []),
    ],
  },
  {
    id: 'conversation',
    name: copy.value.stageSummary,
    rows: [
      { label: copy.value.stageAvailable, value: availability(props.status?.stage?.available) },
      { label: copy.value.stageState, value: stateLabel(copy.value.phases, props.status?.stage?.state?.phase) },
    ],
  },
  {
    id: 'data',
    name: copy.value.storageSummary,
    rows: [
      { label: copy.value.config, value: stateLabel(copy.value.configStates, props.status?.config?.status) },
      { label: copy.value.voices, value: typeof props.status?.voices?.count === 'number' ? props.status.voices.count : copy.value.unknown },
    ],
  },
])
</script>

<template>
  <section class="diag" aria-labelledby="diagnostics-title">
    <PageHeading icon="diagnostics" :title="copy.title" :subtitle="copy.intro" title-id="diagnostics-title">
      <LiaButton type="button" :disabled="reading" @click="refreshReadings">
        {{ reading ? copy.refreshPending : copy.refresh }}
      </LiaButton>
    </PageHeading>

    <div class="diag-summary">
      <LiaPanel v-for="group in summaryGroups" :key="group.id" :aria-labelledby="`diagnostics-summary-${group.id}`">
        <h3 :id="`diagnostics-summary-${group.id}`">{{ group.name }}</h3>
        <dl class="diag-facts">
          <div v-for="r in group.rows" :key="r.label">
            <dt class="dim">{{ r.label }}</dt>
            <dd>{{ r.value }}</dd>
          </div>
        </dl>
        <template v-if="group.id === 'voice'">
          <div v-if="voiceState === 'failed'">
            <p role="alert">{{ copy.voiceFailed }}</p>
            <LiaButton type="button" @click="loadVoiceMissing">{{ copy.retry }}</LiaButton>
          </div>
          <div v-if="readinessState === 'failed'">
            <p role="alert">{{ copy.readinessFailed }}</p>
            <LiaButton type="button" @click="loadVoiceReadiness">{{ copy.retry }}</LiaButton>
          </div>
        </template>
      </LiaPanel>
    </div>

    <div class="diag-readings">
      <LiaPanel aria-labelledby="diagnostics-startup-title">
        <h3 id="diagnostics-startup-title">
          {{ copy.timings }}
        </h3>
        <p v-if="timingsState === 'loading'" class="dim" role="status">
          {{ copy.loading }}
        </p>
        <div v-else-if="timingsState === 'failed'">
          <p role="alert">
            {{ copy.timingsFailed }}
          </p>
          <LiaButton type="button" @click="loadTimings">
            {{ copy.retry }}
          </LiaButton>
        </div>
        <p v-else-if="!timings.length" class="dim">
          {{ copy.noTimings }}
        </p>
        <table v-else>
          <tbody>
            <tr v-for="t in timings" :key="t.name">
              <th scope="row" class="dim">
                {{ t.name }}
              </th>
              <td>{{ t.ms }} ms</td>
            </tr>
          </tbody>
        </table>
      </LiaPanel>

      <LiaPanel aria-labelledby="diagnostics-stage-title">
        <h3 id="diagnostics-stage-title">
          {{ copy.bridge }}
        </h3>
        <p v-if="bridgeState === 'loading'" class="dim" role="status">
          {{ copy.loading }}
        </p>
        <div v-else-if="bridgeState === 'failed'">
          <p role="alert">
            {{ copy.bridgeFailed }}
          </p>
          <LiaButton type="button" @click="loadBridge">
            {{ copy.retry }}
          </LiaButton>
        </div>
        <p v-else-if="bridge == null" class="dim">
          {{ copy.noBridge }}
        </p>
        <details v-else>
          <summary>{{ copy.bridgeDetails }}</summary>
          <pre>{{ bridge }}</pre>
        </details>
      </LiaPanel>
    </div>

    <LiaPanel v-if="api?.hubCatalog" class="hub" aria-labelledby="diagnostics-hub-title">
      <h3 id="diagnostics-hub-title">{{ copy.hub }}</h3>
      <p v-show="hubState !== 'failed'" class="dim" role="status">
        {{ hubMessage }}
      </p>
      <p v-if="hubState === 'failed'" role="alert">
        {{ copy.hubFailed }}
      </p>
      <template v-if="hubState === 'ready' && hub?.capabilities?.length">
        <p class="dim">
          {{ hubTypes }}
        </p>
        <details>
          <summary>{{ copy.hubList }}</summary>
          <ul>
            <li v-for="(capability, index) in hub.capabilities" :key="index">
              {{ capability.name }} <span class="dim">· {{ copy.hubType[capability.type] }}</span>
            </li>
          </ul>
        </details>
      </template>
      <template v-if="hubState !== 'loading' && hub">
        <dl class="diag-facts">
          <div>
            <dt class="dim">{{ copy.hubCli }}</dt>
            <dd>{{ hub.cliConfigured ? copy.yes : copy.no }}</dd>
          </div>
        </dl>
        <p class="dim">
          {{ copy.hubNote }}
        </p>
      </template>
      <LiaButton v-if="hubState !== 'loading'" type="button" @click="loadHub">
        {{ copy.hubRefresh }}
      </LiaButton>
    </LiaPanel>

    <details v-if="status?.paths" class="diag-paths">
      <summary>{{ copy.paths }}</summary>
      <p class="dim">
        {{ copy.userData }}: <code>{{ status?.paths?.userDataDir }}</code> ({{ status?.paths?.source }})
      </p>
      <p class="dim">
        {{ copy.voiceLibrary }}: <code>{{ status?.paths?.voicesRoot }}</code>
      </p>
    </details>
  </section>
</template>

<style scoped>
.diag { container-type: inline-size; display: grid; gap: var(--lia-space-3); max-width: 960px; }
.diag-facts { display: grid; gap: var(--lia-space-2); margin: 0; }
.diag-facts > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--lia-space-1) var(--lia-space-3); border-top: 1px solid var(--lia-border-subtle); padding-top: var(--lia-space-2); }
.diag-facts dd { margin: 0; font-weight: var(--lia-font-medium); overflow-wrap: anywhere; }
.diag-summary, .diag-readings {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17.5rem), 1fr));
  gap: var(--lia-space-4);
}
.diag-summary > *, .diag-readings > * { min-width: 0; }
@container (580px <= width < 875px) {
  .diag-summary > :last-child { grid-column: 1 / -1; }
}
h3 { margin: 0 0 var(--lia-space-3); font-size: var(--lia-text-lg); }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid var(--lia-border-subtle); font-size: var(--lia-text-sm); padding: var(--lia-space-2) var(--lia-space-1); text-align: start; }
th { font-weight: normal; }
.dim { color: var(--lia-text-secondary); }
code { color: var(--lia-accent-soft); overflow-wrap: anywhere; }
pre { background: var(--lia-bg-surface-raised); border-radius: var(--lia-radius-md); font-size: var(--lia-text-sm); overflow: auto; padding: var(--lia-space-3); }
.diag-paths { border-top: 1px solid var(--lia-border-subtle); padding-block: var(--lia-space-3); }
summary { cursor: pointer; width: fit-content; }
.hub { min-width: 0; overflow-wrap: anywhere; }
.hub details { margin-block-end: var(--lia-space-3); }
.hub ul { margin: var(--lia-space-2) 0 0; max-block-size: 13.75rem; overflow: auto; padding-inline-start: var(--lia-space-4); }
.hub li { font-size: var(--lia-text-sm); padding-block: var(--lia-space-1); }
</style>
