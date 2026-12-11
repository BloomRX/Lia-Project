# D02 — piloto a partir do concept original

**Estado: CANDIDATA, sem aceite.** O aceite visual é do proprietário. Branch `claude/d02-concept-direto`, partindo de `bf73ef77`. Não integrar à `main` automaticamente.

Referência principal: [`02-ai-resources.png`](concepts/02-ai-resources.png). Não foram usadas as composições recentes do Stitch como referência artística; nada no Stitch foi alterado.

![Concept e implementação](d02-piloto/concept-e-implementacao.jpg)

![Candidata anterior e nova](d02-piloto/candidata-anterior-e-nova.jpg)

| WIDE 1320×860 | COMPACT 880×660 |
| --- | --- |
| ![wide](d02-piloto/wide.jpg) | ![compact](d02-piloto/compact.jpg) |

## O que mudou

- `views/ai/AiOverview.vue`: Cérebro, Percepção, Voz e Ferramentas com controles reais.
- `components/d02/D02Icon.vue`: ícones SVG próprios. `styles/lia-d02.css`: shell e material da D02, só nesta tela.
- Com um modelo salvo, a configuração passa a abrir pelo botão **Configurar** (antes o formulário ficava abaixo do cartão). Sem modelo, abre direto. Três testes de navegador ganharam esse passo, sem perder verificações.

## Evidência (local, `J:/Lia/_evidence/`)

- `d02-concept-final4`, `-125` e `-150`: configurar e testar com serviço local sintético, teclado com anel de foco, atalho de voz, persistência; sem rolagem nem corte na visão geral, em WIDE e COMPACT; nenhum botão sem nome; 4 processos, cerca de 470–490 MiB.
- `d02-fidelidade-3`: roteiro antigo do Launcher, saída 0.
- Vitest: 360 passaram, 2 ignorados. Navegador (`vitest.home.browser.config.ts`): 55 passaram. `tsc` sem erro.
- Electron 43.4.1 emprestado, só para leitura, de outra worktree. As capturas não mostram os controles nativos da janela.
- Não executado: leitor de tela, medição instrumentada de contraste, `forced-colors` e movimento reduzido no Windows, monitor físico com escala, instalador, comparação de consumo com a candidata anterior.

Prévia: `J:/Lia/_evidence/d02-concept-previa/Abrir-Lia-D02.cmd` (perfil separado; depende do build desta worktree).

## Skills e capacidades

| Capacidade | Uso |
| --- | --- |
| `.agents/skills/lia-ui-quality-review` | Aplicada: estados, linguagem, teclado, foco, DPI. |
| `.agents/skills/lia-visual-evidence` | Aplicada com Playwright já instalado no projeto. Vishot não está disponível. |
| `.agents/skills/lia-agent-orchestration` | Aplicada em parte: um escritor, revisor só de leitura. |
| Alethe V19 (`.agents/skills/alethe`) | Não executada: orquestra CLIs externas, não usadas aqui. |
| Revisor independente (subagente, só leitura) | Direção de arte, UX e acessibilidade por imagem. |
| generate-design, taste-design, enhance-prompt, plugins de design | Não executadas nesta rodada. Estar no catálogo não as torna instaladas ou aprovadas. |

Nenhuma dependência, fonte ou asset de terceiros foi adicionado. A arte é a canônica (`LiaHeroImage.png`).

## Revisão independente

Primeira passada: 7/10 contra o concept (a anterior, cerca de 4). Tratados: texto de **Ver** colidindo com a ilustração; arte cortada no COMPACT; interruptores que sugeriam ferramentas inexistentes; foco não demonstrado; capitalização da pílula de voz; menu e textos pequenos; serviço indisponível apagado demais.

Segunda passada: **7,5/10**. Depois dela, ainda sem nova nota: títulos das ferramentas alinhados, borda tracejada trocada, texto dos selos em 12 px e retrato pequeno no cabeçalho do COMPACT.

## Divergências restantes

- O menu oferece **Início**, **IA & Recursos**, **Voz**, **Diagnósticos** e **Configuração**. As ferramentas futuras aparecem apenas como indisponíveis na visão geral.
- A prévia usa o ícone do aplicativo, um selo genérico para o modelo e um medalhão com recorte do retrato no COMPACT. As frases manuscritas e as descrições das ferramentas ficam ocultas nessa largura.
- As capturas anteriores ao M7-C3 mostram a lista de serviços e o formulário abertos no primeiro uso.

## Rodada 2

- Candidata na worktree `m7/d02-desktop`, a partir de `3b91727e`. A última linha da D02 passa a acompanhar a altura do conteúdo. Voz reúne selo, estado e ação, e as ferramentas têm respiro uniforme.
- As cinco telas compartilham cabeçalho, recuos e chips de IA, Voz e Stage. No COMPACT, D02 e Voz usam o mesmo medalhão de 68 px no cabeçalho.
- O Cérebro agrupa a conversa de texto como capacidade e apresenta os fatos da conexão do modelo selecionado em uma lista própria. O Launcher usa a escala da Foundation V1.2.0-FROZEN e o mint para prontidão.
- Aceite visual pendente. A conferência das capturas WIDE e COMPACT no Electron Windows, incluindo 125%, fica com o coordenador.

## Primeiro uso

O M7-C3 reúne Inteligência, Voz e Presença no Início. A rota local aparece primeiro quando o Launcher oferece essa opção. Em IA & Recursos, as três escolhas aparecem também quando não há modelo. A lista de serviços na internet e o endereço só aparecem após as escolhas correspondentes. A conexão é gravada ao selecionar **Salvar conexão**.

O perfil Chromium do Launcher guarda somente a etapa e, quando escolhidos, o tipo e o identificador do serviço. A configuração da voz, a conclusão e a seleção de IA usam os caminhos de gravação do produto. Presença oferece abrir a janela de conversa existente ou deixá-la para depois. Perfis que já concluíram a configuração continuam com o Início habitual.

Os roteiros registram `primeiro-uso-passo1|2|3-{wide,compact}.png`, `primeiro-uso-retomar-{wide,compact}.png`, `ia-sem-modelo-{wide,compact}.png` e o comparativo D02 com o nome anterior. A conferência nativa de teclado, retomada, enquadramento e 125% fica com o coordenador.
