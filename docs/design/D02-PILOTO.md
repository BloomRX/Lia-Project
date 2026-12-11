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

- Menu sem **Conversar**, **Aparência** e **Extensões**; rodapé é **Configuração**, não "Projeto AIRI".
- Ícone canônico do app no lugar do "L" rosa; ícone genérico no modelo; recorte da arte um pouco diferente.
- Ferramentas sem interruptores; sem afirmar Visão, Áudio ou Vídeo do modelo.
- Segoe UI em vez da fonte do concept; cores `--d02-*` locais, fora da Foundation V1.2.0-FROZEN.
- Sobra espaço no cartão de Voz e nos cartões de Ferramentas em WIDE.
- A lista do Cérebro mistura capacidade e estado da conexão.
- Citações manuscritas ocultas no COMPACT; descrições das ferramentas também.
- O shell da D02 é diferente do das outras telas.
- A tela de configuração (primeiro uso) quase não foi redesenhada. Ela já exibia nomes de fornecedor, endereço pré-preenchido e uma frase técnica sobre o Stage, em tensão com o `AGENTS.md` §17. Mudar isso é decisão de produto e não foi feito aqui.
