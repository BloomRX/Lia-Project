# Validação integrada da Lia no Windows

## Prévia integrada das superfícies candidatas

Na branch `codex/desktop-preview-integrada`, execute uma vez
`lia\Start-LiaIntegratedPreview.bat -PrepareOnly`. Para experimentar do
Launcher ao Stage, abra `lia\Start-LiaIntegratedPreview.bat`. Escolha um
modo de primeiro uso, configure uma IA, abra a conversa e ative **Guardar
histórico** no Stage se quiser retomá-la depois. A prévia guarda seus dados
em `%LOCALAPPDATA%\Lia-Desktop-Preview-Integrada`, com perfis Chromium
separados para Launcher e Stage. Pode ser reaberta sem reinstalar.

O comando `node lia/desktop/scripts/check-native-integrated-preview.mjs`
cria um perfil descartável próprio e exercita primeiro uso, configuração e
descoberta de modelo sem credencial, abertura do Stage via Launcher,
histórico opt-in, encerramento, reinício e retomada. Confere a resposta na
UI do Stage e o contexto recuperado na requisição seguinte. Usa Electron
43.4.1 Windows e um serviço de texto sintético restrito ao loopback. O
`report.json` e a captura da Home ficam na pasta informada pelo comando.
Microfone, saída audível, serviço de IA externo e aceite visual humano
ficam pendentes.

Na raiz, com os pré-requisitos de Node.js e Corepack disponíveis, prepare o
desktop e execute as verificações próprias em sequência.

```powershell
.\Lia.bat -PrepareOnly
node --experimental-strip-types lia/desktop/scripts/check-native-stage.mjs
node lia/desktop/scripts/check-native-history.mjs
node --experimental-strip-types lia/desktop/scripts/check-native-presence.mjs
```

Interrompa se algum comando retornar código diferente de zero. Os gates
abrem o Electron real e usam perfis isolados. O primeiro verifica abertura
e encerramento do Stage pelo Launcher. O segundo envia mensagens a um
serviço HTTP local sintético e verifica histórico, memória, personalidade
e autorização de ferramenta. O terceiro exercita o avatar e a janela de
presença. Os scripts registram resultados em diretórios próprios de
evidências. No histórico e na presença, esses diretórios contêm relatórios
e capturas. Com `--legacy-user-data`, o primeiro gate usa um perfil
sintético de formato histórico em uma pasta AppData isolada. Ele confirma
que Launcher e Stage encontram o perfil sem precisar da árvore AIRI.

### Rascunho local

`node lia/desktop/scripts/check-native-history.mjs` também exercita
guardar, retomar, substituir e apagar um rascunho após reabrir o Stage.
Usa histórico desligado e texto sintético. Confere foco, diferenças
entre português e inglês, proteção contra escrita tardia no
encerramento e ausência do rascunho no envio de outra pergunta na
mesma conversa e em outro projeto. O resumo fica no campo `savedDraft`
do relatório. As respostas às confirmações são dadas pelo roteiro.

### Sugestão contextual do relógio

O mesmo gate em `lia/desktop/scripts/check-native-history.mjs` envia
perguntas diretas sobre o relógio em pt-BR e en-US. Confere o
rascunho, foco, revogação após edição, as duas escolhas e a
confirmação nativa com resposta injetada. O relógio direto usa
o horário do sistema. O servidor sintético verifica o envio sem
consulta e o fluxo manual com a ferramenta. Consulte
`clockSuggestion` e `clockConfirmation` no relatório.

### Voltar à conversa pela Presença

`node --experimental-strip-types lia/desktop/scripts/check-native-presence.mjs`
verifica a ação com o Stage minimizado, o rascunho preservado, as janelas
sem foco automático, a posição do botão e o encerramento. O roteiro usa
clique do Chromium com posição de cursor injetada e inclui uma falha
sintética ao carregar o botão. O ensaio Win32 adicional usa um perfil
descartável, verifica a região nativa e clica somente na janela de teste.
Consulte `returnToChat` no relatório do gate.

O mesmo gate verifica **Projetos pendentes** em `pendingProjects`. Abra
a Presença, minimize o Stage e acione o botão. O Stage deve abrir e
focar a lista, preservando a conversa. Ao selecionar outro projeto e
recusar a troca, confira o rascunho e o foco no botão escolhido. Uma
confirmação já aberta deve permanecer até a pessoa fechá-la. O gate
verifica a recusa de IPC de outras janelas e da região do outro botão,
zero requisições ao modelo e os rótulos após reiniciar em inglês.

### Voz pelo teclado

Execute `node lia/desktop/scripts/check-native-stt-consent.mjs --local`
para o ensaio em Electron com microfone virtual, transcrição e chat
sintéticos. A chave `chromiumRecording.keyboard` do relatório cobre
combinação repetida, edição em outro campo, cancelamento, foco, bloqueio
do envio durante a captura e envio do texto revisado.

O mesmo roteiro com certificado e chave sintéticos verifica o adaptador
HTTPS e seu consentimento. Execute as duas variações em sequência por
causa da instância única do Launcher. Para Whisper, Qwen e Kokoro
locais, o modo `--voice-input` do gate
`check-native-memory-note.mjs` opera os mesmos atalhos.

### Ponto de retomada do projeto

`node lia/desktop/scripts/check-native-history.mjs` usa o Electron Windows
e HTTP local sintético. Procure `projectCheckpoint` no relatório. O roteiro
abre a revisão com referência ao último pedido guardado, cancela, salva,
reinicia o mesmo perfil e edita. Ele verifica foco no compositor, uso
explícito em um envio e ausência do ponto em outras requisições e projetos.

### Sugerir o próximo passo do projeto

`node lia/desktop/scripts/check-native-history.mjs` verifica a revisão
no Electron Windows com HTTP local sintético. Consulte `nextProjectStep`
no relatório. O roteiro confere o conteúdo enviado, foco, edição, preservação
do rascunho, ausência de envio automático e cancelamento durante a troca de
projeto. Também guarda o texto revisado, recusa uma escrita com revisão
antiga, cancela a substituição, reabre o Stage e verifica que o passo
aparece apenas no projeto correspondente. O roteiro inclui o passo em
um envio local explícito e, depois, o remove sem perder o ponto original.

### Origem do contexto enviado

`check-native-history.mjs` verifica recuperação automática, seleção,
resposta sem fonte, reabertura e acesso à revisão original na Memória.
O relatório usa a chave `contextSources`. O gate de Markdown confere
caminho e linhas na resposta e sua ausência após reiniciar.

### Busca Markdown pelo chat

`node lia/desktop/scripts/check-native-markdown.mjs` testa o seletor de
pasta com resposta injetada, leitura real de arquivos de teste,
proveniência, isolamento e cancelamento. O fluxo pelo chat exige uma
escolha antes da leitura. O servidor local sintético verifica que a busca
fica fora do modelo. O CI salva o relatório e as capturas da proposta e
dos resultados.

O mesmo roteiro cobre o turno com trecho revisado. As respostas do
diálogo são injetadas no Electron após conferir suas opções. O gate
verifica o texto e as linhas enviados ao HTTP local, a recusa de arquivo
alterado, a remoção da seleção por HTTP 429 e a ausência da troca no
histórico e na próxima requisição. Consulte `reviewedExcerpt` no relatório.

O mesmo gate verifica a busca supervisionada a partir de um próximo
passo guardado. Consulte `projectStepSearch`. O roteiro injeta as respostas
ao diálogo nativo e verifica zero aberturas de arquivo ao recusar,
cancelamento na troca de projeto, reconhecimento de uma escrita já em
curso, nenhuma chamada ao modelo e recuperação do registro após reiniciar.
As notas de teste são lidas no filesystem do Windows.

Consulte `projectQuerySuggestion` no mesmo relatório para a sugestão
de termo. O servidor sintético confirma que o modelo recebe apenas o
próximo passo. O roteiro confirma opt-out, edição durante a inferência
e zero leituras de arquivo até a confirmação de busca.

Consulte `stepCompletion` no mesmo relatório para conclusão e reabertura
do próximo passo. O roteiro revisa, cancela, salva o resultado, sai do
projeto, reinicia o Stage e reabre o passo após confirmação. A última
busca fica disponível. A conclusão não aciona o provedor.

A chave `stepHistory` registra o avanço e a persistência de passos
arquivados. O roteiro confirma cancelamento, gravação sem chamada ao
modelo, preservação do rascunho e do histórico ao editar o passo atual.
As respostas aos diálogos nativos de remoção são injetadas depois de
verificar a consequência anunciada e o botão de cancelamento.

Em `pendingProjects`, o mesmo roteiro verifica projeção da lista,
última conversa usada, foco no ponto, cancelamento que preserva o
rascunho, volta à conversa com rascunho guardado e exclusão de projetos
concluídos da lista. A reabertura verifica o estado vazio em en-US.

Em `projectPlan`, crie um ponto com um passo atual e dois seguintes.
Recuse uma lista acima do limite, conclua o primeiro passo e reabra o
Stage. Confirme o avanço na ordem e confira o resultado arquivado. O
gate valida o cancelamento sem escrita, o rascunho e o foco, a troca
de idioma, a ausência de requisições ao modelo e a lista vazia após a
última conclusão.

Em `suggestedProjectPlan`, o roteiro confirma que o Main recusa o pedido
com a memória desativada e com uma seleção de outra conversa. Com HTTP
local sintético, conferem-se o conteúdo enviado, a ausência de
ferramentas, o cancelamento do pedido ao fechar e a recusa da lista
acima do limite. O roteiro confirma a substituição explícita, a
preservação do passo atual e a restauração da edição após reiniciar.

Para validar o instalador privado, execute os comandos abaixo com a prévia
desinstalada no usuário de teste. Substitua o caminho pela versão recém-gerada.

```powershell
node lia/desktop/scripts/package-windows.mjs --internal-test
.\lia\desktop\scripts\check-native-install.ps1 -Installer '<caminho do instalador>' -RequireAttribution -RequireBranding
```

Se o NSIS falhar em `!include` para um arquivo existente dentro de
`node_modules/.pnpm`, confira o comprimento do caminho completo e repita
o build em um checkout separado próximo à raiz do volume. Na candidata
derivada de `67a633b8`, o NSIS falhou ao abrir uma inclusão de 267
caracteres. O mesmo arquivo-fonte foi extraído em um caminho curto e
o empacotamento concluiu. Preserve os dois logs para comparar.

O gate de instalação verifica a instalação limpa, o ciclo Launcher–Stage,
uma troca sintética na janela do Stage que o Launcher abriu, a saída dos processos do pacote e
a desinstalação. A opção `-RequireBranding` compara o ícone extraído pelo Windows do instalador, do Launcher e do Stage com o ícone padrão do Electron e registra o hash do ícone da Lia. Os cenários com voz e visão usam gates separados no
[CI Windows](../../.github/workflows/lia-native-windows.yml). O serviço
sintético não comprova disponibilidade de um provedor externo. O gate
`check-native-speech.mjs <certificado> <chave>` usa um serviço HTTPS local com
credencial sintética e respostas de consentimento injetadas. Ele confirma que
o botão Parar áudio fecha uma requisição de síntese pendente, libera a interface
sem atribuir uma fonte ao player e permite uma nova reprodução silenciada.
O caso de um adaptador devolver áudio apesar do cancelamento é coberto
separadamente em `lia/stage/test/stage-voice.test.ts`. Os testes
de presença não medem FPS nem impacto em jogos.

A sessão Windows do CI não encontrou o campo de mensagem pelo UI Automation
no gate `45621582056`. O CI seleciona `-DirectStageConversation` para
exercitar, via Playwright, a conversa no executável instalado após validar
o Launcher. O relatório marca `conversationThroughLauncher: false` nesse
modo. Execute o gate padrão numa sessão Windows interativa para provar a
troca na janela aberta pelo Launcher. Em `73825435`, o gate padrão local
passou com `conversationThroughLauncher: true` e `conversationSource:
synthetic-loopback`, confirmou a saída dos processos e desinstalou o
pacote. O SHA-256 do instalador ensaiado foi
`6E7E99113745F9302480BF7DA77BFBAEADE75046E49185F0BAE54B001BC29B28`.

Para testar inferência no Stage instalado, execute o mesmo comando de
instalação limpa com `-LocalModelPort <porta>` e `-LocalModel <id>`.
O servidor deve escutar em `127.0.0.1` com a API de chat em `/v1`.
O relatório identifica o serviço fornecido pelo operador separadamente da
resposta sintética padrão. No Windows, o pacote privado de `07dd9ef9` passou
com llama.cpp 12424 e Qwen3.5-9B-Q4_K_M em CPU, incluindo desinstalação.
O cenário usa uma pergunta sintética e nunca lê um perfil do usuário.

Para validar a retomada com memória no executável instalado, inclua
`-RequireMemoryResume` na instalação limpa. Exemplo com um modelo já
carregado pelo operador em loopback:

```powershell
.\lia\desktop\scripts\check-native-install.ps1 -Installer '<instalador>' -RequireIndependent -RequireAttribution -RequireBranding -DirectStageConversation -RequireMemoryResume -LocalModelPort 19381 -LocalModel '<alias>'
```

O gate abre um perfil descartável, guarda uma nota revisada com código
sintético, reinicia o Stage, confere o VRM Robô Pêndulo restaurado, envia
a nota com uma pergunta que omite o código e verifica a resposta. Em outro
projeto, o Main recusa a mesma nota. Cada abertura confere o executável,
o ASAR e o perfil carregados. O instalador grava a origem do ensaio em
`installedMemoryResumeSource`. O CI usa `synthetic-loopback`. A opção
local recebe um serviço fornecido pelo operador e precisa de evidência
separada da identidade do motor para comprovar inferência real.
O relatório de memória e as capturas ficam dentro da pasta do gate de
instalação. O ensaio de desinstalação confere também a retirada do Stage
e do seu ASAR.

### Retomada por voz com serviços locais

Prepare o Stage e inicie o servidor de chat e o de transcrição compatível
com OpenAI em portas distintas de `127.0.0.1`. Para repetir o ensaio
com whisper.cpp, sirva `/v1/audio/transcriptions` com `ggml-tiny`
multilíngue, português, FFmpeg para WebM e sem aceleração.
O Kokoro local deve estar instalado e apto a sintetizar com Dora.

A entrada é um WAV sintético PCM mono de 16 kHz com a frase
“Qual palavra escolhemos para identificar o projeto Neblina?” em até
quatro segundos. Defina `RUNNER_TEMP` para guardar a evidência no
diretório escolhido.

```powershell
node lia/desktop/scripts/check-native-memory-note.mjs --local-port=19381 --local-model=qwen3.5-9b-lia-qa --stt-port=19382 --voice-input='<arquivo WAV>'
```

O gate configura um perfil descartável. O Chromium usa sua entrada
virtual e a saída silenciada. O teste para a captura, verifica o
rascunho do STT e registra a correção quando necessária. Depois confirma
a resposta do modelo com a nota escolhida, o WAV não silencioso gerado
pelo Kokoro e o avanço da reprodução. Uma nova gravação deve remover o
áudio antes de abrir o microfone. Ao cancelar, o rascunho permanece, as
trilhas terminam e a fala anterior não volta. O relatório diferencia
esse cenário do HTTP sintético do CI. Somente dados de teste passam pelos
serviços locais.

Para repetir a sequência no Stage do NSIS privado, use as mesmas portas
e o WAV no gate de instalação limpa.

```powershell
.\lia\desktop\scripts\check-native-install.ps1 -Installer '<instalador>' -RequireIndependent -RequireAttribution -RequireBranding -DirectStageConversation -RequireMemoryResume -LocalModelPort 19381 -LocalModel '<alias>' -SttPort 19382 -VoiceInput '<arquivo WAV>'
```

`installedVoiceMemoryHandoff` no relatório NSIS indica o resultado do
cenário solicitado. O relatório do Stage registra o estado do player ao
abrir o microfone e o hash do ASAR conferido em cada abertura. O ensaio
usa a entrada virtual e saída silenciada também no executável instalado.

### Retomada com microfone físico

Use um perfil descartável do Stage, os servidores locais da seção anterior e
um VRM de teste. Para o aceite físico, abra o Stage sem as flags de microfone
virtual e sem silenciar a saída. O consentimento de gravação continua sendo
acionado pelo botão ou pelo atalho do Stage.

1. No Stage, selecione o seu headset ou microfone USB pelo nome. Ative **Guardar histórico**, importe o Robô Pêndulo e escolha **Lembrar este avatar**. Em um projeto de ensaio, guarde uma nota de projeto com um código fictício, como `NEBLINA-47`.
2. Feche e reabra o Stage com o mesmo perfil. Confira conversa, avatar e microfone. Ative **Usar minhas notas**, se necessário, e selecione explicitamente a nota do projeto para o próximo envio local.
3. Pressione **Gravar mensagem** e diga “Qual é o identificador do projeto?”. Pare, revise a transcrição e envie. Confira o código na resposta e selecione **Ouvir resposta**. Registre se ouviu a Lia e se o indicador de microfone do Windows apagou ao parar. Use somente conteúdo fictício e registre os resultados sem guardar a gravação.

Se o microfone selecionado estiver desconectado, reconecte-o ou selecione outro
no Stage. A preferência pertence ao perfil e só muda por escolha explícita.

O teste automatizado de preferência, com o Stage compilado, usa inventário
injetado no Electron e recusa a aquisição para evitar uma gravação real:

```powershell
node lia/desktop/scripts/check-native-microphone-restart.mjs
```

Para executar a mesma verificação na build privada já preparada, passe
`--packaged-stage="<caminho absoluto para LiaStage.exe>"`. O ensaio
confere executável, perfil e SHA-256 do ASAR em cada abertura.
Na build privada de `009679d4`, as três aberturas confirmaram a restauração
da escolha e a recusa de trocar automaticamente para o padrão. O inventário
e a recusa de captura foram injetados. O aceite físico segue pendente.

Em 05/12/2026, o teste falhou na revisão anterior ao reencontrar o microfone
padrão após reiniciar. No candidato, confirmou escolha restaurada sem captura,
inventário restrito, ausência de troca automática de dispositivo e retorno ao
padrão por escolha explícita. O ensaio integrado de retomada por voz passou em
Electron 43.4.1 no Windows com Qwen3.5-9B, Whisper CPU e Kokoro local. Restaurou
conversa, Robô Pêndulo e nota autorizada, confirmou envio revisado, reprodução
silenciada, cancelamento e isolamento por projeto. O WAV de entrada foi sintético
e a transcrição exigiu uma correção antes de enviar. O aceite físico está
pendente. Os relatórios ficam em `J:/Lia/_evidence/desktop-retomada-cotidiana-2026-12-05/`.

### Tempo até o início da fala local

Com o Stage compilado e o Kokoro apto a sintetizar com Dora, execute
`node lia/desktop/scripts/check-native-first-speech.mjs`. O gate abre
duas instâncias em sequência no mesmo perfil descartável, com texto idêntico.
Compara a síntese integral e a leitura em duas partes, ambas com
saída silenciada. O relatório mede o início do player e a pausa entre
as partes. O roteiro confirma a resposta completa no chat, a reprodução
de cada trecho uma vez, a parada e o cancelamento.

Para a resposta de teste com três trechos equilibrados, execute
`node lia/desktop/scripts/check-native-first-speech.mjs --expect-parts=3`.
Use `--expect-parts=2` com a mesma resposta na implementação anterior
para medir a diferença. Compare a espera pelo primeiro trecho e cada
intervalo registrado em `gapsMs`.

Para exercitar a passagem da voz para o microfone, acrescente
`--recording-handoff` ao mesmo comando. Esse modo usa Kokoro local,
microfone virtual, áudio silenciado e chat e transcrição sintéticos em
loopback. Verifica o estado do player imediatamente antes de abrir o
microfone, a parada de síntese, a preservação do rascunho e o rearme
após cancelar uma transcrição. Também injeta uma recusa do dispositivo
e a expiração de uma reserva de microfone ainda não usada.

O roteiro legado e sua documentação podem ser reproduzidos em um checkout
separado no commit [5cba44cc](https://github.com/BloomRX/Lia-Project/tree/5cba44ccfb721b5301c3ed3c0796c92aba30c9ef/Tests/windows).
Os resultados e comandos históricos em relatórios anteriores se referem
àquele código. Para novas medições por PID, use o
[coletor Windows](../../tools/desktop-benchmark/README.md).


Para testar OIDC no Launcher de desenvolvimento, rode
`node lia/desktop/scripts/check-native-oidc.mjs` após preparar o desktop. O
gate usa Electron real, um emissor HTTP sintético em loopback e Chromium
isolado pelo Playwright. Instale-o com `corepack pnpm exec playwright install
chromium` em `lia/desktop` caso ainda não esteja disponível. A chamada ao
navegador padrão é interceptada, e a página no Chromium entrega o callback
por HTTP. O gate usa a interface de conta em Configuração e verifica PKCE,
perfil público pelo IPC, persistência cifrada,
restauração e renovação após reinício, revogação e remoção da sessão. A
configuração de produção e o navegador do sistema ficam fora deste ensaio.


Com a porta TCP 7851 livre, `node lia/desktop/scripts/check-native-alltalk.mjs`
valida a seleção de um WAV no Launcher e sua utilização no Stage. O gate
usa um serviço sintético em loopback, verifica a reprodução silenciada e
derruba o serviço para verificar o erro e a ausência de troca de voz. AllTalk,
XTTS e áudio físico ficam fora deste ensaio.


Com o AllTalk V2 já iniciado na porta 7851 e um WAV autorizado na biblioteca
dele, use `node lia/desktop/scripts/check-native-alltalk.mjs --live "referencia.wav"`.
O chat continua sintético. A síntese usa o serviço escolhido pelo operador e
o gate conserva o áudio silenciado. Registre à parte qual motor está ativo
no AllTalk e a avaliação audível da voz. O modo real não encerra o servidor
do operador nem gera captura com o nome do WAV.


Para um ensaio privado de atualização, gere um instalador com versão superior
à anterior usando `node lia/desktop/scripts/package-windows.mjs --internal-test
--upgrade-test-version=0.0.3`. O número serve ao teste e fica fora do manifesto
do repositório. Passe os dois instaladores ao gate com `-PreviousInstaller` e
`-Installer`. O gate confere a versão instalada, a troca do Stage e a
preservação do perfil sintético e da credencial DPAPI. Após desinstalar,
compara os hashes dos quatro arquivos do perfil de teste com a referência.


O CI também testa uma atualização entre duas versões geradas da mesma
revisão. A versão do Stage acompanha a do Launcher na candidata de ensaio.
O relatório do CI cobre substituição e preservação do perfil no NSIS.
Migrações entre revisões de código exigem os dois instaladores correspondentes.
