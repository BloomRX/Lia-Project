import { LIA_MEMORY_LIMITS } from '../../../core/src/memory/contracts.ts'

// Quando o armazenamento recusa por limite (100 notas ou o tamanho do arquivo), a causa é outra que "não foi possível acessar".
// Dizer a causa deixa a pessoa agir: remover uma nota, ou exportar e apagar.
export function memoryFailureText(code: unknown, fallback: string, t: (text: string) => string): string {
  return code === 'limit'
    ? t('O limite de notas deste perfil foi atingido. Remova uma nota, ou exporte e apague as notas, para guardar outra.')
    : t(fallback)
}

// Contagem mostrada ao lado do campo de nota; o limite vem do mesmo contrato que o Main aplica.
export function memoryNoteCounter(length: number, t: (text: string) => string): string {
  return `${t('Caracteres')}: ${length}/${LIA_MEMORY_LIMITS.text}`
}
