// A conversa mostra a resposta como o modelo a escreveu. A síntese não deve receber
// a marcação nem os emojis: as palavras e o código continuam sendo lidos.
const code = /^[ \t]*```[^\n]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|(?![\s\S]))|`([^`\n]+)`/gm
// O motor local lê o nome do emoji ("rosto sorridente..."). Símbolos como © e → ficam.
const emoji = /[ \t]*(?:(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|(?=\p{Extended_Pictographic})[\u2600-\u27BF]|[\u{1F1E6}-\u{1F1FF}])(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic})*)+/gu
const link = /!?\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"\n]*")?\)/g
const rule = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm
const tableRule = /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+(?:[ \t]*:?-{3,}:?)?[ \t]*(?:\n|(?![\s\S]))/gm
const tableRow = /^[ \t]*\|(.+)\|[ \t]*$/gm
const linePrefix = /^[ \t]*(?:(?:#{1,6}[ \t]+)|(?:>[ \t]?)+|(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?))/gm
// Ênfase só quando os marcadores abraçam texto: `2 * 3`, `2*3*4` e `nome_de_arquivo` ficam.
const emphasis = [
  /\*\*(?=\S)([^\n]*?\S)\*\*/g,
  /(?<![\p{L}\p{N}_])__(?=\S)([^\n]*?\S)__(?![\p{L}\p{N}_])/gu,
  /~~(?=\S)([^\n]*?\S)~~/g,
  /(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\p{L}\p{N}*])/gu,
  /(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/gu,
]

export function speakableText(text: string): string {
  const kept: string[] = []
  let spoken = text.replaceAll('\r\n', '\n').replaceAll('\u0000', '')
    .replace(code, (_match, block?: string, inline?: string) => `\u0000${kept.push(block ?? inline ?? '') - 1}\u0000`)
    .replace(link, '$1')
    .replace(tableRule, '')
    .replace(rule, '')
    .replace(tableRow, (_match, row: string) => row.split('|').map(cell => cell.trim()).filter(Boolean).join(', '))
    .replace(linePrefix, '')
    .replace(emoji, '')
    // Tecla com número (1️⃣): fica o número.
    .replace(/\uFE0F?\u20E3/g, '')
  for (const pattern of emphasis)
    spoken = spoken.replace(pattern, '$1')
  spoken = spoken
    // eslint-disable-next-line no-control-regex
    .replace(/\u0000(\d+)\u0000/g, (_match, index: string) => kept[Number(index)] ?? '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  // Uma resposta feita só de marcação ou emoji continua como veio, para o botão não deixar de funcionar.
  return spoken || text
}
