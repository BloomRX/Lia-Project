// A conversa mostra a resposta como o modelo a escreveu. A síntese não deve receber
// a marcação nem os emojis: as palavras e o código continuam sendo lidos.
// Na dúvida entre marcação e conteúdo (potência, sinal, índice, nome com __), fica o texto.
const code = /^[ \t]*```[^\n]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|(?![\s\S]))|(?<!`)(`+)(?!`)([^\n]*?[^`\n])\2(?!`)/gm
// O motor local lê o nome do emoji ("rosto sorridente..."). Símbolos como ©, → e ♠ ficam.
const emoji = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️|❤|[\u{1F1E6}-\u{1F1FF}])(?:️|[\u{1F3FB}-\u{1F3FF}]|‍\p{Extended_Pictographic})*/gu
const link = /(?<![\p{L}\p{N}_\])])!?\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*(?: "[^"\n]*")?\)/gu
const rule = /^ ?([-*_])(?: ?\1){2,} ?$/gm
// Só é tabela quando há a linha de traços: `|x| + |y|` é conta.
const table = /^ ?\|.*\| ?\n ?\|(?: ?:?-+:? ?\|)+ ?(?:\n ?\|.*\| ?)*$/gm
// `- 5 graus` e `+ 3 pontos` são sinais, não itens de lista.
const linePrefix = /^ ?(?:#{1,6} |(?:> ?)+|(?:[-+] (?!\d)|\* )(?:\[[ x]\] )?)/gim
// Ênfase só quando os marcadores abraçam texto: `2 * 3`, `2**10` e `nome_de_arquivo` ficam.
const emphasis = [
  /(?<![\p{L}\p{N}*])\*\*(?=[^\s*])([^\n]*?[^\s*])\*\*(?![\p{L}\p{N}*])/gu,
  // Com sublinhado duplo, só um trecho com espaço: `__init__` e `__name__` são nomes.
  /(?<![\p{L}\p{N}_])__(?=[^\s_])((?:(?!__)[^\n])*?\s(?:(?!__)[^\n])*?(?<=\S))__(?![\p{L}\p{N}_])/gu,
  /~~(?=\S)([^\n]*?\S)~~/g,
  /(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\p{L}\p{N}*])/gu,
  /(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/gu,
]

function tableCells(block: string) {
  return block.split('\n')
    .filter((_line, index) => index !== 1)
    .map(line => line.split('|').map(cell => cell.trim()).filter(Boolean).join(', '))
    .join('\n')
}

export function speakableText(text: string): string {
  const kept: string[] = []
  let spoken = text.replaceAll('\r\n', '\n').replace(/[\u0000\u0001]/g, '') // eslint-disable-line no-control-regex
    .replace(code, (_match, block?: string, _ticks?: string, inline?: string) => `\u0000${kept.push(block ?? inline ?? '') - 1}\u0000`)
    // Fora do código o espaçamento não muda a fala, e sequências longas custariam caro abaixo.
    .replace(/[ \t]+/g, ' ')
    .replace(link, '$1')
    .replace(table, tableCells)
    .replace(rule, '')
    .replace(linePrefix, '')
    // Tecla com número (1️⃣): fica o número.
    .replace(/️?⃣/g, '')
    .replace(emoji, '\u0001')
    // O emoji some sem colar as palavras vizinhas nem deixar espaço antes da pontuação.
    .replace(/(?: ?\u0001)+(?= ?(?:[.,;:!?…)]|$))/gm, '') // eslint-disable-line no-control-regex
    .replace(/(?: ?\u0001)+ ?/g, ' ') // eslint-disable-line no-control-regex
  for (const pattern of emphasis)
    spoken = spoken.replace(pattern, '$1')
  spoken = spoken
    .replace(/\u0000(\d+)\u0000/g, (_match, index: string) => kept[Number(index)] ?? '') // eslint-disable-line no-control-regex
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  // Uma resposta feita só de marcação ou emoji continua como veio, para o botão não deixar de funcionar.
  return spoken || text
}
