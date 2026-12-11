<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { pickVoiceEngineLocale } from '../voice-engine-strings'

/**
 * Diagnostics / Advanced (Phase 7, architecture item 8): runtime health,
 * install state, stage availability, boot timings (the measured evidence
 * of item 15) and the stage log tail. Non-technical phrasing on the
 * surface; paths and logs one click deeper.
 */
const props = defineProps<{ api: any, status: any, language?: string }>()
const copy = computed(() => pickVoiceEngineLocale(props.language) === 'en-US'
  ? {
      title: 'Diagnostics', summary: 'Summary', unknown: 'unknown', yes: 'yes', no: 'no',
      voiceInstalled: 'Voice system installed', voiceMissing: 'Missing for the local voice', voiceState: 'Voice system state', stageAvailable: 'Stage (companion) available',
      stageState: 'Stage state', voices: 'Imported voices', config: 'Configuration document',
      timings: 'Startup evidence', noTimings: 'no marks recorded yet', bridge: 'Stage contract (read only)',
      paths: 'Canonical paths', userData: 'User data', voiceLibrary: 'Voice library',
      loading: 'Loading…', retry: 'Try again',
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
    }
  : {
      title: 'Diagnósticos', summary: 'Resumo', unknown: 'desconhecido', yes: 'sim', no: 'não',
      voiceInstalled: 'Sistema de voz instalado', voiceMissing: 'Falta para a voz local', voiceState: 'Estado do sistema de voz', stageAvailable: 'Stage (companhia) disponível',
      stageState: 'Estado do stage', voices: 'Vozes importadas', config: 'Documento de configuração',
      timings: 'Evidência de inicialização', noTimings: 'nenhuma marca registrada ainda', bridge: 'Contrato com o stage (somente leitura)',
      paths: 'Caminhos canônicos', userData: 'Dados do usuário', voiceLibrary: 'Biblioteca de vozes',
      loading: 'Carregando…', retry: 'Tentar de novo',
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
    })

type LoadState = 'failed' | 'loading' | 'ready'
const voiceMissing = ref<string>()
const timings = ref<{ ms: number, name: string }[]>([])
const timingsState = ref<LoadState>('loading')
const bridge = ref<any>(undefined)
const bridgeState = ref<LoadState>('loading')
type HubCapabilityType = keyof typeof copy.value.hubType
interface HubCatalog { status: 'missing' | 'ready' | 'unavailable', capabilities?: { name: string, type: HubCapabilityType }[], cliConfigured: boolean }
const hub = ref<HubCatalog>()
const hubState = ref<LoadState>('loading')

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
async function loadVoiceMissing(): Promise<void> {
  try {
    voiceMissing.value = (await props.api?.voiceEngineState?.())?.missingRequirement
  }
  catch {
    voiceMissing.value = copy.value.unknown
  }
}

onMounted(() => {
  void loadVoiceMissing()
  void loadTimings()
  void loadBridge()
  if (props.api?.hubCatalog)
    void loadHub()
})

function row(label: string, value: unknown): { label: string, value: string } {
  return { label, value: String(value ?? '—') }
}
</script>

<template>
  <section class="diag">
    <h2>{{ copy.title }}</h2>

    <div class="card">
      <h3>{{ copy.summary }}</h3>
      <table>
        <tbody>
          <tr
            v-for="r in [
              row(copy.voiceInstalled, status?.voice?.installed === undefined ? copy.unknown : (status.voice.installed ? copy.yes : copy.no)),
              row(copy.voiceState, status?.voice?.phase),
              ...(voiceMissing ? [row(copy.voiceMissing, voiceMissing)] : []),
              row(copy.stageAvailable, status?.stage?.available ? copy.yes : copy.no),
              row(copy.stageState, status?.stage?.state?.phase),
              row(copy.voices, status?.voices?.count),
              row(copy.config, status?.config?.status),
            ]" :key="r.label"
          >
            <td class="dim">
              {{ r.label }}
            </td>
            <td>{{ r.value }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="card">
      <h3>{{ copy.timings }}</h3>
      <p v-if="timingsState === 'loading'" class="dim" role="status">
        {{ copy.loading }}
      </p>
      <div v-else-if="timingsState === 'failed'">
        <p role="alert">
          {{ copy.timingsFailed }}
        </p>
        <button type="button" @click="loadTimings">
          {{ copy.retry }}
        </button>
      </div>
      <p v-else-if="!timings.length" class="dim">
        {{ copy.noTimings }}
      </p>
      <table v-else>
        <tbody>
          <tr v-for="t in timings" :key="t.name">
            <td class="dim">
              {{ t.name }}
            </td>
            <td>{{ t.ms }} ms</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="card">
      <h3>{{ copy.bridge }}</h3>
      <p v-if="bridgeState === 'loading'" class="dim" role="status">
        {{ copy.loading }}
      </p>
      <div v-else-if="bridgeState === 'failed'">
        <p role="alert">
          {{ copy.bridgeFailed }}
        </p>
        <button type="button" @click="loadBridge">
          {{ copy.retry }}
        </button>
      </div>
      <pre v-else>{{ bridge }}</pre>
    </div>

    <div v-if="api?.hubCatalog" class="card hub">
      <h3>{{ copy.hub }}</h3>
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
        <table>
          <tbody>
            <tr>
              <td class="dim">
                {{ copy.hubCli }}
              </td>
              <td>{{ hub.cliConfigured ? copy.yes : copy.no }}</td>
            </tr>
          </tbody>
        </table>
        <p class="dim">
          {{ copy.hubNote }}
        </p>
      </template>
      <button v-if="hubState !== 'loading'" type="button" @click="loadHub">
        {{ copy.hubRefresh }}
      </button>
    </div>

    <div class="card">
      <h3>{{ copy.paths }}</h3>
      <p class="dim">
        {{ copy.userData }}: <code>{{ status?.paths?.userDataDir }}</code> ({{ status?.paths?.source }})
      </p>
      <p class="dim">
        {{ copy.voiceLibrary }}: <code>{{ status?.paths?.voicesRoot }}</code>
      </p>
    </div>
  </section>
</template>

<style scoped>
.diag { display: flex; flex-direction: column; gap: 14px; }
h2 { margin: 0 0 6px; }
h3 { margin: 0 0 10px; }
table { border-collapse: collapse; width: 100%; }
td { border-bottom: 1px solid var(--lia-border); font-size: 13px; padding: 6px 4px; }
.dim { color: var(--lia-text-dim); }
code { color: var(--lia-magenta); font-size: 12px; word-break: break-all; }
.hub ul { margin: 8px 0 0; max-height: 220px; overflow: auto; padding-left: 18px; }
.hub li { font-size: 13px; padding: 2px 0; }
pre { background: var(--lia-panel-2); border-radius: 10px; font-size: 11px; overflow: auto; padding: 12px; }
</style>
