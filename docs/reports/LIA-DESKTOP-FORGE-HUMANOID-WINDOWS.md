# Lia Desktop · animação humanoide do Forge no Windows

O Stage toca o primeiro clipe glTF embutido de duração positiva no VRM. Na base `bae77237`, o Robô Pêndulo abriu e animou a antena. Ao aplicar uma trilha no braço, `VRM.update()` copiava a pose normalizada por cima das rotações que o `AnimationMixer` já havia aplicado às juntas usadas pelo skinning. No Electron, o cosseno de `leftUpperArm` era `1` onde a trilha de −60° previa `0,5`.

O Stage impede essa cópia quando o clipe tem trilha de posição ou rotação em uma junta humanoide. O mixer aplica o primeiro quadro no carregamento. O avatar conserva a pose de repouso das juntas sem trilha e o ajuste de braços para avatares sem clipe. A atualização do VRM continua processando expressões e os demais componentes. Nas malhas com morphs animados também controlados pelo VRM, o Stage soma as duas contribuições durante o desenho e restaura o valor do clipe ao terminar o quadro. Isso preserva a piscada durante a reação ao chat e a fala, inclusive quando duas expressões usam o mesmo alvo.

## Como entregar um avatar pelo Forge

1. Exporte um VRM autocontido com extensão de avatar, texturas incorporadas e o clipe glTF no próprio arquivo. As trilhas de rotação e posição apontam para os nós do rig desse arquivo. Em um rig diferente é preciso reaplicar a animação antes da exportação.
2. No Forge, use **Modelo 3D portátil**, revise o conteúdo e escolha **Lia Desktop · avatar VRM**. Confira o SHA-256 do `.vrm` indicado por `files` no manifesto do pacote.
3. No Stage, abra **Avatar → Abrir avatar VRM** e importe o `.vrm` conferido. Use **Mostrar no desktop** para verificar a mesma animação na Presença. Se a janela já estiver aberta, importar outro VRM atualiza as duas superfícies. **Lembrar este avatar** guarda uma cópia no perfil local. O [exemplo original sob MIT](https://github.com/BloomRX/Lia-Forge/tree/5b460111fe3584ef0242f3e647ba5291234f72b6/examples/production) fornece o modelo e o manifesto.

A importação avulsa de VRMA, `motion.gltf` e pacotes Forge V1 exige outro fluxo. Retargeting entre rigs, seleção de clipe e compatibilidade com o avatar oficial ficam fora do ensaio. O gate usa o Robô Pêndulo MIT e cria a variante animada somente na pasta de evidências.

## Validação reproduzível

Na raiz da worktree, prepare a árvore com `Lia.bat -PrepareOnly` e rode `powershell.exe -NoProfile -File .\lia\Test-Lia.ps1`. Para executar o gate humanoide a partir da raiz, rode:

```powershell
corepack pnpm@11.24.0 --dir lia/stage run build
node lia/desktop/scripts/check-native-avatar-rig.mjs
```

O gate abre o Stage próprio em Electron 43.4.1 e Chromium 150.0.7871.224 no Windows 11 x64. Cria um perfil temporário vazio, entrega o arquivo ao campo de importação pelo Playwright e confirma a remoção pelo diálogo do Stage. O observador WebGL mede as matrizes enviadas para o skinning e os pesos enviados ao shader. O relatório JSON e as capturas PNG ficam em `RUNNER_TEMP`, ou na pasta temporária do Windows se a variável estiver ausente.

| Verificação | Evidência |
| --- | --- |
| Regressão antes da correção | Cosseno esquerdo esperado `0,5` e observado `1`. Com juntas corrigidas e antes da composição dos morphs, piscada esperada `0,35` e observada `0`. |
| Braços no preview e na presença | Braço esquerdo em −60°, direito alternando +30° e +60°. O gate mede as duas poses e compara cosseno e seno das matrizes. |
| Expressões simultâneas | Piscada de `0,35`, reação `happy` de `0,55` que também contribui para o alvo da piscada e boca `aa` de `0,18` durante fala. O WebGL recebeu 0,625 no alvo compartilhado durante a reação e voltou a 0,35 na fala e em repouso, sem acumulação entre quadros. |
| Ciclo de vida | Zero quadros novos durante a pausa em tela cheia e retomada ao sair. O perfil reabre o arquivo e preserva sua animação. Após remoção, o avatar permanece ausente ao reiniciar. Stage e presença encerram normalmente, sem exceções no renderer. |
| Regressões integradas | Launcher, presença, conversa, memória Markdown, STT e síntese em Electron Windows. A conversa usou HTTP sintético. Kokoro local reproduziu áudio silenciado, com cancelamento e leitura automática opt-in. A síntese HTTPS usou serviço local sintético, e o STT usou captação Chromium sintética. Hardware de áudio e serviços externos ficaram fora do ensaio. |

A execução local retornou código 0 no build do Stage e em todos os sete gates Electron. O script de suítes retornou código 0 com 163 testes Core, 430 do Runtime, 60 do Stage, 350 do Launcher com 2 skips e 5 do empacotador. Também passaram typecheck, lint e pré-requisitos do empacotamento privado. Este ensaio usou os artefatos de desenvolvimento. O [gate do Stage instalado](#gate-do-stage-instalado) foi executado separadamente.

A fixture em `lia/stage/test/fixtures/robo-pendulo.vrm` corresponde ao SHA-256 `3ba9d71609c70a28ee9e67727b23421f284ac0747cead73a85ea64e1e45eb0f7`. Sua [licença MIT](../../lia/stage/test/fixtures/robo-pendulo.LICENSE) acompanha o arquivo.

## Troca com a Presença aberta

Na base `cce10e41`, trocar o VRM mudava a Prévia e a Presença continuava exibindo o avatar anterior até ser aberta novamente. O Main agora encaminha cada troca validada para a janela que já existe e aguarda a confirmação dessa janela. A confirmação de carregamento vem depois da troca, inclusive quando a renderização está pausada. A janela mantém a posição e o estado de visibilidade. Se o renderer deixa de responder, o Main fecha a janela e libera os controles para uma nova abertura explícita.

O gate do Robô Pêndulo executa uma troca com a Presença visível e outra em tela cheia, com o desenho pausado. No Electron 43.4.1 no Windows, a janela reteve o mesmo identificador, o cosseno do braço esquerdo mudou entre `1` e `0,5` conforme o modelo e a piscada voltou após restaurar o clipe. Durante a ocultação, o contador de quadros ficou em `20` e aumentou ao retomar com o avatar trocado. Os três encerramentos registraram código 0 e o renderer ficou sem exceções.

O ensaio separado com `AvatarSample_A.vrm` e `AvatarSample_B.vrm` passou com arquivos locais e perfil isolado. A→B e B→A renderizaram na Prévia e na mesma janela da Presença. Um VRM inválido foi recusado e B permaneceu nas duas superfícies. A ação **Lembrar este avatar** salvou B. Uma troca posterior para A sem salvar preservou a cópia de B, restaurada na Prévia após reiniciar e na Presença ao abri-la pelo botão. Os dois encerramentos retornaram código 0 e o renderer ficou sem exceções. As capturas e os modelos de amostra ficaram na máquina de teste.

`node --experimental-strip-types lia/desktop/scripts/check-native-presence.mjs` passou no mesmo ambiente, incluindo colocação em um segundo monitor conectado, pausa em tela cheia e simulação de recuperação da área de trabalho. A suíte do Stage passou com 61 testes, incluindo a validação do tamanho do buffer copiado entre os processos. Build, typecheck e lint passaram.

## Voltar à conversa pela Presença

O botão abaixo do avatar restaura a janela de conversa do Stage, mesmo
minimizada. Conversa, rascunho e avatar permanecem na mesma sessão.
A janela do avatar continua transparente ao mouse. O botão ocupa uma
janela filha com o tamanho do controle e acompanha a posição do avatar.
A passagem do ponteiro, a movimentação e a abertura da Presença
preservam o foco da janela ativa.

Com a ocultação ao passar o mouse ligada, a Presença se oculta sobre
o corpo do avatar e continua acessível pelo botão. A preferência de pausa
quando o Stage está em tela cheia oculta os dois. Fechar o Stage fecha
a Presença e o botão. Para abrir outra sessão, use **Conversar com Lia**
no Launcher.

O roteiro no Electron Windows verifica a ação, o rascunho, a recuperação
de monitores e o encerramento. O ensaio Win32 separado verifica o
destino real do clique no corpo do avatar e no botão, além da restauração
e do foco em primeiro plano. Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-retomar-pela-presenca`.
O ensaio de tela cheia usa o próprio Stage.

## Piscada automática do preset VRM

O Stage aplica pulsos curtos ao preset `blink` quando ele tem um vínculo de morph válido. A espera entre piscadas é de quatro segundos. Quando o clipe selecionado anima os pesos em uma primitiva vinculada à piscada, o Stage conserva a trilha do clipe. As expressões do VRM continuam passando pelo gerenciador do modelo.

Em um avatar estático, o Stage desenha os quadros do pulso e volta a repousar. Ocultar a Presença cancela o pulso. Ao retomar, o modelo volta à pose de repouso e começa uma nova espera. Uma troca de avatar libera os temporizadores do anterior.

O gate do Robô Pêndulo passou no Electron 43.4.1 no Windows. Ele gera uma variante sem clipe que comprime os olhos, outra que combina braços animados com o preset e um controle com a trilha de pesos autoral. Execute o gate completo ou isole a regressão nova com `node lia/desktop/scripts/check-native-avatar-rig.mjs --preset-blink-only`.

| Verificação | Medição no Electron Windows |
| --- | --- |
| Prévia e Presença sem clipe | Peso `0 → 1 → 0` nos dados enviados ao WebGL. O pico registrado no framebuffer corresponde ao fechamento sintético dos olhos. |
| Clipe de braço sem trilha de pesos | Matrizes do braço preservadas. No pico da piscada, o peso da fala simulada permaneceu em `0,18`. |
| Clipe com trilha de pesos | O peso autoral permaneceu em `0,35` durante os 4,65 s observados. |
| Pausa, retomada e troca | Nenhum quadro novo durante 4,65 s com a Presença oculta. A piscada voltou ao exibir. Após trocar para uma variante estática sem `blink`, o contador ficou estável por 4,65 s. |
| Regressões | Amostras A e B mantiveram troca e restauração. O pacote do Forge com GLB do Blender preservou o VRM e sua animação. O gate separado de chat, memória e Kokoro local silenciado passou. |

A verificação do novo preset cobriu o Robô Pêndulo MIT. A revisão artística do avatar oficial permanece independente.

## Gate do Stage instalado

Em 29/11/2026, o NSIS privado 0.0.1 do commit `14bfa81ef4a115d9e96799ba60d5ce8d052157de` foi executado no Windows 11 x64 build 26200 com a identidade *Lia Preview*. O instalador sem assinatura tem SHA-256 `3fba121b90e31f3b48939952ef46326535bdd8a5c5bf32f0ee7d86f1329eaa8d`. O ASAR encontrado na instalação tem SHA-256 `8b6795aec58a438b37b9a05cbb451c320f9df9101957fa4a8cfbd7d0f0db3866`, igual ao pacote local desempacotado.

| Etapa | Resultado no Windows |
| --- | --- |
| Instalação e encerramento | O Launcher iniciou e encerrou o Stage instalado. Avisos de licença e ícones do pacote foram conferidos. O NSIS desinstalou a prévia e removeu seu registro. |
| A e B | A Prévia e a mesma janela da Presença alternaram A→B e B→A. A tentativa inválida preservou B. Depois de mudar sem salvar e reiniciar, B voltou com o mesmo hash. As 12 capturas passaram na revisão visual. O gate confirmou `app.isPackaged` em Electron 43.4.1, executável dentro do diretório gerado pelo instalador e armazenamento no perfil de QA. |
| Robô Pêndulo exportado pelo Forge | O Stage instalado mediu −60° no braço esquerdo e +30° e +60° no direito. O WebGL manteve a piscada em `0,35` enquanto a fala simulada acionou o morph de boca em `0,18`. Depois de reiniciar, o VRM conservou o SHA-256 e continuou animado. Forge, Stage e Stage reaberto saíram com código zero. |
| Conversa sintética direta | O Stage instalado trocou uma mensagem com o serviço HTTP de teste em loopback, em execução separada da abertura pelo Launcher. |
| Conversa pela janela aberta pelo Launcher | O gate Windows com UI Automation passou na repetição, usando o mesmo instalador e prazo. Na primeira tentativa, a automação não encontrou o texto esperado. A causa permanece indeterminada. |

O CI do instalador privado roda a regressão humanoide no `LiaStage.exe` instalado. Para repetir o gate pelo runner versionado, use um perfil de QA disponível e execute os comandos abaixo na raiz.

```powershell
node lia/desktop/scripts/package-windows.mjs --internal-test
$installer = '.\lia\desktop\dist\windows-native-preview\LiaPreviewSetup-0.0.1-x64.exe'
.\lia\desktop\scripts\check-native-install.ps1 -Installer $installer -RequireIndependent -RequireAttribution -RequireBranding -DirectStageConversation -RequireAvatarRig
```

`-RequireAvatarRig` executa o gate versionado do Robô Pêndulo antes de desinstalar. A cada abertura, o gate confirma que o Electron é empacotado, usa o perfil isolado e carregou o ASAR ao lado do executável instalado. No Windows local, o `report.json` registrou cinco aberturas com o mesmo ASAR, cinco saídas com código zero e nenhuma exceção do renderer. A remoção continuou após reabrir, e a Presença retomou a renderização após a pausa.

O ensaio local complementar usa `check-installed-avatar-windows.ps1` e `check-installed-avatar-samples.mjs`, ambos guardados com as evidências locais. Ele testa A/B em `installed/resources/stage/LiaStage.exe` e executa o [percurso completo do Forge](https://github.com/BloomRX/Lia-Forge/blob/3dfb1eb7386f1191eb25adcad495069820b54971/docs/RIGGED-GLB-VRM.md#gate-real-no-windows) com `--stage-empacotado`. Os perfis, as capturas e os modelos A/B permanecem locais.

O [CI Windows de `14bfa81e`](https://github.com/BloomRX/Lia-Project/actions/runs/46118930052) passou também no upgrade NSIS de 0.0.1 para 0.0.2 com perfil e credencial DPAPI sintética preservados. O gate hospedado do Robô Pêndulo rodou em uma etapa de desenvolvimento separada do instalador.

## Diagnóstico das falhas da automação do Stage

O gate da instalação limpa com HTTP sintético registra `uiaDiagnostics` no
`report.json` ou, se o ciclo falhar, em `lifecycle-failure.json`. A coleta
aproveita as buscas que o driver Windows UI Automation já executa. O
relatório registra a observação de um identificador de janela e de uma raiz
UIA, se o campo **Mensagem** e o botão **Enviar** foram encontrados, os
marcos do envio e a contagem de requisições no serviço de teste. Um
identificador observado indica somente que a leitura do processo retornou
um valor não zero. Os prazos e o mecanismo de busca continuam iguais.

Em 29/11/2026, uma execução local do NSIS `14bfa81e` confirmou a inicialização do processo e
a publicação do registro do Stage, mas falhou ao encontrar **Mensagem**. O relatório registrou
zero requisições HTTP e nenhum envio. O NSIS concluiu a desinstalação com
código 0. A ocorrência anterior registrada no gate falhava na busca da
resposta. As duas assinaturas permanecem em investigação.

Com a instrumentação final, três novas execuções do mesmo NSIS passaram.
Cada execução observou o campo, o envio, uma requisição validada e concluída,
a resposta esperada e o encerramento dos processos. As três desinstalações
passaram. Ao executar apenas o driver com um PID inválido, o teste retornou
código 1 e manteve o erro do PowerShell e as flags de diagnóstico. As
repetições comprovam a coleta dos marcos e o funcionamento naquele ensaio.
