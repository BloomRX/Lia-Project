import { languageNotice, stageLocale, stageText } from '../shared/locale.ts'

const locale = stageLocale(await window.liaStageLanguage.get().catch(() => undefined))
document.documentElement.lang = locale

export function t(text) {
  return stageText(locale, text)
}

const translatable = [...document.querySelectorAll('[data-translate]')].map(element => [element, element.textContent])
for (const [element, source] of translatable)
  element.textContent = t(source)
for (const element of document.querySelectorAll('[aria-label]'))
  element.setAttribute('aria-label', t(element.getAttribute('aria-label')))

// A janela de ações da Presença não recebe foco nem guarda estado: troca os próprios textos quando o ponteiro chega ou ela reaparece.
if (document.body.hasAttribute('data-follow-language')) {
  const follow = async () => {
    const preference = await window.liaStageLanguage.get().catch(() => undefined)
    if (preference === undefined)
      return
    const lang = stageLocale(preference)
    document.documentElement.lang = lang
    for (const [element, source] of translatable)
      element.textContent = stageText(lang, source)
  }
  document.documentElement.addEventListener('pointerenter', follow)
  document.addEventListener('visibilitychange', follow)
}

const notice = document.querySelector('#language-notice')
if (notice) {
  window.addEventListener('focus', async () => {
    const preference = await window.liaStageLanguage.get().catch(() => undefined)
    if (preference === undefined)
      return
    const change = languageNotice(locale, preference)
    notice.hidden = !change
    notice.lang = change?.lang ?? locale
    notice.textContent = change?.text ?? ''
  })
}
