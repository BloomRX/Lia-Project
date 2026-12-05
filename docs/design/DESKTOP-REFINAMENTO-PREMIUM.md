# Lia Desktop · revisão visual do Launcher

**Candidata `bf73ef7788286d3b401ef705398783cfbf8a68bb` · aceite visual pendente.** A branch `codex/desktop-preview-integrada` integra as correções funcionais publicadas na `main` até `58a34642`. O incremento visual atua no Launcher e no roteiro de validação. [Comparativos WIDE e COMPACT no Stitch Design Hub](https://github.com/BloomRX/Stitch-Design-Hub/blob/codex/evidencia-desktop-bf73ef77/docs/REVISAO-DESKTOP-BF73EF77.md)

## Referências e critérios

As cinco capturas da revisão do proprietário foram abertas e analisadas individualmente. Os originais foram preservados localmente. A comparação reproduzível usa a base `232271df` aberta no Electron com dados de teste. As referências R12 são renderizações dos quatro HTMLs seletivos recuperados do Stitch. Para Configuração, foi aberta a aba Configurações do mesmo HTML de D09. A consulta do Stitch entregou os HTMLs dessas superfícies sem PNG de origem. [Referências exatas e concepts originais](DESKTOP-FIDELIDADE-VISUAL.md#referências-consultadas)

| Superfície | Achado na captura do proprietário | Refinamento verificado em WIDE e COMPACT | Divergências da referência |
| --- | --- | --- | --- |
| Home · D01 | Aviso âmbar inicia sobre o cabelo. A ação disputa a hierarquia com os indicadores. | Presença dominante da Lia, área de leitura com contraste localizado, assinatura e CTA juntos. Um indicador de voz, com escolhas do primeiro uso alinhadas e nomeadas em pt-BR e en-US. A revisão confirmou a legibilidade com IA configurada e sem configuração, além do primeiro uso. | O aviso muda conforme prontidão. Nas capturas de QA após o primeiro uso, a voz foi desativada pela escolha explícita **Somente texto**. |
| IA & Recursos · D02 | A lista empurra a configuração para baixo. Groq aparece como conexão atual mesmo sem uma conexão salva. | Modelo salvo e prontidão no primeiro plano. O serviço em edição tem identificação distinta. A grade reduz o percurso até o formulário. O endereço editado invalida a confirmação anterior e a busca de modelos usa somente a conexão salva. A revisão confirmou que o título e o subtítulo cabem no COMPACT. | O catálogo real define disponibilidade. A conexão local pode conversar em texto. As opções avançadas ficam na configuração do serviço. |
| Voz · D03 | Prontidão repetida, com Kokoro escolhido e Dora no seletor sem distinção clara entre motor e voz ativa. | Resumo da voz aplicada, motor preferido separado, rotas de Fala e Escuta, seleção e aplicação explícitas. A revisão confirmou o botão local inteiro no WIDE, ao lado do seletor. O texto do selo **Desativada** chegou a cerca de 9,4:1 na amostra de pixels da revisão independente da iteração 2. | A prévia existe para a voz importada quando o serviço oferece a operação. A captura do proprietário mostra Kokoro pronto. O perfil visual usa a opção de texto e registra a instalação em momentos distintos. |
| Diagnósticos · D09 | **Pronto** na barra e **parado** no resumo induzem a comparar prontidão com atividade. Há espaço ocioso no quadro. | Grupos de voz local, janela de conversa, configuração e biblioteca. Instalação, prontidão e atividade aparecem com rótulos distintos. O último grupo ocupa a linha no COMPACT. Os tempos e o contrato vêm das leituras existentes, com retentativas independentes. | As leituras operacionais refletem o ambiente. Exemplos de métricas do Stitch foram omitidos. O rodapé de logs é ocultado somente nas capturas automatizadas. |
| Configuração · D09 | Controles técnicos de IA e voz ocupam o espaço de preferências e repetem as páginas especializadas. | Idioma da interface e persona em duas colunas, atalhos para IA e Voz e controles compatíveis sob divulgação progressiva. O salvamento aplica apenas preferências editadas e preserva seleções e modelos dos demais campos. A interface diferencia falha de escrita e falha de releitura. | Desbloqueios e configuração de provedores permanecem nos fluxos existentes. A interface mostra apenas capacidades disponíveis. |

A direção visual segue a Lia Design Foundation V1.2.0-FROZEN. Estilos editoriais locais combinam os papéis e componentes existentes. Retrato, ícone e fonte licenciada foram reaproveitados. A navegação manteve os destinos do Launcher e ganhou link de salto e foco controlado. A arquitetura e as rotas do Stage vieram da base funcional integrada.

## Revisão independente

1. A revisão de produto e arte examinou a base, as capturas do proprietário e a primeira execução real. A candidata passou a distinguir motor preferido, voz aplicada, prontidão e processo. Configuração ganhou duas colunas ocupadas. O último grupo de Diagnósticos passou a ocupar a linha no COMPACT.
2. A revisão funcional encontrou risco de gravar dados antigos ao alterar outra preferência e de reaproveitar confirmação após editar um endereço. Foram corrigidos o envio seletivo das preferências, a preservação do modelo, o foco após salvar, a validade da aprovação de endereço e a atualização do estado após salvar ou remover conexão.
3. Na segunda iteração, a revisão das 14 capturas encontrou o botão de voz local parcialmente abaixo da dobra no WIDE, quebra curta no subtítulo de IA e inconsistência sobre o idioma em Configuração. Na fonte `bf73ef77`, a nova revisão confirmou as três correções. O gate também verifica que o botão cabe no WIDE.

O cartão de Voz mostrava **Instalando…** em uma captura, enquanto Diagnósticos registrava **não instalado** em outro momento. Os PNGs não demonstram uma leitura simultânea. As legendas de instalação e prontidão seguem os dados do processo Main.

## Validações

Windows 11, build 26200, Node 24.22.2, pnpm 11.24.0 e Electron 43.4.1. Nos comandos com `<saída>`, use um diretório novo para cada gate. A coluna de evidência distingue o ambiente do teste.

| Roteiro | Resultado | Evidência |
| --- | --- | --- |
| `corepack pnpm@11.24.0 --dir lia/runtime run build` e `corepack pnpm@11.24.0 --dir lia/{stage,desktop} exec electron-vite build`, cada app separadamente | PASS | Builds locais no Windows |
| `corepack pnpm@11.24.0 --dir lia/desktop exec vitest run --reporter=dot` | PASS, 360 testes e 2 skips | Launcher, 36 arquivos |
| `corepack pnpm@11.24.0 --dir lia/desktop exec vitest run --config vitest.home.browser.config.ts --reporter=dot` | PASS, 55 testes | Chromium com contratos de teste |
| `corepack pnpm@11.24.0 --dir lia/stage test` e `corepack pnpm@11.24.0 --dir lia/stage run typecheck` | PASS, 140 testes | Stage na base integrada |
| `corepack pnpm@11.24.0 --dir lia/desktop run typecheck`, `oxlint --deny-warnings src/renderer/src scripts/check-native-launcher-fidelity.mjs` no Launcher, `git diff --check` | PASS | Tipos, lint da área alterada e diff |
| `node lia/desktop/scripts/check-native-launcher-fidelity.mjs <saída>` | PASS, 16 capturas | Electron real, WIDE 1320×860, COMPACT 880×660, opções de primeiro uso e erro HTTP 503 recuperado por nova tentativa |
| Mesmo gate com os argumentos `1.25` e `1.5` após a saída | PASS, 10 capturas por escala | Electron real com escala forçada, verificando o `devicePixelRatio` da página |
| `node lia/desktop/scripts/check-native-integrated-preview.mjs` | PASS | Electron real com servidor sintético no loopback. Primeiro uso, seleção de modelo, conversa no Stage, histórico na interface e no pedido retomado, encerramento das duas instâncias de Stage e Launcher |
| `powershell.exe -NoProfile -NonInteractive -File .\lia\Start-LiaIntegratedPreview.ps1 -CheckOnly` | PASS | Build presente e perfil dedicado identificado |

O gate visual também verificou tecla de salto para conteúdo, foco da navegação, abertura e cancelamento de seletor por teclado, expansão de **Opções avançadas de compatibilidade**, rolagem pelo mouse, destino **Escuta**, movimento reduzido e oito larguras de janela entre 660 e 1320 px. Conferiu a área dos controles da janela e minimizou, maximizou e restaurou a janela pela API nativa. As capturas mostram a área de conteúdo. A operação física dos botões do sistema, um leitor de tela, a transição entre monitores com escalas diferentes, o microfone físico, a saída audível e o aceite visual continuam **NÃO EXECUTADOS** nesta validação. Os dois monitores medidos estavam em 100%.

## Desempenho observado

Cada número resume dez amostras no processo de capturar as cinco telas nos dois tamanhos. O tempo mede a navegação até as condições do roteiro, incluindo imagens e leitura de Diagnósticos quando aplicável. A memória é a soma do working set dos processos do Electron naquele momento.

| Fonte | Tempo mediano, faixa | Memória mediana, faixa |
| --- | --- | --- |
| `232271df` | 233 ms, 128–624 ms | 462,2 MiB, 441,9–480,5 MiB |
| `bf73ef77` | 175 ms, 127–232 ms | 494,5 MiB, 477,2–511,9 MiB |

A execução candidata registrou cerca de 32 MiB a mais de memória mediana. Houve capturas adicionais e uma tentativa recuperada antes da série candidata. A amostragem não determina a causa da diferença, nem caracteriza CPU, GPU ou memória em repouso.

## Ferramentas de revisão e reprodução

- **lia-agent-orchestration** e **Alethe doctor** delimitaram a propriedade das superfícies, a verificação de disponibilidade e as revisões independentes.
- **lia-ui-quality-review** e **lia-visual-evidence** orientaram a matriz, a comparação na mesma dimensão e o registro do SHA exato. Lia Research LR-UI-003 serviu de referência para a disciplina de revisão e hierarquia.
- **lia-windows-electron-validation**, **lia-browser-automation** e **lia-electron-cdp-debugging** guiaram os gates do Launcher e da prévia integrada. **stage-runtime-debugging** e **lia-test-discipline** delimitaram a regressão ao percurso afetado.

Abra `lia/Start-LiaIntegratedPreview.bat` na branch candidata. O perfil dedicado permite voltar a experimentar a prévia sem substituir a instalação de uso diário. O comparativo HTML com os PNGs integrais fica na pasta local de evidências. No Design Hub privado estão as cinco pranchas reduzidas e os manifestos dos dois gates Electron.
