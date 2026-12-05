# Lia Memory V2.1-A

Base publicada `f89447f5`. O checkout original em `72c44425` estava um
commit atrás de `origin/main`, com nove arquivos modificados, dois novos e
índice limpo. A implementação usou um worktree isolado. O material anterior
da V2 permaneceu no checkout original.

## Escopo e recuperação

O Stage permite criar uma conversa em um projeto novo. O Main gera o UUID
do projeto a partir da ação explícita e liga a conversa ao projeto no
histórico. Novas conversas no projeto ativo herdam seu UUID. O nome só é
um rótulo. Selecionar outra conversa muda a referência do Main.

Ao criar uma nota, a pessoa escolhe Global, Projeto atual ou Conversa atual.
O Main resolve o escopo pela conversa ativa e rejeita operações de edição
ou remoção com ID fora do contexto visível. O Renderer seleciona a categoria
de escopo e informa a conversa que estava vendo para detectar troca de
contexto. Ele não informa o UUID do projeto nem injeta escopos nas notas.

A recuperação lexical filtra primeiro pelo escopo e pela expiração. Um
turno só pode receber notas globais, notas do seu projeto e notas de sua
conversa. Sem um contexto ativo legível, são elegíveis apenas as globais.
O opt-in e o limite de quatro notas, 100 registros e 500 caracteres por
nota continuam valendo. A memória permanece restrita ao chat local e
chega no turno de usuário como dados, sem autoridade de sistema ou de
permissão. Notas semelhantes de escopos distintos não se sobrescrevem.
Não há consolidação automática de conflitos nem escrita automática.

## Persistência e compatibilidade

O formato v1 sem escopo continua legível e suas notas são globais.
Sua identificação, conteúdo, metadados e expiração são preservados.
A primeira escrita de escopo restrito publica o formato v2 de forma
atômica. Escopos malformados ou inseridos em v1 fazem a leitura falhar
sem sobrescrita. Binários anteriores recusam v2 em vez de interpretar
notas privadas como globais. A exportação explícita com diálogo do Main
mantém o perfil inteiro e seus escopos. A limpeza confirmada abrange o
perfil inteiro. A lista do Stage apresenta as notas do contexto atual.

Conversas existentes seguem sem projeto. Uma nota ligada a uma conversa
ou projeto excluído perde sua rota de recuperação e continua no arquivo,
aparece no export e pode ser vista e removida uma a uma em “Notas sem
conversa”, com confirmação no Main. Se o histórico não puder ser lido,
nada é classificado como órfão. O escopo é uma fronteira de
contextualização do perfil, sem separação de contas do Windows.

## Evidência

A especificação Memory V2 e o conjunto anterior de 20 cenários não foram
localizados no checkout publicado. Os testes reutilizam o contrato e os
fixtures do Core e do Stage publicados.

- PASS automatizado. 11 testes focados de memória e histórico, 58 do Stage,
  build, typecheck, lint e checagem de diff.
- PASS Electron Windows. O gate `check-native-history.mjs` criou dois projetos
  e duas conversas no mesmo projeto, confirmou notas globais e verificou
  a ausência de notas do contexto anterior nas requisições ao serviço.
  Também confirmou reabertura, edição, expiração, exclusão e exportação v2.
- O serviço de chat foi HTTP local sintético. A persistência e o aplicativo
  foram reais. As respostas aos diálogos foram injetadas. Evidências em
  `J:/lia-evidence/memory-v21a/final-report.json` e
  `J:/lia-evidence/memory-v21a/final-memory-scopes.png`.

Arquivos. Contrato, persistência, recuperação e testes em `lia/core`.
Contexto e canais do Stage em `lia/stage/src/main` e `lia/stage/src/preload`.
Controles e traduções em `lia/stage/src/renderer` e `lia/stage/src/shared`.
Gate em `lia/desktop/scripts/check-native-history.mjs`.

O leitor Markdown externo é um incremento separado.

## Usar uma nota no próximo envio

Com **Usar minhas notas** ativo, escolha **Usar no próximo envio** em uma
nota de Memória. A mensagem mostra qual nota será usada com IA local.
**Retirar nota do envio** remove a seleção e devolve o foco ao campo da
mensagem. Quando a pessoa muda de conversa ou reinicia o Stage, a nota
continua no perfil e a seleção é descartada.

O Main confere o opt-in, a conversa ativa, o escopo, a revisão e a validade
da nota. Uma seleção indisponível impede o envio e mantém o rascunho. O turno
usa a nota escolhida em vez da busca por palavras. O texto entra como dado
no turno de usuário e não altera permissões. A rota é conferida após a
leitura e a expiração é testada no momento de cada requisição, inclusive
quando a ferramenta de relógio exige uma segunda chamada. A resposta só
pode ser lida por uma voz local, inclusive na leitura automática.

Com histórico ativado, a conversa volta após reiniciar. A nota não é
copiada para o texto gravado como mensagem do usuário. O modelo ainda
pode citá-la na resposta gravada. O par de mensagens fica fora do
contexto reaproveitado automaticamente. Notas elegíveis podem voltar pela
busca por palavras em um novo envio, conforme a preferência de memória.
O formato do arquivo e os escopos existentes foram preservados.

Validação do incremento:

- PASS automatizado. Oito testes de memória no Core e 92 do Stage,
  incluindo revisão no mesmo instante, expiração antes das requisições,
  remoção da rota durante a leitura e bloqueio da síntese remota.
  Typecheck, lint, build do Stage e checagem do diff passaram.
- PASS Electron Windows 43.4.1. O gate
  `node lia/desktop/scripts/check-native-memory-note.mjs`, depois do build,
  confirma seleção e remoção com foco, nota e histórico após reiniciar,
  envio explícito sem palavras em comum, bloqueio de leitura remota
  automática e manual, ausência de reaproveitamento do turno e recusa de
  uma seleção de outro projeto. O relatório registra três encerramentos
  com código zero e nenhum erro no Renderer.
- O gate usa um perfil descartável e um servidor HTTP local sintético.
  A qualidade da resposta de um modelo real, a síntese de áudio desse
  turno e a nova ação no Stage instalado ficam fora desse ensaio.

## Criar uma nota da conversa

**Criar nota** em uma mensagem sua ou da Lia abre uma revisão separada.
A nota começa no escopo **Conversa atual**. Também é possível escolher
**Projeto atual**, quando houver um projeto, ou **Global**. Se a mensagem
passar de 500 caracteres, o campo começa vazio e a íntegra pode ser aberta
no diálogo para copiar apenas o trecho desejado.

**Salvar nota** grava o texto final no armazenamento local de Memória
pelo fluxo autorizado existente. O Main verifica a conversa ativa e
resolve o escopo selecionado. Cancelar ou pressionar Esc descarta a
revisão e devolve o foco à ação que abriu o diálogo. A nota pode ser
criada com histórico e recuperação desligados. Salvar não altera essas
preferências. O rascunho de mensagem e o editor de Memória ficam separados.

- PASS Electron Windows 43.4.1. O gate
  `node lia/desktop/scripts/check-native-memory-note.mjs` confirmou
  abertura pelo teclado, foco, cancelamento, revisão de mensagem longa,
  persistência com histórico e recuperação desligados e retomada com
  somente o texto revisado em outro envio após reiniciar. A nota de projeto
  ficou indisponível ao mudar de projeto. O serviço HTTP foi sintético,
  com quatro saídas de aplicativo em zero e nenhum erro no Renderer.
- PASS automatizado. Oito testes de memória e quatro de histórico.
  Lint, typecheck, build do Stage e checagem do diff passaram.

## Retomada no Stage instalado

PASS Windows 11 x64. Pacote privado NSIS 0.0.1 da publicação `b4edac04`,
Electron 43.4.1, llama.cpp 12424 e Qwen3.5-9B-Q4_K_M em loopback. Duas
aberturas conferiram o executável, o mesmo ASAR e o perfil descartável.
O Stage restaurou histórico e o VRM Robô Pêndulo. Uma nota revisada
guardou o único código sintético usado no ensaio. Depois de reiniciar,
o Qwen devolveu o código na resposta à pergunta que omitia seu valor.
O Main recusou a mesma nota com o identificador da conversa de outro
projeto. As duas saídas foram zero, sem erros do Renderer. A
desinstalação removeu pasta, Stage, ASAR e registro da prévia. A conversa
do gate foi executada pelo Stage instalado aberto diretamente.

- Inicialização do modelo em 29,7 s. Primeira resposta em 15,0 s.
  Resposta da retomada em 3,8 s, com prefixo recente em cache no motor.
- RAM livre de 4.952 MiB antes para 301 MiB após carregar o modelo.
  Working set de 5.824 MiB do processo. É uma amostra de pressão de
  memória, sem comparação de backends ou medição de impacto em jogos.
- SHA-256 do instalador:
  `986fc9727d01514bb1a92ffa041d6a078feee6c3803a36d58faa3c7c45cf8339`.
  SHA-256 do ASAR:
  `278d9ef3fdf7e2c9808d065ee1880667ab1ea3ad46fa08529c16c47d2376418f`.

O [roteiro Windows](../../Tests/windows/README-completion.md) mostra como
repetir o gate. A variante no CI usa HTTP local sintético com o mesmo
binário instalado. O tempo observado não estabelece desempenho geral
para conversa, voz ou outros modelos. A evidência Windows, a configuração
do motor e as capturas ficam em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-memoria-instalada/`.

## Notas para retomar junto à mensagem

**Notas para retomar** aparece abaixo do campo da mensagem quando existem
notas válidas da conversa ou do projeto atual. Abra o painel para ler as
notas da mais recente à mais antiga e conferir o escopo. Notas globais
continuam disponíveis no painel Memória. Com o uso de memória desativado,
o atalho abre a preferência sem ativá-la e mantém os trechos recolhidos.

**Usar esta nota** volta ao campo de mensagem e mostra, no compositor, o
texto escolhido para a próxima requisição com IA local. Trocar de
conversa ou reiniciar descarta a seleção. O Main verifica a conversa
antes e depois da leitura. A interface também descarta respostas de um
contexto que já mudou. O armazenamento e a seleção explícita do próximo
envio usam os contratos de Memória existentes.

- PASS Electron Windows 43.4.1 com perfil descartável e HTTP sintético.
  `node lia/desktop/scripts/check-native-memory-note.mjs` confirmou teclado
  e foco, revisão do opt-in, identificação do escopo e seleção explícita.
  Voltou à conversa anterior do projeto e conferiu o histórico e a nota.
  Uma leitura foi pausada no Main durante a troca de projeto para
  verificar que o IPC recusa o retorno atrasado.
- PASS de 26 testes focados de memória, histórico e chat, build, lint,
  typecheck e checagem do diff. O teste específico do atalho não mede
  qualidade de texto gerado por um modelo real.

## Ponto de retomada do projeto

Em uma conversa de projeto, **Notas para retomar → Criar ponto de retomada**
abre um editor para registrar onde parou e qual é o próximo passo. Se a conversa
tem uma troca guardada, **Ver último pedido salvo** mostra o pedido como
referência para a revisão. O editor só guarda o texto escrito pela pessoa.

**Retomar projeto** reaparece junto ao compositor em qualquer conversa do
mesmo projeto, inclusive após reiniciar. A pessoa pode ler o ponto com o uso
da memória desativado. Com a preferência ligada, **Usar ponto no próximo
envio** seleciona o texto revisado para uma única mensagem à IA local.
O texto fica fora da busca automática. As notas comuns continuam seguindo
as preferências e os escopos já existentes.

O Main usa o armazenamento local de Memória, com um ponto por projeto.
Editar ou remover exige a revisão atual. A exportação e a limpeza gerais
incluem esses registros. Perfis v1 e v2 continuam legíveis. Ao guardar
um ponto, o arquivo passa a v3 para que versões antigas não o tratem como
nota comum. Antes de voltar a uma versão anterior, exporte ou copie o ponto
e remova os pontos restantes na versão atual para retornar ao formato v2.

[Gate Windows](../../Tests/windows/README-completion.md#ponto-de-retomada-do-projeto).

No Electron 43.4.1 em Windows, o Qwen 3.5 9B em llama.cpp recuperou
em 15,5 s um código que só existia no ponto escolhido depois de fechar
e reabrir o Stage. O ensaio usou um perfil descartável, com histórico
desligado. O gate independente com HTTP sintético verificou cancelamento,
edição, isolamento e ausência do ponto em envios comuns. Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-ponto-retomada`.

## Sugerir o próximo passo

Ao abrir **Retomar projeto**, escolha **Sugerir próximo passo** para usar o
ponto atual com a IA local. A revisão mostra o ponto utilizado e permite
editar a sugestão. **Inserir no rascunho** acrescenta o texto ao que você já
escreveu. A conversa continua após o envio explícito pelo compositor.

A sugestão usa apenas o ponto selecionado. A preferência de uso da memória
precisa estar ativa. O Main confere a revisão, a conversa e a rota local,
cancela ao trocar de conversa e descarta resultados obsoletos. A etapa de
sugestão fica fora do histórico e não disponibiliza ferramentas ao modelo.
Fechar a revisão cancela uma solicitação ainda em andamento.

No Electron 43.4.1 em Windows, o Qwen 3.5 9B local sugeriu comparar a
amostra identificada no ponto reaberto. A sugestão apareceu em 8,39 s.
O ensaio editou o texto, confirmou a inserção e verificou que o histórico
e o ponto original permaneceram iguais. Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-sugestao-retomada`.

[Gate Windows](../../Tests/windows/README-completion.md#sugerir-o-próximo-passo-do-projeto).

## Guardar o próximo passo

Na revisão da sugestão, **Guardar no projeto** salva o texto editado
localmente. **Substituir próximo passo** aparece quando já existe um passo
guardado, que pode ser conferido em **Ver ponto utilizado**. Guardar o
texto preserva o ponto original, o histórico e o rascunho. O envio e a
execução de uma ação continuam dependendo da pessoa.

**Retomar projeto** mostra onde você parou e o próximo passo em separado,
inclusive depois de fechar e reabrir o Stage. Em **Editar ponto de
retomada**, você pode escrever, ajustar ou apagar o passo sem pedir uma
nova sugestão. Deixar o campo vazio e guardar remove apenas o passo.
O Main exige a revisão atual para atualizar o ponto. A recuperação
automática continua excluindo o registro. **Usar ponto no próximo envio**
mostra e inclui ambos os textos, como dados sem autoridade para executar
ações, em uma mensagem explícita com a IA local.

O mesmo arquivo de Memória usa o formato v4 para um próximo passo
separado, v5 quando há [registro de busca](LIA-MEMORY-V2.1-B.md#buscar-notas-para-o-próximo-passo),
v6 quando há [passo concluído](#concluir-ou-reabrir-um-passo) ou v7 quando
há [histórico de passos](#avançar-e-consultar-o-histórico-de-passos).
Os formatos v1 a v3 continuam legíveis. Versões que
antecedem o v4 recusam esse arquivo. Para voltar ao formato v3, exporte
ou copie os passos que quer guardar e esvazie o campo em todos os projetos
na versão atual. Os pontos de retomada continuam no arquivo.

No Electron 43.4.1 em Windows, o Qwen 3.5 9B local gerou a sugestão em
7,38 s. Depois de reiniciar, o ensaio selecionou o ponto e o modelo
respondeu em 15,41 s com um código que só constava no próximo passo
revisado. O gate com HTTP sintético verificou cancelamento da substituição,
recusa de revisão antiga, foco, isolamento, envio único e remoção sem
perder o ponto. Os dois ensaios locais usaram o build de desenvolvimento
e perfis descartáveis. Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-guardar-proximo-passo`.

## Concluir ou reabrir um passo

Em **Retomar projeto**, **Concluir próximo passo** abre uma revisão com
o passo selecionado. A pessoa pode preencher **Resultado (opcional)**.
**Marcar como concluído** guarda a decisão, a data e o resultado, sem
alterar o ponto, a última busca, o rascunho ou o histórico. O card exibe
**Passo concluído** também depois de reabrir o Stage.

O resumo e o texto do resultado permanecem locais ao projeto. Em uma
mensagem com **Usar ponto no próximo envio**, a IA local recebe a
indicação de que o passo foi concluído. O texto do resultado fica fora
do contexto do modelo. A conclusão remove a busca dedicada desse passo.
**Reabrir próximo passo** pede confirmação antes de remover a data e
o resultado da conclusão. O passo e a última busca ficam guardados.
Use **Avançar para novo passo** para preservar a conclusão e seguir.
Editar um passo pendente descarta a última busca desse passo. Alterar
somente o ponto preserva o passo e seus dados.

A Memória usa o formato v6 quando há passos concluídos sem histórico
arquivado. As versões v1 a v5 continuam legíveis. Para voltar a uma
versão anterior, exporte ou copie os resultados que quer guardar e
reabra os passos concluídos na versão atual. Se houver histórico,
consulte também a volta do v7 abaixo. A exportação e a limpeza de
Memória incluem esses registros.

O Electron real no Windows confirmou revisão, cancelamento por teclado,
preservação do rascunho, isolamento entre projetos, ausência de chamadas
ao modelo ao marcar a conclusão, reabertura do Stage e retorno ao estado
pendente. Os arquivos e o servidor de chat eram fixtures locais.
[Roteiro e verificação](../../Tests/windows/README-completion.md#busca-markdown-pelo-chat).
Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-concluir-passo`.

## Avançar e consultar o histórico de passos

No ponto de retomada com um passo concluído, **Avançar para novo passo**
abre a revisão. **Guardar novo passo** arquiva o anterior com data,
resultado e última busca e inicia o novo como pendente. A gravação é
atômica e revalida o projeto e a revisão. O texto do ponto, o rascunho
e as conversas são preservados.

**Histórico de passos** mostra os registros mais recentes primeiro,
inclusive após reiniciar. Esses dados ficam no projeto e na exportação
de Memória. Selecionar o ponto para o chat usa apenas o ponto e o passo
atual. Para remover um item, a pessoa confirma no diálogo do Windows.
Remover o ponto ou apagar a Memória inclui seu histórico de passos.

São até 50 passos arquivados por projeto, dentro do limite do arquivo de
Memória. Ao atingir o limite, o aplicativo preserva os registros e recusa
a gravação. Depois de exportar o que deseja guardar, a pessoa pode remover
registros individualmente. O arquivo usa formato v7 com histórico e
sem passos planejados. Para voltar a uma versão que só lê até o v6,
exporte o histórico e remova seus registros na versão atual.

O gate no Electron Windows confirmou cancelamento pelo teclado, avanço
atômico, reabertura e consulta, preservação ao editar o passo ativo,
e confirmação das exclusões. O ensaio usa notas de teste, serviço HTTP
local sintético e respostas injetadas para conferir os diálogos nativos
de remoção. Avançar e consultar o histórico não acionaram a IA. [Roteiro
Windows](../../Tests/windows/README-completion.md#busca-markdown-pelo-chat).
Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-historico-de-passos`.

## Planejar uma sequência de passos

No editor do ponto de retomada, escreva o **Próximo passo**, abra
**Passos seguintes** e revise até cinco linhas, com 500 caracteres por
passo. Guardar o ponto salva a ordem neste perfil. Para reordenar os
passos futuros, edite as linhas e guarde novamente. Apagar as linhas
remove os passos seguintes ao confirmar a edição.

**Concluir próximo passo** registra o resultado na etapa atual. O
projeto continua nas pendências enquanto há trabalho na lista. Use
**Avançar para o passo planejado** e confirme o item apresentado. O
Stage arquiva a conclusão anterior e promove a primeira linha do plano
na mesma gravação. Ao terminar o último passo, o projeto sai das
pendências.

O plano segue o escopo do ponto e funciona com o uso de notas na IA
desativado. O envio explícito de um ponto ao chat inclui o passo atual.
Os passos seguintes ficam locais. A remoção do ponto também remove a
lista de passos seguintes. O armazenamento usa formato v8 enquanto
existir uma lista. A versão atual lê os formatos anteriores. Uma versão
sem suporte a v8 deixa o arquivo intacto e não o abre.

PASS no Electron Windows com perfil descartável e HTTP local
sintético. O gate criou três passos em inglês, registrou a primeira
conclusão, retomou em português e avançou mediante confirmação.
Verificou a recusa de um sexto passo, preservação de rascunho e foco,
histórico e zero requisições ao modelo durante o fluxo. [Roteiro
Windows](../../Tests/windows/README-completion.md#busca-markdown-pelo-chat).
Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-plano-de-projeto`.

### Sugerir uma sequência com IA local

Com **Usar minhas notas** ativado e uma conexão de IA local selecionada
no Launcher, abra o ponto de retomada que já tem um próximo passo e
escolha **Sugerir sequência**. A Lia pede de dois a cinco passos ao
modelo local. Abra **Ver ponto utilizado** para comparar com o ponto,
o passo atual e a lista já guardada, se houver.

O modelo recebe o texto do ponto, o passo atual e seu estado. Os passos
seguintes que já foram guardados, o resultado da conclusão, outras
notas, o histórico e o rascunho ficam fora do pedido. A sugestão chega
sem ferramentas e não executa nem salva os passos.

Revise as linhas e escolha guardar ou substituir os passos seguintes.
O passo atual e sua conclusão continuam como estavam. Fechar durante
a geração cancela a requisição. Mudar o projeto, o ponto ou a conexão
durante a geração invalida a resposta. Se o modelo não devolver uma lista
válida, a pessoa pode tentar novamente ou editar os passos no ponto.

O gate Windows com HTTP sintético verifica recusa sem autorização,
pedido restrito ao ponto ativo, cancelamento, validação da edição,
preservação do rascunho e recuperação após reiniciar. [Roteiro
Windows](../../Tests/windows/README-completion.md#busca-markdown-pelo-chat).
No Electron 43.4.1 em Windows, o Qwen 3.5 9B local sugeriu cinco passos
em 8,97 s em um ensaio com dados sintéticos. A sugestão foi editada e a
lista guardada reapareceu após reiniciar. O passo atual, o rascunho e
o histórico do chat foram preservados. O formato em lista substituiu
o JSON que o modelo havia devolvido malformado nos primeiros ensaios.
Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-sugestao-de-plano`.

## Retomar projetos pendentes

Em **Projetos com passos pendentes**, o Stage reúne os projetos com
conversa disponível e próximo passo pendente ou planejado. Os pontos atualizados
mais recentemente aparecem primeiro. **Retomar [projeto]** abre a
última conversa usada daquele projeto e posiciona o foco no ponto de
retomada. Para conversas anteriores ao registro de uso, a Lia escolhe
a mais recente pela ordem de criação. **Ver passo de [projeto]** abre
o ponto da conversa atual.

A troca usa a proteção de rascunho da conversa. Você pode cancelar a
troca ou guardar o rascunho antes de abrir outro projeto. A lista
continua disponível com o uso de notas na IA desativado e apresenta
nomes, sem enviar conteúdo ao modelo. Projetos sem passo pendente ou
planejado saem da lista. As notas, o histórico de passos e os resultados
só aparecem no ponto do projeto selecionado.

PASS no Electron Windows com perfil descartável. O gate confirmou
troca para a última conversa usada, cancelamento, recuperação de
rascunho, foco, desaparecimento do projeto concluído, tela vazia
após reiniciar e rótulos em pt-BR e en-US. A navegação fez zero
requisições ao modelo. [Roteiro Windows](../../Tests/windows/README-completion.md#busca-markdown-pelo-chat).
Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-projetos-pendentes`.

### Abrir a lista pela Presença

Selecione **Projetos pendentes** abaixo do avatar. O Stage volta ao
primeiro plano, abre a lista e foca seu título. Se houver um diálogo
aberto, a lista recebe o foco ao fechar o diálogo. A conversa e o
rascunho permanecem na sessão até a pessoa escolher um projeto.
**Voltar à conversa** continua exibindo o Stage sem abrir a lista.

A janela de Presença pede a abertura do painel por um canal sem
argumentos. O Main verifica a janela, o frame e a área do botão. A
lista e a escolha do projeto ficam no Stage, com a proteção de rascunho
já usada pelo seletor de conversas.

O gate de Presença no Electron Windows confirmou lista vazia, foco,
decisão pendente preservada, recusa de troca, abertura do projeto
escolhido e zero chamadas ao modelo durante a navegação. A faixa de
ações foi conferida em pt-BR e en-US. [Roteiro Windows](../../Tests/windows/README-completion.md#voltar-à-conversa-pela-presença).
As evidências ficam em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-projetos-pela-presenca`.

## Origem do contexto no chat

**Contexto enviado à IA** aparece junto à resposta quando a requisição
incluiu notas. O painel distingue notas recuperadas automaticamente,
notas escolhidas e pontos de retomada. O Main monta a lista a partir das
notas que couberam no contexto enviado. A indicação descreve o envio.
A contribuição de cada fonte à resposta depende do modelo.

**Ver fonte** consulta a Memória do contexto ativo e abre a nota na
revisão indicada. Quando essa revisão já mudou ou foi removida, o painel
informa que a versão original está indisponível. Com o histórico ativo,
o Stage guarda tipo, escopo, ID e revisão da nota junto à resposta.
Apagar a resposta também remove suas referências. A pessoa pode ler
novamente o texto da nota pela Memória enquanto a revisão existir.

O gate de histórico no Electron Windows usa HTTP local sintético para
comparar as origens da interface com o contexto recebido pelo servidor.
Também confere reabertura, foco da nota e recusa de uma revisão substituída
depois que a interface carregou. [Roteiros Windows](../../Tests/windows/README-completion.md#origem-do-contexto-enviado).

Em um ensaio separado no Electron 43.4.1, o Qwen 3.5 9B local respondeu
com o código de um ponto de retomada em 14,9 s. Após reiniciar o Stage, a
referência permaneceu junto à resposta e abriu o ponto na Memória. O
arquivo de histórico guardou a resposta e os metadados de sua fonte.
Evidências em `J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-origem-contexto`.

## Voz pelo teclado

Na janela do Stage, **Ctrl+Shift+M** inicia a gravação. Pressione novamente
para parar e transcrever. **Esc** descarta a gravação ou a transcrição em
curso e devolve o foco à mensagem. O texto que já estava no rascunho
permanece disponível.

Ao terminar a transcrição, o Stage devolve o foco ao campo Mensagem.
Revise o texto e pressione **Ctrl+Enter** nesse campo para enviar.
Enter mantém a quebra de linha. Durante a captura e a transcrição, o
envio fica indisponível. Durante o envio, aguarde a resposta antes de
gravar novamente. Os atalhos usam o microfone selecionado e o mesmo
fluxo de consentimento dos botões.

[Gates Windows](../../Tests/windows/README-completion.md#voz-pelo-teclado).

No Electron 43.4.1 em Windows, o ensaio com WAV sintético no microfone
virtual usou Whisper CPU, Qwen 3.5 9B local e Kokoro CPU com saída
silenciada. O rascunho ficou disponível em 1,86 s após parar, a resposta
chegou em 3,35 s após enviar e o player começou em 16,90 s após pedir
a leitura. O teste confirmou interrupção da fala, cancelamento com
rascunho preservado e continuidade no teclado. Na primeira execução o
Qwen repetiu parte do identificador. A segunda usou um pedido explícito
de cópia literal e passou com o mesmo critério de resposta exata.

Os registros das duas execuções ficam em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-voz-teclado`.

## Retomada por voz

PASS Windows 11 x64 no Stage de desenvolvimento em `a767020b` com
Electron 43.4.1, whisper.cpp 1.8.4 com `ggml-tiny` multilíngue em CPU,
Qwen 3.5 9B em llama.cpp 12424 e Kokoro local em CPU. O perfil
descartável reabriu com o histórico e o Robô Pêndulo. O operador de
teste selecionou a nota pelo atalho novo. O microfone virtual do Chromium
capturou a pergunta sintética em pt-BR e liberou a trilha ao transcrever.

A transcrição saiu com um artigo a mais e a palavra Neblina partida em
duas linhas. O roteiro verificou o conteúdo reconhecido e corrigiu
o rascunho de forma explícita antes de enviar. O Qwen devolveu o código
da nota, e a leitura sob demanda gerou um WAV PCM mono de 24 kHz
com 17,51 s, decodificável e com amostras não silenciosas.
O player avançou com saída silenciada e parou ao receber o comando.
O Main recusou a nota em outro projeto. Duas saídas com código zero,
nenhum erro do Renderer e os servidores do ensaio foram encerrados.

| Etapa | Tempo |
| --- | ---: |
| Parar gravação até o rascunho do Whisper | 0,83 s |
| Enviar com a nota até a resposta do Qwen | 5,85 s |
| Clicar em Ouvir resposta até a reprodução | 23,59 s |

Havia 6.922 MiB de RAM livre antes da inicialização e 884 MiB após
subir Qwen e Whisper. Uma amostra durante a síntese registrou 54 MiB
livres. A latência do Kokoro e a pressão de memória limitam a
experiência observada. Houve uma tentativa que parou no avatar antes
da primeira requisição e outra que capturou a divergência da
transcrição. A última execução passou com seleção pelo controle normal
de arquivo e revisão explícita do rascunho.

Esta execução usou entrada virtual e reprodução silenciada. Hardware
físico, inteligibilidade audível, uso prolongado e a cadeia de voz
no pacote instalado ainda não foram avaliados neste ensaio. A regressão
sintética de memória também passou separadamente. O
[roteiro Windows](../../Tests/windows/README-completion.md#retomada-por-voz-com-serviços-locais)
lista os pré-requisitos. Ambiente, captura, WAV e logs em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-retomada-voz/`.

## Tempo até o início da fala

A leitura do Stage com Kokoro pode apresentar duas partes de uma
resposta. O Stage procura um limite de frase entre 35% e 65% do texto
e usa o mais próximo do meio. Respostas curtas ou sem esse limite
seguem na leitura integral. A resposta escrita, o histórico, os
motores e o fluxo de autorização de voz remota mantêm seus contratos.

O Stage prepara o restante enquanto o primeiro trecho toca. Antes
de trocar a fonte do player, o Main reconfirma a preferência de
voz. Uma troca de provedor, opt-out, parada, encerramento ou nova
resposta invalida o trecho preparado que ainda não começou.

PASS Electron 43.4.1 no Windows com Kokoro CPU e a voz Dora instalada.
A mesma resposta de um serviço HTTP local sintético foi lida em duas
aberturas independentes, com a saída silenciada.

| Medição | Integral | Duas partes |
| --- | ---: | ---: |
| Tempo até começar a tocar | 13,17 s | 8,30 s |
| Pausa entre partes | — | 0,42 s |
| Duração das fontes de áudio | 10,60 s | 5,46 s + 5,08 s |

O gate confirma o texto integral na conversa, o início dos dois
trechos, a parada e o cancelamento. Houve dois encerramentos com
código zero e nenhum erro no Renderer. A execução preliminar
usava só a primeira frase e gerou uma pausa de cerca de oito segundos.
O corte mais equilibrado foi escolhido para reduzir a espera entre
os trechos. Os números representam uma única comparação local.
Aceite audível e execução do modo com Kokoro no Stage instalado
seguem pendentes.

Testes locais de cancelamento, troca de provedor e privacidade
passaram, assim como a suíte completa do Stage, lint, typecheck e build.
O [roteiro Windows](../../Tests/windows/README-completion.md#tempo-até-o-início-da-fala-local)
mostra o comando. Evidência local em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-primeira-fala/`.

## Gravar enquanto a Lia fala

**Gravar mensagem** toma o turno quando o Main autoriza preparar o
microfone. O Stage retira a fonte do player antes de pedir a entrada de
áudio e invalida a síntese ou a continuação anterior. O Main suspende
novos pedidos de voz durante captura e transcrição. A liberação do motor
de fala acontece em paralelo à abertura do microfone. Uma leitura pedida
logo depois pode aguardar essa liberação e fica cancelável.

O cancelamento de uma transcrição libera as trilhas e espera o Main
encerrar a solicitação antes de oferecer nova gravação. A reserva de
microfone que ainda não foi consumida expira no prazo existente. Uma
captura autorizada permanece protegida além desse prazo. Depois de
transcrever, cancelar ou falhar, o usuário pode solicitar a leitura
novamente. O áudio anterior não recomeça sozinho. As permissões de
origem e o consentimento para STT remoto continuam exigidos.

PASS no Electron 43.4.1 no Windows com Kokoro CPU e microfone virtual.
Antes da correção, o Player chegou à chamada de captura ativo e com
fonte de áudio. No gate final, chegou pausado, oculto e sem fonte.
O ensaio também confirmou síntese interrompida, rascunho preservado,
trilhas encerradas, rearme imediato após cancelar STT pendente e
recuperação após recusa simulada de dispositivo. O relógio do Main foi
ajustado no ensaio para verificar separadamente expiração da reserva e
proteção de captura já autorizada. A janela saiu com código zero,
sem erros de Renderer. Chat e STT foram HTTP sintético em loopback.
Microfone físico, áudio audível e esse fluxo no Stage instalado ficaram
fora deste ensaio. O [gate instalado](#continuidade-por-voz-no-stage-instalado)
cobre a gravação durante a leitura de uma resposta com memória.

Passaram 96 testes do Stage, lint, typecheck, build e checagem do diff.
Comando e pré-requisitos no [roteiro Windows](../../Tests/windows/README-completion.md#tempo-até-o-início-da-fala-local).
Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-gravacao-interrompe-fala/`.

## Continuidade por voz no Stage instalado

PASS no Windows 11 com o NSIS privado 0.0.1 da `main` em `eb6ac3d1`
e Electron 43.4.1. O Stage abriu duas vezes no perfil descartável e
conferiu o executável e o SHA-256 do ASAR em ambas. Foram restaurados
histórico e Robô Pêndulo. A pessoa de teste selecionou a nota revisada
do projeto e capturou a pergunta em pt-BR com o microfone virtual.
Whisper.cpp 1.8.4 com `ggml-tiny` transcreveu em CPU. O roteiro revisou
o rascunho e o Qwen3.5-9B-Q4_K_M em llama.cpp 12424 recuperou o código
da nota.

Kokoro CPU com Dora gerou um WAV mono de 11,14 s, decodificável e com
amostras não silenciosas. A reprodução avançou com a saída silenciada.
Ao gravar sobre a fala ativa, o player chegou à abertura do microfone
pausado, oculto e sem fonte antes do término natural. O cancelamento
encerrou a trilha, preservou o rascunho e manteve o áudio anterior
parado. Após enviar o rascunho, a conversa recebeu uma nova resposta
do Qwen. Em outro projeto, o Main recusou a nota.

| Etapa | Tempo observado |
| --- | ---: |
| Parar a gravação até o rascunho do Whisper | 1,33 s |
| Enviar com a nota até a resposta do Qwen | 8,35 s |
| Pedir a leitura até a reprodução do Kokoro | 16,09 s |

Na primeira tentativa, o roteiro tentou mudar de projeto com rascunho
pendente e a confirmação de descarte bloqueou a troca. O roteiro final
envia o rascunho antes de mudar de projeto. A aplicação permaneceu a
mesma nas duas tentativas.

O Stage saiu duas vezes com código zero e nenhum erro de Renderer.
O NSIS confirmou os avisos de licença, a identidade do executável e a
desinstalação com remoção do ASAR. Os servidores de teste escutaram
somente em loopback e foram encerrados. A RAM livre caiu de 6.748 para
1.079 MiB ao carregar Qwen e Whisper. O ensaio usou um WAV sintético,
microfone virtual e reprodução silenciada. Microfone físico, escuta
humana, carga prolongada e avanço em duas partes com Kokoro no Stage
instalado seguem pendentes.

Seguir o [roteiro Windows](../../Tests/windows/README-completion.md#retomada-por-voz-com-serviços-locais).
Instalador SHA-256 `D106CC53BF823EFF47694F796E4865F358FB4AACE68BC2B2A2E3FBB3868C0F13`.
Relatórios, capturas, WAV e logs locais em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-continuidade-instalada/run-b6736805/`.

## Início mais cedo com três trechos

Para respostas de pelo menos 180 caracteres, o Stage procura dois
limites de frase que deixem três trechos de tamanho próximo. Só usa
três quando o primeiro fica menor que o da divisão em duas partes.
Os demais textos mantêm a leitura integral ou em duas partes. A
regra vale para a leitura local pelo Kokoro. Cada continuação precisa
de autorização do Main antes de tocar, inclusive após uma troca de
preferência. O texto integral fica no chat.

O gate de leitura completa também encontrou uma falha de repetição.
Parar o áudio e pedir a leitura imediatamente podia deixar a nova
solicitação disputar com a síntese anterior ainda encerrando. O Stage
usa a mesma espera de cancelamento para Parar, trocar a resposta e
gravar. Solicitar o microfone continua imediato. O gate verifica o
início da nova reprodução após Parar e testa o cancelamento durante
a preparação em seguida.

PASS no Electron 43.4.1 em desenvolvimento no Windows 11 com Kokoro CPU
e Dora. Chat sintético em loopback, mesmo texto e saída silenciada.
Cada trecho avançou até o fim uma vez, com fonte própria. A duração
total dos trechos ficou a menos de um segundo da síntese integral.
O texto integral continuou disponível no chat.

| Leitura | Início | Intervalos entre trechos |
| --- | ---: | --- |
| Integral no candidato | 16,31 s | — |
| Dois trechos na base `f060ce82` | 7,74 s | 4,10 s |
| Três trechos no candidato | 5,51 s | 1,96 s e 0,05 s |

As execuções exploratórias do candidato começaram em 5,81 s, 6,28 s
e 7,29 s. A de 6,28 s falhou na tentativa de repetir após Parar,
antes da correção. Esta comparação usa um único texto e preserva a
variação observada entre execuções. A regressão de áudio durante
gravação também passou no Electron com microfone virtual e transcrição
sintética, incluindo cancelamento e rearme.

O NSIS privado do candidato também passou no fluxo de memória, voz
e gravação com Qwen, Whisper e Kokoro locais. A leitura começou após
12,97 s com a resposta gerada nesse ensaio. O texto do modelo varia
entre ensaios. A comparação de latência da tabela usa somente o texto
fixo. A sequência completa de três trechos foi medida no Stage de
desenvolvimento. No instalado, a gravação interrompeu a leitura e a
conversa prosseguiu. Microfone físico e escuta humana seguem pendentes.

[Roteiro Windows](../../Tests/windows/README-completion.md#tempo-até-o-início-da-fala-local).
Evidências locais em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-fala-em-tres-trechos/`.

## Guardar e retomar um rascunho

**Guardar rascunho** salva uma cópia do texto atual no perfil local
do Stage. Há uma cópia por conversa e ela continua disponível após
fechar a janela. **Retomar rascunho** a recoloca no compositor e
devolve o foco à mensagem, que pode ser revisada antes de enviar.
Substituir texto em edição, sobrescrever a cópia e apagá-la têm
confirmações próprias.

A gravação é explícita e funciona com **Guardar histórico** desligado.
A cópia permanece até ser substituída ou apagada. Excluir a conversa
também exclui o rascunho. O arquivo local usa a mesma escrita atômica
do histórico. Só o texto é guardado. Anexos, notas selecionadas e
permissões de um turno exigem uma nova escolha. A cópia fica fora da
recuperação de memória e do contexto do modelo. O compositor continua
exigindo **Enviar**.

PASS no Electron Windows com perfil descartável e um servidor HTTP
sintético. O gate confirmou reinício com histórico desligado, descarte
de edição que ficou apenas na tela, retorno de foco, cancelamento,
substituição e exclusão persistente. Uma nova requisição na mesma
conversa e outra em um projeto distinto ficaram livres do rascunho.
O IPC recusou leitura e escrita para a conversa inativa. O teste
provocou o evento real de encerramento e reteve a saída final para
verificar a recusa de uma escrita tardia. Exercitou também as ações em
inglês. O roteiro usou o Stage de desenvolvimento e respondeu às
confirmações. [Roteiro Windows](../../Tests/windows/README-completion.md#rascunho-local)
