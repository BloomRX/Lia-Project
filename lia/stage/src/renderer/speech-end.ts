// Diz se a pessoa já falou e quando parou, a partir do volume (RMS, de 0 a 1) de trechos curtos do microfone.
// Sem fala percebida, nunca encerra: aí continuam valendo o botão e o limite de 60 segundos.
export const SPEECH_END = {
  silenceMs: 1_800,
  speechMs: 150,
  minLevel: 0.012,
  maxFloor: 0.02,
  ratio: 3,
  floorReadings: 30,
  maxStepMs: 200,
} as const

export function createSpeechEnd() {
  const recent: number[] = []
  let loud = 0
  let quiet = 0
  let heard = false
  return (level: number, elapsedMs: number): 'silent' | 'heard' | 'ended' => {
    // Uma janela escondida atrasa as leituras; o atraso não conta como silêncio longo.
    const step = Math.min(elapsedMs, SPEECH_END.maxStepMs)
    // Zero exato é microfone ainda sem dados, não o ruído do ambiente.
    if (level > 0)
      recent.push(level)
    if (recent.length > SPEECH_END.floorReadings)
      recent.shift()
    const floor = Math.min(SPEECH_END.maxFloor, ...recent)
    if (level >= Math.max(SPEECH_END.minLevel, floor * SPEECH_END.ratio)) {
      loud += step
      quiet = 0
      heard ||= loud >= SPEECH_END.speechMs
    }
    else {
      loud = 0
      quiet += step
    }
    if (!heard)
      return 'silent'
    return quiet >= SPEECH_END.silenceMs ? 'ended' : 'heard'
  }
}
