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
      voiceInstalled: 'Voice system installed', voiceState: 'Voice system state', stageAvailable: 'Stage (companion) available',
      stageState: 'Stage state', voices: 'Imported voices', config: 'Configuration document',
      timings: 'Startup evidence', noTimings: 'no marks recorded yet', bridge: 'Stage contract (read only)',
      paths: 'Canonical paths', userData: 'User data', voiceLibrary: 'Voice library',
    }
  : {
      title: 'Diagnósticos', summary: 'Resumo', unknown: 'desconhecido', yes: 'sim', no: 'não',
      voiceInstalled: 'Sistema de voz instalado', voiceState: 'Estado do sistema de voz', stageAvailable: 'Stage (companhia) disponível',
      stageState: 'Estado do stage', voices: 'Vozes importadas', config: 'Documento de configuração',
      timings: 'Evidência de inicialização', noTimings: 'nenhuma marca registrada ainda', bridge: 'Contrato com o stage (somente leitura)',
      paths: 'Caminhos canônicos', userData: 'Dados do usuário', voiceLibrary: 'Biblioteca de vozes',
    })

const timings = ref<{ ms: number, name: string }[]>([])
const bridge = ref<any>(undefined)
const runtime = ref<any>(undefined)

onMounted(async () => {
  timings.value = await props.api?.timings?.() ?? []
  bridge.value = await props.api?.bridge?.()
  runtime.value = await props.api?.runtimeState?.()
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
      <p v-if="!timings.length" class="dim">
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
      <pre>{{ bridge }}</pre>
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
pre { background: var(--lia-panel-2); border-radius: 10px; font-size: 11px; overflow: auto; padding: 12px; }
</style>
