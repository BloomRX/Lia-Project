# Telas a partir dos concepts originais

**Estado: CANDIDATAS, sem aceite.** A direção artística da D02 foi aprovada como base; o aceite visual definitivo da implementação é do proprietário. Branch `claude/d02-concept-direto`. Não integrar à `main` automaticamente. Nada no Stitch foi alterado.

## Sistema reutilizável

| Peça | Onde |
| --- | --- |
| Papéis de cor, material, tipografia, retrato e frases (`--lc-*`, derivados de `--lia-foundation-*`; fonte Plus Jakarta Sans) | `styles/lia-concept.css` |
| Primitivas `lc-card`, `lc-panel`, `lc-heading`, `lc-head`, `lc-button`, `lc-pill`, `lc-orb`, `lc-quote` | `styles/lia-concept.css` |
| Iconografia própria | `components/concept/ConceptIcon.vue` (usada também por `LiaGlyph`) |
| Coluna lateral e destaques do Início | `components/concept/HomeAside.vue`, `HomeHighlights.vue` |

## Telas

| Tela | Referência | Composição |
| --- | --- | --- |
| IA & Recursos | `concepts/02-ai-resources.png` | Cérebro, Percepção, Voz, Ferramentas e retrato (ver [D02](D02-PILOTO.md)) |
| Início | `concepts/01-Home.png` | Herói, coluna de estado e atalhos, faixa de destaques |
| Voz | `concepts/03-voice.png` | Coluna de blocos com o retrato à direita |
| Diagnósticos | sem concept | Leituras em cartões, sem retrato |
| Configuração | sem concept | Preferências em duas colunas e atalhos |

![Início](concept-telas/inicio-concept-e-implementacao.jpg)

![Voz](concept-telas/voz-concept-e-implementacao.jpg)

| Tela | WIDE 1320×860 | COMPACT 880×660 |
| --- | --- | --- |
| Início | acima | ![](concept-telas/inicio-compact.jpg) |
| Voz | acima | ![](concept-telas/voz-compact.jpg) |
| Diagnósticos | ![](concept-telas/diagnosticos-wide.jpg) | ![](concept-telas/diagnosticos-compact.jpg) |
| Configuração | ![](concept-telas/configuracao-wide.jpg) | ![](concept-telas/configuracao-compact.jpg) |

## Evidência

- Vitest: 360 passaram, 2 ignorados. Navegador: 55 passaram. `tsc` sem erro.
- `scripts/check-native-concept-screens.mjs` (Electron Windows real, perfil novo) em 100%, 125% e 150%: PASS, sem rolagem horizontal nem botão sem nome.
- `check-native-d02-concept.mjs` e `check-native-launcher-fidelity.mjs`: saída 0.
- Capturas locais em `J:/Lia/_evidence/concept-telas-5*`.
- Não executado: leitor de tela, medição instrumentada de contraste, `forced-colors` e movimento reduzido no Windows, monitor físico com escala, instalador.

## Revisão visual independente

Subagente só de leitura, sobre a rodada anterior aos últimos ajustes: Início 8; primeiro uso 7; IA & Recursos 8; **Voz 6,5 (não aceitável)**; Diagnósticos 7,5; Configuração 7,5.

Correções seguintes e nova avaliação da Voz pelo mesmo revisor: **7,8, aceitável como candidata**; os dois bloqueios (frase sobre os controles e retrato cortado na rolagem) sumiram. Entraram ícones no motor e nas escolhas, selo grande do motor e os três blocos avançados agrupados. Depois dessa nota, só maiúscula num subtítulo e textos auxiliares em 13 px. Também sem nova nota: destaques do Início em 2×2 e descrições mantidas no COMPACT; cartões da Configuração com a mesma altura.

Depois disso, sem nova nota: **Fala** e **Escuta** viraram atalhos com seta; o cartão do motor ficou mais baixo no COMPACT (rolagem da Voz de 423 para 370 px); no primeiro uso, **Configurar IA** fica secundário enquanto a escolha inicial está pendente. Roteiro das telas em 100%: PASS.

## Divergências e pendências

- Voz: a página rola em WIDE e COMPACT. O concept tem prévia de voz em destaque, ainda não composta assim. Controles que não existem (RVC, tom, estabilidade) não foram simulados.
- Os títulos de síntese e reconhecimento da Voz deixaram de citar fornecedor (`AGENTS.md` §17); os quatro roteiros nativos que os clicam (`check-native-speech*`, `-stt-consent`, `-whisper-cpu`) foram atualizados no texto, mas **não executados** (exigem certificado TLS sintético). Ainda citam fornecedor: o cartão "OpenAI-compatible" e os nomes do catálogo de provedores em IA & Recursos, e o texto de preparação do servidor local. Mudar o catálogo é decisão de produto.
- Início: no COMPACT há rolagem.
- Diagnósticos e Configuração: sobra à direita em WIDE; rolagem curta no COMPACT; barra LOG destoa do tema.
- Menu sem destinos que não existem (Conversar, Aparência, Extensões). Personalidade, Aparência, Presença e Ferramentas (concepts 04 a 07) esperam as funcionalidades.
- Observação de comportamento anterior a esta rodada: em perfil novo, a instalação da voz local começa antes da escolha e a tela mostra **Instalando…** mesmo depois de escolher somente texto.

## Skills

Aplicadas: `lia-ui-quality-review`, `lia-visual-evidence`, `lia-agent-orchestration` (um escritor, revisor só de leitura). As skills de design catalogadas no Agent Hub são voltadas ao Stitch e não estão instaladas aqui; não foram executadas. Nenhuma dependência, fonte ou asset de terceiros foi adicionado.
