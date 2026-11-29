# Lia Evolution Program V1

Base publicada da fundação cognitiva `58745748`. Execução na `main` do
Lia-Project. O plano de produto e a arquitetura cognitiva definem os limites.

| Meta | Estado | Próximo passo |
| --- | --- | --- |
| 02 Memory System | VALIDATED | Incremento local validado. Busca semântica depende de embeddings validados. |
| 03 Agent Hub Integration | VALIDATED | Catálogo real e operação supervisionada skill.validate validados. |
| 04 Decision & Autonomy | VALIDATED | Responder, sugerir plano de relógio e executar mediante confirmação no Stage. |
| 05 Personality & Emotion | VALIDATED | Estado observado em chat, áudio e expressão VRM. |
| 06 Perception & Action | VALIDATED | Inspeção e cópia supervisionada de anexo. Demais fontes dependem de autorização específica. |
| 07 Avatar & Presence | VALIDATED | Reação no VRM, dois monitores e suspensão verificados. |
| 08 Design Foundation | PARTIAL | Tokens oficiais aplicados. Layouts e materiais de tela aguardam aprovação. |

## Checkpoint

A inspeção confirmou que o Stage já utiliza uma memória local opt-in, com
gravação serializada, histórico separado e recuperação lexical na conversa.
O incremento validado reutiliza o arquivo e o IPC existentes. Os pontos
de alteração são `lia/core/src/memory`, a interface e o Main do Stage e o gate
`lia/desktop/scripts/check-native-history.mjs`.

A recuperação semântica exige um provedor de embeddings validado. Nenhum
serviço foi escolhido para esta etapa. Experiências rotuladas pela pessoa
mantêm origem declarada pela pessoa. O modelo não escreve memórias.

Meta 02. O arquivo v1 aceita notas antigas e metadados opcionais de tipo,
classificação, proveniência declarada, criação e expiração UTC. A expiração
interrompe a recuperação e mantém a entrada acessível para correção, exclusão
ou exportação. O Stage edita e exporta em JSON mediante diálogo do Main, para
um arquivo novo. A busca lexical entrega notas como dados no turno de usuário
e apenas à IA local. Binários antigos podem descartar metadados ao gravar.

Passaram 17 testes Node focados, build e typecheck do Stage, lint do desktop e
o gate `node lia/desktop/scripts/check-native-history.mjs` no Electron Windows.
O gate usou HTTP sintético, respostas de diálogos injetadas e confirmou
reabertura, recuperação, correção, expiração, exportação e exclusão. Evidência
local no diretório `lia-native-history-e3WVo7`.

Próxima ação concreta. Inspecionar o publicador v1 do Hub e identificar quais
contratos de seleção, tarefa, execução e auditabilidade já estão disponíveis.

## Meta 03 com catálogo validado

O checkout do Hub `fbf6351b` publica o catálogo ativo e declara que o Hub é
um registro. A implementação inspecionada não executa capacidades nem
fornece uma API de execução supervisionada. O lado consumidor pode descobrir,
filtrar e inspecionar capacidades por ID sem interpretar a prosa ou conceder
permissões com base no índice.

Solicitação de integração. Para delegação real, o responsável pelo executor
deve disponibilizar um contrato versionado com criação idempotente, identidade
da capacidade, aprovação e escopo, entradas mínimas tipadas, consulta de estado,
cancelamento, resultado limitado e identificador de auditoria. O índice v1
não deve ser usado como prova de execução ou autorização.

A Meta 02 está publicada em `2ca1136f`. Na Meta 03, build e typecheck do Stage
e lint passaram. O gate Electron Windows com `--agent-hub`, evidência
`lia-native-history-Zg5nHc`, leu uma capacidade publicada pelo Hub e conferiu
filtro e inspeção de ID. A conversa do ensaio usou HTTP sintético.

Próxima ação concreta. Integrar uma sugestão de plano com consumidor no
Stage e reaproveitar a confirmação de relógio no Main para o primeiro passo
supervisionado.

## Meta 04 com primeiro fluxo supervisionado validado

A Meta 03 está publicada em `7700e5f1`. A Meta 04 expõe a sugestão de
plano do relógio no chat. O plano informa como solicitar, autorizar e usar
o resultado. A sugestão preserva o rascunho, sem acessar o modelo ou
executar a capacidade. O envio com consulta passa pela confirmação nativa
existente, e a resposta do modelo só recebe o horário depois de uma chamada
válida. O Stage mantém o cancelamento e a revalidação do destino.

Build, typecheck e lint passaram. O gate Electron Windows
`lia-native-history-D61gGU` confirmou sugestão sem envio, recusa sem envio e
ida e volta do relógio com HTTP sintético e confirmação injetada. O plano se
restringe à capacidade conhecida. Níveis de autonomia contínua e execução
delegada permanecem indisponíveis.

Próxima ação concreta. Definir estados expressivos simulados, ligados aos
eventos reais de conversa e expostos aos consumidores de voz e presença.

### Sugestão contextual do relógio

Ao enviar uma pergunta direta sobre a hora ou a data atual, o Main
pode propor a consulta do relógio. A regra reconhece texto em pt-BR
e en-US, exige uma conexão de IA local configurada e só atua em
mensagens sem imagem. A sugestão preserva a mensagem e aparece
antes de qualquer requisição ao modelo. **Enviar sem consultar**
manda a pergunta como um turno de texto comum.

**Consultar relógio** abre a confirmação nativa com **Cancelar** como
padrão. O Main aceita cada proposta uma vez e revalida a rota.
O identificador fica vinculado ao texto e à nota selecionada.
Editar, anexar, mudar a seleção de nota ou trocar de conversa
invalida a proposta. Recusar preserva a pergunta para revisão.

Em perguntas diretas sem nota selecionada, a resposta identificada
como **Relógio deste computador** vem do sistema. Ela pode aparecer
no histórico opt-in, fica fora do contexto reutilizado pelo modelo e
pode ser lida por voz local. O caminho manual de autorização por
turno continua usando o protocolo de ferramenta quando precisa
responder com o modelo.

Dois ensaios exploratórios com Qwen local devolveram HTTP 200 nos
dois passos e receberam o resultado da ferramenta. Para a pergunta
direta, as respostas finais ficaram sem horário verificável. Isso
motivou usar a leitura do sistema para esse caso.

PASS no Electron Windows em um perfil descartável. O gate
confirmou foco em **Enviar sem consultar**, rejeição da proposta
revogada, cancelamento sem envio, leitura direta sem modelo e
envio comum sem ferramenta. O fluxo manual de ida e volta foi
exercitado com HTTP sintético e respostas do diálogo injetadas.
A regressão manual em Node no Windows também passou com Qwen
3.5 9B e llama.cpp 12424 em loopback. Foram duas respostas HTTP
200 e o horário final coincidiu com a leitura enviada à ferramenta.
[Roteiro Windows](../../Tests/windows/README-completion.md#sugestão-contextual-do-relógio)

## Meta 05 com expressão no chat e na reprodução

A Meta 04 está publicada em `a97d8f33`. O Stage exibe repouso, foco,
resposta pronta e reprodução em função dos eventos de conversa e áudio.
A reação à resposta dura até 1,8 segundo. A reprodução logo após a reação
pode usar 1,03× no player. O motor TTS não depende do estado expressivo.
O módulo `lia/stage/src/renderer/expression-state.ts` publica fase e
intensidade. A personalidade e seus traços seguem persistidos no perfil.

Passaram três testes do estado, build, typecheck e lint. No Electron
Windows, `check-native-history.mjs --voice` confirmou a transição de
resposta e a de reprodução com Kokoro local silenciado. Evidência
`lia-native-history-cHOjSH`. A revisão visual da captura passou. Os
estados são apresentação simulada e o avatar ainda não os consome.

Próxima ação concreta. Integrar uma ação verificável a uma entrada de
percepção já autorizada, com resultado e cancelamento no Main.

## Meta 06 com inspeção e cópia supervisionada

A Meta 05 está publicada em `912709bc`. O Stage inspeciona formato e
dimensões dos cabeçalhos PNG/JPEG selecionados. A cópia usa diálogo do Main
para obter o destino, verifica o conteúdo preparado, publica sem sobrescrever
e aceita cancelamento antes da publicação. O registro local da sessão conserva
32 resultados com horário, estado e metadados da imagem protegidos do modelo.
O registro não guarda nome, caminho, bytes ou hash.

Passaram 3 testes focados, build, typecheck, lint e o gate de visão no Electron
Windows. O relatório `lia-native-vision-siiXrc` confirma cancelamento,
preservação do destino, igualdade dos bytes e auditoria com diálogo injetado.
O caminho de visão e texto passou com HTTPS local e credencial sintética
protegida pelo cofre. A inspeção valida metadados, sem demonstrar interpretação
semântica. A revisão visual do anexo passou.

Próxima ação concreta. Projetar a expressão simulada existente no VRM por
eventos tipados e verificar a janela de presença em dois monitores.

## Meta 07 com reação VRM ligada à conversa

A Meta 06 está publicada em `7f264bf9`. A fase expressiva chega ao overlay
por IPC restrito à janela autorizada e a quatro fases sem texto. O VRM usa
os presets relaxado, feliz e abertura de boca quando existem, com pesos
limitados. A abertura de boca indica reprodução, sem sincronização fonética.
Modelos sem presets continuam renderizando. Os eventos não reativam a
renderização oculta e o quadro neutro é restaurado.

Build, typecheck e lint passaram. O Electron Windows
`check-native-presence.mjs --measure-renderer` confirmou mudança de pixels
com resposta HTTP local sintética, restauração, segundo monitor conectado,
ocultação e suspensão. Revisão visual do VRM sintético aprovada
(`lia-native-presence-LGV7yQ`). Três amostras visíveis de cerca de 2 s
registraram 0,043 a 0,047 s de CPU no renderer e 105 a 107 MiB de
working set. Oculto, 0 a 0,001 s e cerca de 107 MiB. Esses valores
descrevem o fixture e o processo medido. Jogos e GPU não foram medidos.

Próxima ação concreta. Aplicar os tokens publicados da Foundation V1.1
ao Launcher e ao Stage. Os candidatos a layouts continuam em revisão.

## Meta 08 com tokens oficiais validados

A Meta 07 está publicada em `0fc7ca1c`. A Foundation V1.1.0 do Stitch
Design Hub congelou o JSON com SHA-256
`4898BE854BFD84BB412288F766FB217AFEE3F0F3EA1C072B62DDA4F870E186D5`.
A seleção compartilhada em `lia/assets/styles/lia-foundation.css` fornece
superfícies, texto, ações, contornos e foco aos renderers do Launcher e do
Stage, com Segoe UI e fallback de sistema. A adoção preserva layouts,
navegação e assets existentes. Os candidatos WIDE, COMPACT e Launcher
gerado continuam em revisão. A arte Hero candidata permanece sem autorização
de uso comprovada.

Passaram build e typecheck de Launcher e Stage, lint, 22 testes focados
do Launcher e 17 no Chromium. As capturas Electron Windows de Launcher
e Stage passaram na revisão visual. O Launcher abriu e encerrou o Stage
sem `airi/` no ensaio `lia-native-stage-2ISGu9`.

## Validação integrada e encerramento do incremento V1

No Electron Windows, `check-native-history.mjs --agent-hub --voice`
(`lia-native-history-4S9w2O`) passou com chat HTTP sintético, catálogo
publicado de um Hub real e Kokoro local com reprodução silenciada.
A execução verificou identidade, traços, memória, histórico, sugestão,
confirmação injetada, relógio, voz e Foundation no Stage. Os gates de visão
e presença acima verificaram cópia real de arquivo, credencial sintética
protegida por DPAPI, reação VRM, dois monitores e suspensão. Passaram também
54 testes do Stage, sete testes focados de memória e Hub e `git diff --check`.

O incremento aplicável das sete metas foi entregue. Meta 03 segue parcial
até o contrato externo de execução. Meta 08 segue parcial até os layouts e
materiais de tela serem aprovados. Busca semântica requer embeddings
validados. Lip-sync fonético, jogos, GPU, áudio físico, provedores externos
e captura do desktop não foram validados neste programa. Ações gerais de
agentes e controle amplo do computador não foram implementados.

Evidências locais em `J:/lia-evidence/evolution-program-v1` e capturas
revisadas em `J:/lia-evidence/captures`. Próxima ação para retomada futura.
Solicitar aprovação das telas e um contrato de execução ao responsável pelo
executor, antes de ampliar a integração.

## Incremento da Meta 03 — validação estrutural supervisionada

O contrato [Supervised Execution V1](https://github.com/BloomRX/Lia-AgentHub/blob/8c14ec85a7f5ff350bd09651de63f45894487874/docs/architecture/SUPERVISED-EXECUTION-V1.md)
publicado posteriormente ao primeiro corte inclui somente `skill.validate`.
No painel do Hub, a pessoa cola o texto, seleciona o trecho e solicita
a validação. O Main confirma a operação com Cancelar como padrão. O Stage
consulta a fila, apresenta as quatro contagens e mostra a auditoria terminal.
Concluir a validação estrutural não aprova a segurança da Skill.

### Provisionamento local

O operador usa a CLI oficial com `--home ROOT execution init` em raiz
privada, provisiona o consumidor com `execution provision lia-project` e
emite um grant com `execution grant lia-project --ttl SECONDS`. Provisionar
e emitir usam o token de operador no JSON do stdin. O operador inicia o
Stage em ambiente privado com `LIA_AGENTHUB_CLI` e
`LIA_AGENTHUB_EXECUTION_HOME` absolutos e fornece
`LIA_AGENTHUB_CONSUMER_TOKEN` e `LIA_AGENTHUB_GRANT_ID` somente ao processo
confiável. O Main retira esses dois valores do ambiente antes de criar as
janelas. O token de operador fica fora do Stage. Para outra execução,
o operador emite outro grant e inicia uma nova sessão do Stage. A recusa local
preserva o grant disponível. O catálogo não autoriza a execução.

O processo CLI recebe somente argumentos fixos e a raiz do operador. O
contexto enviado é o trecho selecionado. O token e a concessão seguem em
JSON no stdin. Consultas, cancelamento e auditoria usam o ID mantido no Main.
O Stage projeta estados, contagens e eventos previstos no schema, sem expor
diagnóstico cru, texto submetido ou credenciais ao contexto do modelo.
A auditoria terminal é compartilhada entre consultas concorrentes e
reutilizada depois de carregada.

### Verificação Windows

- `node lia/desktop/scripts/check-hub-skill-cli.mjs <CLI.exe>` passou com
  CLI oficial de SHA-256
  `BAE46AF66F702A9698A116FBC59ED205B60E908BC6D34159D4685ABECAFD7C81`.
  Cobre autoridade, expiração por relógio real, grant reutilizado, repetição
  idêntica de submit, conflito, cancelamento e indisponibilidade.
- `node lia/desktop/scripts/check-native-hub-skill.mjs <CLI.exe>` passou no
  Electron Windows com a mesma CLI, raiz privada de ensaio e respostas de
  confirmação injetadas. Exercitou a seleção, recusa, contagens, auditoria,
  grant vencido e reutilizado, CLI ausente e cancelamento enfileirado via IPC.
  A repetição terminal pelo Stage devolveu o mesmo estado. O gate isolado da
  CLI verificou a idempotência de submit diretamente no Hub.
- A corrida de cancelamento durante o cálculo síncrono não foi forçada no
  Electron. O Hub decide a transição vencedora. A execução é local e o Stage
  não oferece pausa, executor genérico ou execução de scripts de Skills.

### Retomada supervisionada no Stage

Com uma CLI que anuncia `discoverRecovery`, o Stage grava somente a versão
1 e o `requestId` em `lia-stage-hub-request.json`, no perfil do Stage, antes
de enviar a seleção autorizada. O operador pode reabrir o painel com a mesma
raiz e credencial de consumidor do Hub, mesmo sem fornecer outro grant. O
Main consulta o pedido original e o painel mostra seu estado. Uma validação
reencontrada na fila exige **Iniciar validação pendente**. Para uma validação
interrompida que segue em andamento, selecione novamente o mesmo trecho e
confirme **Retomar validação com o Hub**. Um resultado terminal é recuperado
por consulta, sem enviar o trecho. A abertura do painel e a consulta sozinhas
não iniciam nem retomam nenhuma execução.

A segunda tentativa mantém o `taskId`, a autorização e o prazo original do
Hub. O Hub continua decidindo expiração, conflito, reserva ativa e tentativa
esgotada. Cancelar durante uma consulta ou envio também trata a resposta que
chega tardiamente. No encerramento, o Main aguarda por até três segundos a
solicitação de cancelamento. Se o Hub não responder, o vínculo permanece para
consulta após reabrir. Uma consulta indisponível preserva o vínculo. Uma
referência cujo pedido o Hub confirma não existir pode ser desvinculada após
confirmação. A descoberta explícita de uma CLI antiga mantém o caminho
original quando não há referência a restaurar.

A validação Windows usou Electron 43.4.1 e a CLI real construída da `main`
do Hub em `d668fcce3d1afc935da5ee8a03c3d6b0f0c94661`. A primeira tentativa
foi pausada por uma barreira no validador em um processo Python separado,
com o broker e o SQLite reais. O gate interrompeu esse processo e o Main
do Stage. Depois de reabrir o mesmo perfil, o pedido continuou `running`.
A seleção e uma nova confirmação injetada no diálogo real do Main produziram
`queued → running → running → completed` para a mesma tarefa. O gate conferiu
o arquivo de referência e o IPC sem material privado. Duas capturas do
Electron passaram em revisão visual independente. A validação usou o build
de desenvolvimento e um perfil descartável. Em nova abertura, o gate
confirmou que o encerramento normal cancelou uma tarefa enfileirada.
A suíte do Stage passou com 82 testes. Build, typecheck e lint também
passaram. O gate anterior da CLI e o fluxo de validação original no
Electron passaram com a mesma CLI Windows.

```powershell
.\Lia.bat -PrepareOnly
node lia/desktop/scripts/check-native-hub-recovery.mjs '<CLI.exe>' '<python.exe>' '<checkout do Hub em d668fcc>'
```

Use caminhos absolutos. O gate preserva o `report.json` e as capturas em
`RUNNER_TEMP` ou na pasta temporária do Windows. O teste de interrupção
identifica o PID do Main do Stage pela instância aberta pelo gate. O processo
reportado pelo Playwright no Windows pode ser o shell que iniciou o Electron.

### Leitura local de Skills no Stage

Inicie o Stage com `LIA_AGENTHUB_CLI` apontando para o caminho absoluto de
uma CLI local do Agent Hub que ofereça `skill read-context --max-bytes`.
Quando o operador mantém uma lista local de revogações, defina também
`LIA_AGENTHUB_REVOCATIONS` com o caminho absoluto dessa lista JSON.

No painel **Lia Agent Hub → Leitura local de Skill**, informe `SKILL.md` ou
um caminho textual em `references/`. O limite de leitura começa em
8.192 bytes e pode ser ajustado até 65.536 bytes. Escolha o manifesto JSON
de fixação e o pacote `.lia-capability` nos seletores do Main. Confira os
nomes, o membro e o limite no diálogo antes de autorizar a leitura.

A CLI responde com um único membro e verifica sua integridade. A leitura
usa argumentos específicos, sem credencial de execução ou grant. O Main
confere a resposta UTF-8, o tamanho em bytes e o SHA-256. O painel apresenta
o texto em um campo somente leitura. Fechar o painel limpa o resultado.
A leitura fica fora da conversa, da memória e do histórico persistido.
Pacotes que exigem informar dependências materializadas precisam ser
abertos pela CLI do Hub.

No Windows, o Electron 43.4.1 de desenvolvimento com a CLI empacotada
validou a recusa no diálogo, a leitura dos 31 bytes sintéticos no limite
exato, a recusa com 30 bytes, a revisão revogada e a ausência do trecho
após reiniciar. Os seletores e as respostas do diálogo foram injetados
em um perfil descartável. A revisão visual verificou o estado de sucesso
na janela estreita. Testes com processos reais verificaram a saída do
filho e de seu descendente e a recuperação quando os pipes ficaram
abertos após a saída do processo direto. Passaram 89 testes do Stage,
typecheck, lint e build.

A mesma árvore publicada em `68f6c4d5` foi empacotada como prévia privada
NSIS 0.0.1 x64 no Windows. O ASAR instalado correspondeu byte a byte ao
pacote preparado. A regressão no Stage instalado confirmou a leitura,
o limite de bytes, a recusa da revisão revogada e o reinício com o trecho
descartado. Essa bateria usou seletores e respostas de confirmação
injetados.

Em um ensaio separado, a automação de interface operou os dois seletores
nativos e o diálogo de confirmação da janela instalada. O manifesto e o
pacote eram sintéticos, o perfil era descartável e Cancelar tinha o foco
inicial. A ação **Ler arquivo** exibiu `references/guia.md` com 31 bytes
no limite exato. Uma segunda tentativa cancelada com `Esc` no seletor do
manifesto ocultou o resultado e reabilitou o botão de leitura. Instalação,
encerramento e desinstalação retornaram código zero. A sonda inicial
enumerava apenas janelas de primeiro nível. A inspeção da árvore da janela
Lia confirmou que os seletores eram diálogos vinculados a ela.

SHA-256 do instalador `4a914bfc9340016fe4995aaf5d247668fc8b167aea968a757eea89c40ed83b88`.
SHA-256 do ASAR do Stage `480cf6b7382549e5bd6de1195d9a2b15de567124a5dc0f2a10b48cbb2c663f7f`.

```powershell
corepack pnpm@11.24.0 --dir lia/stage run build
node lia/desktop/scripts/check-native-hub-context.mjs '<CLI.exe>' '<fixture>' '<pasta nova de evidências>'
```

Use caminhos absolutos. A fixture inclui `lock.json`, `bundle-path.txt`
com o caminho do pacote correspondente e `source/references/guia.md`
com o texto UTF-8 fixado. O gate escreve o relatório JSON e a captura na
pasta escolhida.
