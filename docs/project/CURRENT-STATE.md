# LIA — Estado operacional atual (living state)

## 0. Estado agora

- **Direção documental da memória e State Tree (16/12/2026, PROPOSED).** [Evolução de memória](../architecture/LIA-MEMORY-EVOLUTION.md) e [State Tree](../architecture/LIA-STATE-TREE.md) detalham os próximos contratos da Lia e complementam a arquitetura cognitiva e especificação geral. Pino inspecionado `0e1a3bf0`; candidato Windows local a reconciliar. Autonomia contextual com controles opcionais, personalidade útil e memória robusta são direção, não capacidades novas aprovadas. Nenhum código, build ou gate de produto executado neste incremento documental. Implemente por fatias após review, sem desviar Forge/Avatar/Hub.

- **CI/CD local-first (candidato).** `AGENTS.md`, Alethe e `lia-agent-orchestration` passam a apontar para a [política do Lia Agent Hub](https://github.com/BloomRX/Lia-AgentHub/blob/5cc4064e136f4437170054f71d840dd9996958c1/docs/operations/LOCAL-FIRST-CI-CD.md) (revisão `5cc4064`, PR #11 em revisão). O workflow nativo cancela o run anterior da mesma PR; jobs e checks não mudaram. Repositório público: continua nos runners padrão do GitHub; nenhum runner próprio.

- **O avatar pode voltar sozinho.** A cada reinício eram dois passos para ter a Presença de volta (abrir a seção Avatar e clicar em mostrar). Há agora a opção “Mostrar o avatar lembrado ao abrir a conversa”, desligada por padrão, guardada neste perfil e desmarcada ao esquecer o avatar. A prévia só é montada se a seção for aberta; uma falha não afeta o chat. Verificado com o gate nativo de presença no Electron deste computador, ligando, reiniciando, desligando e reiniciando.

- **A conversa pode sair do aplicativo.** Havia limpar e importar, sem exportar. Histórico da conversa agora tem “Exportar conversa”: o processo principal abre o diálogo e grava um arquivo de texto novo com as mensagens guardadas da conversa ativa (até 24 trocas), sem conexão, rascunho ou identificadores. O arquivo não é protegido, e a tela diz isso; um arquivo existente não é sobrescrito. Verificado com teste do Stage e com o gate nativo de histórico no Electron deste computador.

- **Telas a partir dos concepts originais — CANDIDATAS, sem aceite.** Direção artística da D02 aprovada como base; aceite da implementação pendente. Na branch `claude/d02-concept-direto`: sistema visual compartilhado aplicado a IA & Recursos, Início, Voz, Diagnósticos e Configuração. Vitest 360 (2 ignorados), navegador 55 e roteiros no Electron Windows passaram. A revisão independente reprovou a Voz (6,5); após as correções, o mesmo revisor deu 7,8 e a considerou aceitável como candidata, com ressalvas de composição. Ver `docs/design/CONCEPT-TELAS.md`.

- **D02 (IA & Recursos), piloto a partir do concept original — CANDIDATA, sem aceite.** Na branch `claude/d02-concept-direto`, partindo de `bf73ef77`: visão geral nova com Cérebro, Percepção, Voz e Ferramentas; ferramentas aparecem como "Ainda não disponível", sem controle. Com modelo salvo, a configuração abre por **Configurar**. Passaram no Electron Windows (100%, 125% e 150%, serviço sintético), 360 testes de unidade (2 ignorados) e 55 no navegador. Não integrada à `main`; aguarda avaliação visual do proprietário. [Comparativos, limites e divergências](../design/D02-PILOTO.md)

- **Notas de conversas excluídas voltam a ter dono.** Uma nota ou ponto de retomada preso a uma conversa ou projeto excluído sumia da tela, continuava no arquivo contando no limite de 100 e só saía apagando todas. Agora Memória mostra “Notas sem conversa”, com o texto e um botão para remover uma de cada vez, confirmado no processo principal; o aviso de exclusão da conversa conta isso. A Lia continua sem usar essas notas. Sem histórico legível, nada é listado nem removido. Verificado com testes do core e do Stage e com o gate nativo de histórico no Electron deste computador.

- **Dois tropeços do primeiro uso.** Uma preparação da voz local interrompida antes de o `pip` entrar no ambiente deixava a voz sem instalar para sempre; agora o ambiente sem `pip` é recriado quando há um Python compatível. Reproduzido e conferido com Python 3.11 real, com a rede do `pip` bloqueada de propósito; a instalação completa até o fim não foi refeita. Uma chave colada com espaço ou tab em IA ou Configurações era recusada sem a pessoa ver o motivo; as duas telas passam a retirar esses espaços, como a tela de Voz já fazia. A tela de IA foi conferida em um navegador com API simulada, que falhava sem a correção.

- **O histórico guarda a resposta longa inteira.** A tela mostrava tudo, mas só os primeiros 8.000 caracteres eram gravados, e o fim sumia ao trocar de conversa ou reabrir. Agora são até 32.000: o começo continua no campo de sempre, que volta ao modelo como contexto, e o restante vai num campo opcional. Uma versão anterior lê o arquivo, grava nele e preserva o restante; apagar a mensagem remove as duas partes. Um ensaio no Electron Windows com serviço local sintético reabriu uma resposta de 20.022 caracteres inteira, e o gate `check-native-history.mjs` passou. Acima de 32.000 o final ainda não é gravado, e a importação do formato legado continua cortando em 8.000.

- **Respostas demoradas deixam de ser cortadas.** A conversa não usa streaming e desistia aos 30 s, o padrão do runtime; um modelo local lento ou uma resposta longa falhava, e tentar de novo falhava igual. O Stage passa a esperar 300 s com IA local, também nas sugestões de projeto, e 120 s com serviço remoto; Cancelar continua valendo. O teste com relógio simulado falhava no código anterior. Com `fetch` real e um servidor local que respondeu aos 45 s, a resposta chegou. Um modelo real lento não foi medido.

- **A voz deixa de receber a formatação das respostas.** A síntese recebia o texto como o modelo o escreveu, com asteriscos, cerquilhas, crases, marcadores de lista, barras de tabela e endereços de link. Agora a marcação e os emojis saem antes de o texto ir para o motor local, o AllTalk ou o serviço remoto; as palavras, o código e os números ficam, e a conversa na tela não muda. Uma revisão independente achou texto legítimo sendo alterado (potência `2**10`, `__init__.py`, `- 5 graus`, valor absoluto, palavras coladas ao emoji); na dúvida o texto agora fica como veio. Passaram 134 testes do Stage, typecheck, lint e o gate `check-native-speech.mjs` no Electron Windows, com resposta em negrito e código e serviço HTTPS sintético. Com o Kokoro instalado neste PC (voz pf_dora, pt-BR), `**Claro!** Vamos lá.` durava 3,39 s porque os asteriscos eram falados, contra 1,13 s sem eles; um link era soletrado (2,94 s contra 0,92 s); títulos e listas não mudavam nesse motor. Um emoji de sorriso virava “rosto sorridente com olhos sorridentes” (2,88 s contra 0,81 s). O áudio não foi ouvido, e carinhas feitas de caracteres, como (╯°□°)╯, continuam indo para a síntese.

- **Duas gravações no cofre deixam de se perder.** Quem esperava a vez desistia em 5 s, embora quem grava possa levar até duas aberturas lentas do PowerShell (15 s cada); a segunda gravação falhava. A espera do cofre passou a 35 s, e a da configuração do produto continua em 5 s. O primeiro teste dessa espera segurava o lock global por 6 s e fazia outros testes estourarem o limite no CI, em paralelo. Foi trocado por um que simula o relógio: falha com o limite antigo, passa agora e confere a recusa depois de 35 s. Passaram os 439 testes do runtime (três execuções) e o typecheck. A demora real do PowerShell não foi reproduzida junto, e um PowerShell travado pode segurar o salvamento por até 35 s antes da recusa.

- **Voz local diz quando falta um componente no computador.** Sem um interpretador compatível, o cartão da voz dizia só "Tente novamente", que não adiantava. Agora diz que falta um componente, que a Lia ainda não o instala e que a conversa por texto não depende da voz, em pt-BR e en-US, no botão e no preparo automático. O cartão continua sem jargão; o que falta (Python 3.10–3.13) aparece só em Diagnósticos. Passaram typecheck, lint, 356 testes de unidade do Launcher (2 ignorados) e 44 no navegador com respostas simuladas. Não conferido no Electron nem em um computador sem Python. Pendente de decisão: a Lia baixar esse componente sozinha no primeiro uso.

- **Retomada do microfone escolhido no Stage.** Em revisão na branch `codex/desktop-retomada-cotidiana`, o Stage recupera a escolha explícita de microfone no mesmo perfil. Se o dispositivo sumir, a escolha permanece e a captura não muda silenciosamente para o padrão. O Electron 43.4.1 Windows confirmou antes e depois com inventário sintético. O ensaio integrado também confirmou conversa, nota autorizada e Robô Pêndulo restaurados, com Qwen, Whisper e Kokoro locais, microfone virtual e saída silenciada. O aceite físico segue pendente. [Roteiro e evidências](../../Tests/windows/README-completion.md#retomada-com-microfone-fisico)

- **Voz local confere o espaço em disco.** Antes de baixar, o instalador exige 500 MB livres para uma instalação do zero, ou retomada de uma tentativa que parou antes de terminar os pacotes, ou atualização de versão dos pacotes (a árvore instalada neste PC mede 252 MB; o resto é margem escolhida para downloads e temporários) ou o dobro do modelo quando só ele falta. Sem espaço, nada é executado nem baixado, e o cartão da voz diz quanto há e quanto falta, em pt-BR e en-US, no botão e no preparo automático. Se o sistema não informar o espaço livre, a instalação segue. Passaram os testes do runtime e do desktop, o teste de navegador do cartão e uma leitura de `statfs` no Electron 43.4.1 conferida com o Windows. Não foi executada uma instalação real com o disco cheio.

- **Diagnósticos diz quando uma leitura falha.** Se as marcas de inicialização ou o contrato com o stage não pudessem ser lidos, a tela mostrava "nenhuma marca registrada" e um quadro vazio, e a primeira falha impedia a leitura seguinte. Cada parte agora tem carregando, erro e "Tentar de novo" próprios, em português e inglês. Saiu também a leitura do estado do runtime, que a tela fazia e não mostrava. Testes no navegador com respostas simuladas; a falha não foi provocada no Electron.

- **Salvar as Configurações não apaga mais o modelo da voz.** A gravação substitui o alvo de voz inteiro, e a tela reenviava serviço e voz sem o modelo, que ela não mostra: trocar só o idioma deixava a voz remota sem modelo, e o Stage passava a recusar a síntese. Agora a voz só é enviada quando a pessoa a altera, e o modelo é mantido quando o serviço é o mesmo. Testes no navegador cobrem os três casos; os dois do modelo falham com a gravação anterior. Não conferido no Electron nem com serviço de voz real.

- **Cartão ativo deixa de ser texto livre.** Nas Configurações, qualquer texto que não fosse a Lia padrão ou o identificador de um cartão importado fazia toda conversa ser recusada, com uma mensagem sobre IA local. O campo virou uma lista: Lia (padrão), o cartão importado quando houver e, se um valor inválido já estiver salvo, ele mesmo, marcado como não reconhecido e com a orientação. Nada muda sem salvar; importar e editar continuam na seção Personalidade da conversa. Testes no navegador cobrem os três casos. Não conferido no Electron, e a recusa da conversa vem da leitura de `resolveRoute`.

- **Subtítulo da Home em inglês.** O texto abaixo do nome da Lia ficava em português com o Launcher em inglês. A varredura de idioma não o acusava porque procurava acentos e uma lista de palavras; a lista cresceu e passou a falhar com o texto antigo antes da correção. Conferido no navegador de teste, sem Electron.

- **Só idiomas com tradução.** As Configurações deixaram de oferecer Español: a interface caía em português e a preferência seguia para a voz local, que podia ler respostas em português com pronúncia espanhola. Quem já tinha `es` salvo vê o valor marcado como sem tradução, com a orientação de escolher Português ou English; nada muda sem salvar. Testes no navegador cobrem as opções, o aviso e a preservação do valor. O aviso não foi conferido no Electron, e o efeito na pronúncia vem da leitura do código, sem audição.

- **Esc para o áudio.** No Stage, Esc faz o mesmo que **Parar áudio**, inclusive durante o preparo da síntese. Durante a gravação, Esc continua cancelando a gravação, e com um diálogo aberto não interfere. O gate `check-native-speech.mjs` no Electron Windows, com HTTPS sintético e reprodução silenciada, conferiu a parada pelo teclado e falha sem o atalho; o gate de transcrição conferiu o cancelamento da gravação.

- **Colar ou arrastar imagem na conversa.** No Stage, Ctrl + V no campo Mensagem, ou soltar um arquivo de imagem nele, anexa pelo mesmo caminho do botão **Anexar imagem**: mesmos formatos e limite, nada é enviado sem a ação de envio. Quando há texto copiado junto, cola o texto. O gate `check-native-vision.mjs` no Electron Windows conferiu o evento de colagem, o arraste de um arquivo pelo Chromium, o anexo, o envio explícito ao modelo de visão sintético e a colagem de texto. A área de transferência real do Windows só é exercitada no CI, e o arraste a partir do Explorador não foi feito à mão.

- **Cofre tolera a primeira abertura lenta do PowerShell.** A escrita privada e o DPAPI desistiam em 5 s. No CI, a primeira abertura já levou 8 s e a escrita foi interrompida antes de começar; no primeiro uso, isso faria o salvamento de uma chave falhar. O limite passou a 15 s, sem mudar a DACL nem o formato do cofre. Com um atraso artificial de 6 s no Windows, o limite antigo falhou nos dois caminhos e o novo passou; sem atraso, o gate de escrita privada, 430 testes do runtime e o typecheck passaram. Pendente: um PowerShell travado agora segura o salvamento por até 15 s. A espera dos outros processos foi ajustada depois (item acima sobre duas gravações).

- **Aviso quando a voz não é ouvida.** Durante a gravação, se nada parecido com fala aparecer em 5 s, o Stage diz **Ainda não ouvi sua voz. Confira o microfone escolhido.** e continua gravando; o aviso some quando a fala aparece. Vale com ou sem a parada automática, em pt-BR e en-US. O gate `check-native-speech-end.mjs` no Electron Windows conferiu o aviso com microfone sintético silencioso e a ausência dele quando havia fala. Pendente: microfone real e fala muito baixa, que pode receber o aviso.

- **Gravação que para sozinha.** No Stage, a opção **Parar sozinho quando eu terminar de falar** (desligada por padrão) encerra a gravação depois de 1,8 s de silêncio que venha depois de fala, e a transcrição vai para o rascunho, sem enviar nada. Sem fala percebida, valem o botão e o limite de 60 s. A detecção mede só o volume do microfone, na própria janela, em pt-BR e en-US. O gate `check-native-speech-end.mjs` no Electron Windows usou WAVs sintéticos como microfone: parou sozinha com a fala sintética, continuou com a opção desligada e com silêncio, e a escolha voltou ligada após reabrir. Passaram 125 testes do Stage, typecheck, lint e o gate de transcrição local. Com fala gravada (`jfk.wav`, 11 s e pausas de 1 s, completada com silêncio) e Whisper CPU local, `check-native-whisper-cpu.mjs --auto-stop` parou em 12,8 s com o texto inteiro. Um som constante forte conta como fala e adia a parada. Pendente: microfone real, ambiente ruidoso e fala baixa.

- **Controles da Presença mostram o que está ligado.** Pausar movimento, fixar no lugar, ocultar ao passar o mouse, ocultar em tela cheia e o novo **Manter à frente das janelas** usam `aria-pressed`, com marca e borda quando ligados. Os rótulos que diziam "ou" e "alternar" passaram a nomear o estado, em pt-BR e en-US. O gate `check-native-presence.mjs` no Electron Windows conferiu os estados, a troca de nível da janela e a gravação. Passaram 119 testes do Stage, typecheck e lint. O leitor de tela não foi testado.

- **Tamanho do avatar no desktop.** O Stage oferece 75%, 100%, 125% e 150% para a Presença. A janela muda de tamanho onde está, sem voltar à posição inicial, e a escolha fica na configuração do produto. O gate `check-native-presence.mjs` no Electron Windows, com VRM sintético, conferiu as dimensões, os botões alinhados e sem corte, a gravação e o retorno em 125% depois de reiniciar. Passaram 173 testes do core, 119 do Stage, typecheck e lint. Não foi visto com um VRM real nem em monitor com escala fracionária, e 50% (aceito pela configuração) não é oferecido.

- **Primeiro uso em inglês.** A escolha "Como você quer começar?" da Home agora acompanha o idioma. A lacuna passou pela varredura anterior porque o teste simulava a configuração já concluída; uma varredura no Electron Windows real, em inglês e com perfil novo, a encontrou. Teste no navegador cobre os dois idiomas com a configuração pendente.

- **Launcher em inglês.** Com a interface em inglês, as páginas Voz, IA & Recursos e Diagnósticos, o indicador de IA da Home, os textos do catálogo de provedores e os diálogos nativos de voz agora aparecem em inglês. O aviso de voz importada deixa de ser apagado pela recarga da lista, e os códigos de recusa viram frases em pt-BR ou en-US. Testes no navegador varrem Home, IA & Recursos, Voz, Diagnósticos e Configurações atrás de texto em português; os gates Electron de consentimento de STT local e AllTalk (serviços sintéticos, em pt-BR) passaram. **Limites:** mensagens de erro vindas do processo principal ainda podem aparecer em português (a nota em Configurações diz isso), e os diálogos nativos em inglês não foram abertos no Windows.

- **Botões da Presença acompanham o idioma.** Com a Presença aberta, os dois botões abaixo do avatar trocam de idioma quando o ponteiro chega ou a janela reaparece, sem recarregar. O rótulo acessível do catálogo do Hub ganhou o inglês que faltava, e um teste varre o Stage para recusar texto marcado para tradução sem inglês. Passaram 119 testes do Stage, o typecheck, o lint e o gate `check-native-presence.mjs` no Electron Windows, com o ponteiro enviado pela automação.

- **Idioma trocado com a conversa aberta.** Ao voltar à janela, o Stage compara o idioma do produto com o que carregou e mostra um aviso no idioma novo, pedindo para fechar e abrir a conversa. Nada é recarregado, então o rascunho fica. Passaram 117 testes do Stage, o typecheck e o gate `check-native-history.mjs` no Electron Windows, sem voz local. O gate dispara na página o evento `focus`: a chegada dele pelo foco real da janela só foi vista numa sonda local. Uma execução do gate falhou antes, na leitura das cores da Foundation logo na abertura, e não se repetiu.

- **Recusa de troca de conversa explicada.** O Stage só diz que o limite de 12 conversas foi atingido ao criar a 13ª. Qualquer outra recusa, como uma operação ainda em andamento, pede para aguardar e tentar de novo. A escolha vem de `conversationRefusal`, coberta por teste unitário, e as mensagens existem em pt-BR e en-US. A recusa por operação em andamento não foi provocada no Electron. O gate `check-native-history.mjs` no Electron Windows, sem voz local, criou conversas até 12, viu a mensagem do limite, manteve 12 e voltou à conversa anterior. Passaram também 115 testes do Stage, typecheck e lint. O gate com voz Kokoro e as demais suítes ficaram para o CI da PR.

- **Sugestão local de sequência.** No Stage, a pessoa pode pedir passos seguintes, revisar cada linha e decidir se guarda a lista. O modelo recebe o ponto, o próximo passo e seu estado. Guardar preserva o passo atual e seu resultado. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#sugerir-uma-sequência-com-ia-local)

- **Sequência de passos por projeto.** O Stage guarda até cinco passos seguintes, revisados pela pessoa. O projeto continua visível nas pendências até concluir o último passo. O Electron Windows confirmou reabertura, avanço confirmado na ordem, cancelamento e preservação do resultado anterior. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#planejar-uma-sequência-de-passos)

- **Projetos pendentes pela Presença.** A ação abaixo do avatar restaura o Stage e leva à lista de projetos. A pessoa escolhe se quer trocar de conversa. A Presença nunca recebe nomes nem conteúdo. O Electron Windows confirmou foco, proteção de rascunho e comportamento com diálogo aberto. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#abrir-a-lista-pela-presença)

- **Projetos com passos pendentes.** O Stage lista projetos com trabalho pendente e abre o ponto na última conversa usada. A lista mostra os nomes, sem copiar notas ou resultados entre projetos. O Electron Windows confirmou a troca, a preservação do rascunho e a remoção de projetos concluídos da lista. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#retomar-projetos-pendentes)

- **Histórico de passos por projeto.** Ao avançar de um passo concluído, a Lia guarda sua data, resultado e última busca no histórico do ponto de retomada. O novo passo fica pendente. O Electron Windows confirmou persistência, preservação do rascunho e confirmação antes de remover registros. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#avançar-e-consultar-o-histórico-de-passos)

- **Conclusão do próximo passo.** A pessoa revisa e confirma a conclusão no Stage, com resultado opcional. O projeto mostra a decisão e a última busca após reiniciar. O Electron Windows confirmou cancelamento, isolamento e reabertura do passo. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#concluir-ou-reabrir-um-passo)

- **Termo sugerido para as notas do próximo passo.** A pedido da pessoa, o Stage usa a IA local para preencher um termo editável a partir do passo guardado. A busca continua exigindo confirmação. O Electron Windows confirmou o opt-in, a preservação de edições e a separação entre sugestão e leitura. [Fluxo e gates](LIA-MEMORY-V2.1-B.md#sugerir-um-termo-de-busca)

- **Busca supervisionada a partir do próximo passo.** O Stage pede confirmação nativa antes de consultar a pasta Markdown autorizada. O ponto de retomada guarda o termo, a data e a contagem da última busca. O Electron Windows confirmou leitura local, recusa antes da leitura, cancelamento na troca de projeto e recuperação do registro após reiniciar. [Fluxo e gates](LIA-MEMORY-V2.1-B.md#buscar-notas-para-o-próximo-passo)

- **Próximo passo guardado por projeto.** A pessoa pode revisar uma sugestão e guardá-la no ponto de retomada. Ao reabrir, vê onde parou e o próximo passo separados. O Electron Windows confirmou a escrita revisada, a recusa de uma revisão antiga e a recuperação do passo pelo Qwen local após seleção explícita. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#guardar-o-próximo-passo)

- **Próximo passo de projeto.** Ao retomar, a pessoa pode pedir à IA local uma sugestão baseada no ponto salvo. O Stage mostra a origem, permite editar e preserva o rascunho. O Electron Windows confirmou o fluxo com Qwen local e cancelamento entre conversas com HTTP sintético. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#sugerir-o-próximo-passo)

- **Voltar à conversa pela Presença.** A ação abaixo do avatar restaura o Stage sem trocar a conversa nem descartar o rascunho. O Windows confirmou o clique no botão, o foco no Stage e a passagem de cliques sobre o avatar. [Fluxo e evidências](../reports/LIA-DESKTOP-FORGE-HUMANOID-WINDOWS.md#voltar-à-conversa-pela-presença)

- **Voz pelo teclado no Stage.** Ctrl+Shift+M inicia a gravação ou para para transcrever. Esc cancela e preserva o rascunho. Ctrl+Enter envia o texto revisado no campo Mensagem. O Electron Windows confirmou a sequência com Whisper, Qwen e Kokoro locais, microfone virtual e saída silenciada. [Fluxo e gates](LIA-MEMORY-V2.1-A.md#voz-pelo-teclado)

- **Origem do contexto enviado.** O Stage mostra as notas que acompanharam uma requisição e abre a revisão original na Memória. O Electron Windows com Qwen local confirmou a referência após reiniciar. Respostas a trechos Markdown mostram arquivo e linhas na sessão. [Fluxo e evidências](LIA-MEMORY-V2.1-A.md#origem-do-contexto-no-chat)

- **Ponto de retomada por projeto.** Registre onde parou e o próximo passo no Stage. O ponto reaparece ao reabrir e pode ser revisado e selecionado para um envio local. O Qwen local recuperou o código do ponto após reabrir o Electron Windows. O gate sintético confirmou isolamento, edição e ausência do ponto em envios comuns. [Fluxo e evidências](LIA-MEMORY-V2.1-A.md#ponto-de-retomada-do-projeto)

- **Trecho Markdown no próximo envio local.** A revisão mostra origem, linhas e texto antes de selecionar. A Lia confere a versão do arquivo antes do envio e mantém a troca apenas na sessão. O Electron Windows com serviço local sintético confirmou cancelamento, remoção, recuperação após HTTP 429 e ausência da troca no histórico e no turno seguinte. [Fluxo e evidências](LIA-MEMORY-V2.1-B.md#usar-um-trecho-em-uma-mensagem)

- **Busca nas notas Markdown pelo chat.** Pedidos explícitos oferecem a busca na pasta autorizada do projeto ativo. Após confirmação, o painel de Memória mostra fonte, linhas e trecho. O Electron Windows confirmou preservação do rascunho, cancelamento na troca de conversa e zero requisições ao modelo durante a busca. [Fluxo e evidência](LIA-MEMORY-V2.1-B.md#busca-pelo-chat)

- **Relógio sugerido no chat.** Perguntas diretas sobre a data ou a hora oferecem consulta e envio comum. A consulta exige confirmação nativa e mostra a leitura do sistema para perguntas sem nota selecionada. O Electron Windows confirmou os dois caminhos, recusa, foco e revogação do plano após edição. [Contrato e gate](LIA-EVOLUTION-PROGRAM-V1.md#sugestão-contextual-do-relógio)

- **Rascunho local por conversa.** O Stage permite guardar e retomar o texto do compositor após reiniciar. A ação funciona com o histórico desativado e exige confirmação para substituir ou apagar a cópia. O Electron Windows confirmou retomada, isolamento, foco e ausência de envio automático em português e inglês. [Fluxo e limites](LIA-MEMORY-V2.1-A.md#guardar-e-retomar-um-rascunho)

- **Fala local inicia com um trecho menor.** O Stage pode dividir a resposta em três trechos de tamanho próximo para começar a leitura mais cedo. Com o mesmo texto no Electron Windows, o início caiu de 7,74 s para 5,51 s e a maior pausa de 4,10 s para 1,96 s. É possível pedir a leitura novamente logo após Parar. [Medições e gate](LIA-MEMORY-V2.1-A.md#início-mais-cedo-com-três-trechos)

- **Voz, memória e troca de turno no Stage instalado.** O NSIS privado de `eb6ac3d1` confirmou transcrição local com Whisper, resposta do Qwen com a nota escolhida após reiniciar e leitura pelo Kokoro. A gravação interrompeu o áudio, o cancelamento preservou o rascunho e o envio seguinte recebeu resposta. O Robô Pêndulo foi restaurado, a nota foi recusada em outro projeto e a desinstalação passou. [Gate e limites](LIA-MEMORY-V2.1-A.md#continuidade-por-voz-no-stage-instalado)

- **Gravar interrompe a fala da Lia.** Ao preparar uma gravação autorizada, o Stage para o player e descarta a síntese anterior antes de solicitar o microfone. A captura e a transcrição mantêm a fala suspensa. O Electron Windows confirmou encerramento de trilhas, rascunho preservado e rearme após cancelamento. [Gate e limites](LIA-MEMORY-V2.1-A.md#gravar-enquanto-a-lia-fala)

- **Leitura local em duas partes.** O Stage pode começar a leitura pelo Kokoro enquanto sintetiza o restante, mantendo o texto no chat. No Electron Windows, a mesma resposta iniciou em 8,30 s contra 13,17 s na síntese integral, com 0,42 s de pausa entre trechos. [Condições e gate](LIA-MEMORY-V2.1-A.md#tempo-até-o-início-da-fala)

- **Retomada por voz em loopback.** No Electron 43.4.1 no Windows, o Stage transcreveu um WAV em pt-BR por microfone virtual com Whisper, enviou o rascunho revisado com a nota escolhida ao Qwen local e reproduziu a resposta pelo Kokoro CPU em modo silenciado. A transcrição levou 0,83 s e a reprodução começou 23,59 s após pedir a leitura. [Ensaio, WAV e limites](LIA-MEMORY-V2.1-A.md#retomada-por-voz)

- **Notas para retomar junto à mensagem.** O Stage mostra um atalho para notas válidas da conversa ou do projeto atual e devolve o foco ao compositor ao escolher uma. Com a memória desativada, o atalho leva à preferência sem mudar a autorização. O Electron Windows confirmou reabertura, envio explícito e descarte de uma leitura atrasada após a troca. [Fluxo e gate](LIA-MEMORY-V2.1-A.md#notas-para-retomar-junto-à-mensagem)

- **Memória com modelo local no Stage instalado.** O NSIS privado de `b4edac04` confirmou gravação do texto revisado, reabertura e resposta com o código guardado pelo Qwen 3.5 9B em llama.cpp. O ensaio restaurou o Robô Pêndulo e recusou a mesma nota em outro projeto. O CI exercita o mesmo executável instalado com HTTP sintético. [Perfil de teste, medições e limites](LIA-MEMORY-V2.1-A.md#retomada-no-stage-instalado)

- **Criar nota da conversa.** A ação em cada mensagem do Stage abre uma revisão editável com escopo inicial da conversa. Salvar usa o mesmo armazenamento local de Memória. O Electron Windows confirmou cancelamento, gravação apenas do texto revisado e retomada após reiniciar, com isolamento entre projetos. [Fluxo e evidências](LIA-MEMORY-V2.1-A.md#criar-uma-nota-da-conversa)

- **Nota escolhida no próximo envio.** A Memória do Stage permite escolher uma nota salva, ver o trecho no compositor e retirá-lo antes de enviar. O Main confere a revisão, o escopo e a expiração e usa a nota somente com IA local. Respostas desse envio exigem voz local. O Electron Windows confirmou continuidade após reiniciar, remoção da seleção e isolamento entre projetos com HTTP local sintético. [Fluxo e evidências](LIA-MEMORY-V2.1-A.md#usar-uma-nota-no-próximo-envio)

- **Leitura local de Skills no Stage.** O painel do Hub lê um membro textual de um pacote escolhido e confirmado no Main. O limite é contado em bytes UTF-8. A CLI local verifica o pacote e as revogações configuradas. O Stage instalado no Windows confirmou os seletores nativos, a confirmação e o cancelamento. A regressão em perfil descartável também verificou o limite de bytes, a revogação e o reinício. [Contrato e gate](LIA-EVOLUTION-PROGRAM-V1.md#leitura-local-de-skills-no-stage)

- **Retomada da validação supervisionada.** Com um Hub compatível, o Stage consulta a tarefa anterior ao abrir o painel. A retomada exige reapresentar e confirmar o trecho original. O Electron Windows com a CLI oficial recuperou a mesma tarefa depois de interromper os dois processos de ensaio. O perfil guarda apenas o identificador da solicitação. [Contrato e gate](LIA-EVOLUTION-PROGRAM-V1.md#retomada-supervisionada-no-stage)

- **Diagnóstico do gate Windows do Stage.** A automação registra a descoberta do campo de mensagem, o envio e as contagens do HTTP sintético nos relatórios existentes. Três repetições no NSIS privado passaram com a coleta final. Uma falha anterior na descoberta do campo ficou registrada com zero requisições. [Evidências e limites](../reports/LIA-DESKTOP-FORGE-HUMANOID-WINDOWS.md#diagnóstico-das-falhas-da-automação-do-stage)

- **Piscada automática no Stage.** O preset VRM `blink` aciona pulsos curtos quando o clipe deixa o morph livre. O Electron 43.4.1 no Windows confirmou piscada na Prévia e na Presença, composição com a fala simulada, preservação da trilha autoral e pausa quando a Presença fica oculta. O ensaio usou o Robô Pêndulo MIT. [Gate e medições](../reports/LIA-DESKTOP-FORGE-HUMANOID-WINDOWS.md#piscada-automática-do-preset-vrm)

- **Troca de avatar com a Presença aberta.** O Stage atualiza o modelo da janela existente ao importar outro VRM. No Electron 43.4.1 no Windows, duas amostras VRM 0 alternaram nas duas direções e a cópia escolhida foi restaurada após reiniciar o perfil isolado. O Robô Pêndulo confirmou troca com a janela visível e durante a pausa em tela cheia, retomada e expressões. Veja [relatório e comandos](../reports/LIA-DESKTOP-FORGE-HUMANOID-WINDOWS.md#troca-com-a-presença-aberta).

- **Animação humanoide no Stage.** Clipes glTF embutidos no VRM preservam as trilhas das juntas e combinam morphs do clipe com piscada, fala e reação. O gate versionado do instalador privado executa o Robô Pêndulo MIT no `LiaStage.exe` instalado. O Electron 43.4.1 confirmou cinco aberturas isoladas com o mesmo ASAR, pausa, retomada e remoção persistente. As amostras locais A e B também passaram na Prévia, troca na mesma janela da Presença e restauração da cópia salva. VRMA avulso e retargeting seguem sem validação. [Gate do Stage instalado](../reports/LIA-DESKTOP-FORGE-HUMANOID-WINDOWS.md#gate-do-stage-instalado)

- **Memory V2.1-B.** O painel de Memória consulta Markdown local de uma pasta escolhida por projeto, em modo somente leitura. Usar um trecho no chat exige selecionar o resultado revisado para IA local. Veja [limites e gates](LIA-MEMORY-V2.1-B.md).

- **Memory V2.1-A.** As notas podem ser globais, de projeto ou de conversa. O Main mantém os identificadores de contexto. Notas legadas permanecem globais. O [relatório de memória](LIA-MEMORY-V2.1-A.md) descreve a migração, os controles e os gates.

- **Validação supervisionada de Skill.** O Stage envia somente a seleção confirmada no Main à CLI local do Agent Hub. O operador fornece um grant temporário de uso único. O painel mostra contagens, cancelamento e auditoria. O Electron Windows passou com a CLI oficial e respostas de confirmação injetadas. Consulte [provisionamento e evidências](LIA-EVOLUTION-PROGRAM-V1.md#incremento-da-meta-03--validação-estrutural-supervisionada).

- **Evolution Program V1.** Memória local classificada e editável, catálogo do Hub filtrável, sugestão de relógio, expressão simulada no chat, na voz e no VRM, cópia supervisionada de imagem e tokens visuais V1.1 chegaram ao desktop próprio. A [trilha de execução](LIA-EVOLUTION-PROGRAM-V1.md) registra os gates Windows e os limites de delegação e aprovação de telas.

- **Cognitive Foundation V1.** O Stage combina identidade versionada, personalidade persistida, histórico e memória autorizada para montar a requisição ao modelo. A consulta de relógio exige confirmação no Main a cada turno e o catálogo publicado do Agent Hub é informativo. O Electron Windows confirmou o fluxo com HTTP sintético, respostas de diálogo injetadas e índice publicado pelo Hub. Consulte a [arquitetura cognitiva](../architecture/LIA-COGNITIVE-ARCHITECTURE.md#cognitive-foundation-v1-no-stage).

- **CI Windows do desktop próprio.** O [workflow em `d29771ed`](https://github.com/BloomRX/Lia-Project/actions/runs/45765929613) passou em uma árvore sem `airi/`. Os relatórios confirmam instalação privada, conversa instalada com HTTP local sintético, upgrade NSIS de 0.0.1 para 0.0.2 com substituição do Stage, preservação do perfil e da credencial sintética DPAPI, encerramento e desinstalação. AllTalk e OIDC passaram com serviços locais sintéticos. A busca nos arquivos de build, runtime e CI encontrou referências AIRI em testes de fronteira e na descoberta do perfil histórico do usuário.

- **Biblioteca de voz.** O Launcher permite remover uma voz importada mediante confirmação no Main. São removidas as cópias locais e as referências da voz escolhida na seleção de síntese. O Electron Windows com resposta de diálogo injetada confirmou preservação da cópia ao cancelar e remoção sem tocar no arquivo original ao confirmar. O Launcher distingue a biblioteca importada da síntese usada no Stage. O botão de síntese local salvou Kokoro no Electron Windows, e a regressão HTTPS passou com serviço sintético. O Stage próprio consome a seleção de um WAV oferecido pelo AllTalk V2 local na porta 7851. O gate Electron confirmou consulta à biblioteca e seleção no Launcher, prévia silenciada com cancelamento da síntese pendente, reprodução silenciada no Stage e erro explícito quando o serviço sintético para. O ensaio com AllTalk e XTTS reais e o uso direto de perfis importados continuam pendentes. Em 03/12/2026, enquanto nenhum motor desta versão aceita arquivos de voz (`VOICE_ENGINES` vazio), o botão **Importar voz** e o campo do nome ficam desativados, com o motivo escrito em pt-BR e en-US, em vez de abrir o seletor de arquivos para recusar depois; a ação volta sozinha quando um motor for registrado. A remoção de vozes já importadas não mudou. Conferido no Launcher Electron Windows com perfil descartável e em teste de navegador.

- **Remoção de conexão de IA.** O Launcher oferece remoção com confirmação no Main e Cancelar como ação padrão. A remoção valida a revisão, desabilita primeiro o transporte, apaga somente a chave vinculada à conexão e limpa a seleção se ela apontar para esse provedor. No Electron Windows com resposta de diálogo injetada, cancelar preservou o registro e confirmar o removeu e devolveu o foco ao campo de endereço. Testes do host verificaram a exclusão da chave sintética, a preservação de outra seleção e a recusa de uma revisão obsoleta. Interação física com o diálogo e leitor de tela seguem pendentes.

- **Acessibilidade na UI própria.** A Home comunica prontidão por região de status atômica. O Launcher usa cores de ação com contraste para repouso e hover e foco visível em alto contraste. O Stage desabilita Limpar conversa quando ela está vazia ou durante um envio e mantém a confirmação para conversas com mensagens. No Electron Windows com HTTP local sintético, cancelar preservou mensagens, confirmar limpou o histórico e uma nova troca reativou o controle. Aferição de foco em alto contraste e revisão das capturas passaram. O Electron Windows também confirmou a associação da explicação de prontidão ao botão e a redução de 150 ms para zero nas transições com movimento reduzido. A ação principal da Home fica ocupada até conhecer a prontidão, abre IA & Recursos quando falta uma conexão e inicia o Stage quando a IA está pronta. No Electron Windows, Enter abriu IA & Recursos no perfil vazio e o gate com configuração sintética confirmou abertura e encerramento do Stage. Ensaio com leitor de tela físico segue pendente.

- **Imagem na prévia.** O Stage aceita um PNG ou JPEG com texto e usa a regra de visão do produto no Main. O Electron no Windows confirmou recusa sem rota e envio seguido de conversa textual com HTTPS local, credencial sintética e cofre DPAPI. Serviço externo segue pendente.

- **VRM texturizado.** Dois modelos locais VRoid de referência renderizaram de corpo inteiro na janela de presença do Electron no Windows. A postura relaxada foi conferida visualmente nos dois. Os modelos não integram o pacote.

- **Avatar salvo na prévia.** A pessoa pode guardar uma cópia do VRM no perfil local e removê-la mediante confirmação. O Electron no Windows recuperou um VRM sintético após reiniciar e confirmou que a exclusão persistiu. A presença no desktop ainda é aberta pelo chat.
- **VRM do cartão legado.** O seletor de avatar abre o VRM declarado em um ZIP de personagem pelo caminho gerado pelo exportador legado. O Main lê apenas o manifesto e o modelo sob limites. O Stage valida o VRM pelos mesmos critérios aplicados a arquivos soltos. A seleção de personalidade permanece independente. O Stage identifica quando o ZIP declara Live2D e explica que a visualização atual exige VRM. A importação do texto do cartão continua disponível. O gate Electron Windows confirmou a mensagem e a preservação do avatar VRM já selecionado. O renderizador Live2D segue pendente e a distribuição do Cubism e dos modelos exige validação dos termos aplicáveis. A [Live2D](https://www.live2d.com/en/sdk/license/) exige aprovação e acordo específico para lançamento quando o produto for enquadrado como aplicativo extensível.

- **Idioma na prévia.** A janela de conversa e a janela de presença carregam o idioma do produto ao abrir. O Electron em Windows confirmou os dois idiomas e a interface inglesa de chat, gravação, memória, seleção de VRM e presença. A troca com a conversa aberta mostra um aviso e os botões da Presença trocam sozinhos (itens acima). O gate `check-native-stt-consent.mjs` confere no Electron Windows o texto e os botões em inglês da autorização de transcrição, com a resposta injetada. O diálogo físico em inglês não foi visto.

- **Histórico do Stage.** Até 12 conversas locais podem ser criadas, selecionadas e excluídas. Cada uma guarda até 24 trocas mediante adesão própria. O Stage lê o arquivo nativo anterior e preserva seu conteúdo na primeira conversa. O Electron no Windows confirmou a escolha após reiniciar, cancelamento e confirmação de exclusão, isolamento do contexto enviado a um serviço HTTP local sintético e importação textual legada apenas para leitura. Um Stage de versão anterior não interpreta o novo formato quando ele já foi gravado. Mensagens salvas podem ser apagadas individualmente com confirmação no Main. Uma troca incompleta permanece visível para leitura e sai do contexto reutilizável da IA. A exclusão usa a revisão da conversa ativa e fica indisponível quando há mensagens não salvas no painel. No Electron Windows, a resposta de diálogo injetada confirmou cancelamento com retorno de foco e exclusão com preservação da resposta correspondente.

- **Avatar na prévia.** O Stage próprio abre VRM local com recursos incorporados, toca animação embutida e oferece uma janela de presença no desktop. Em Electron no Windows, um VRM sintético confirmou quadros distintos, movimento, fixação, retorno, ocultação, seleção do segundo monitor conectado e encerramento junto com o chat. Coordenadas sintéticas confirmaram a ocultação ao passar o ponteiro. O gate Windows também confirmou que o avatar some ao colocar o chat do Stage em tela cheia e reaparece ao sair. A ocultação também suspende a renderização do avatar; o gate confirmou que as chamadas WebGL pararam e retomaram. Jogos em tela cheia, animações externas e recuperação após desconectar fisicamente um monitor seguem pendentes.

- **Memória na prévia.** Notas e preferência persistem no perfil do Stage próprio. O Electron no Windows com serviço HTTP local sintético confirmou recuperação após reiniciar e envio do contexto apenas enquanto habilitado. No Electron, a importação do perfil gerenciado legado preservou o arquivo original e as alterações posteriores na prévia. Quando os dois perfis já têm notas, os arquivos são preservados separadamente. O Stage oferece Apagar notas, com confirmação do Main e Cancelar como padrão. No Electron Windows com resposta de diálogo injetada, cancelar preservou a nota e devolveu o foco ao botão. Confirmar esvaziou as notas, preservou a conversa e moveu o foco para Nova nota.

- **STT na prévia.** A página Voz do Launcher próprio configura endereço HTTPS, modelo e chave da API de transcrição compatível com OpenAI. A seleção STT fica separada da síntese e a chave fica cifrada no cofre, vinculada à origem e à finalidade de transcrição. O gate Electron Windows salvou pela interface, testou a rota após fechar o Launcher e confirmou recusa sem envio, aceite e transcrição de áudio sintético com HTTPS local. O gate de síntese também passou. O ensaio injeta a resposta ao diálogo. O mesmo formulário seleciona servidor local em loopback sem chave. No Electron Windows, a rota HTTP sintética recebeu WebM sem cabeçalho de autenticação e sem diálogo de envio remoto. O gate HTTPS remoto também passou novamente. O gate de inferência real passou no Electron Windows com whisper.cpp 1.8.4 em CPU, ggml-tiny multilíngue e FFmpeg. O Stage gravou WebM a partir dos 11 segundos da amostra em inglês no microfone virtual e recebeu o texto no rascunho. O ensaio final mediu 222 ms até o servidor responder e 1.343 ms do clique de transcrição até o rascunho. No ensaio pt-BR, o mesmo motor transcreveu integralmente a frase sintética “Hoje está um dia bonito, não acha?” em 892 ms do clique ao rascunho. O áudio de 2,05 s foi sintetizado pelo Kokoro e reproduzido pelo microfone virtual. Avaliação em mais frases, microfone físico e serviço externo seguem pendentes.
- **Microfone no Stage próprio.** O seletor usa os dispositivos que o Chromium disponibiliza ao perfil e solicita o ID exato quando a pessoa escolhe um deles. O gate Windows gravou WebM com o dispositivo virtual do Chromium, usou uma segunda entrada de inventário sintética para testar a seleção, verificou cancelamento sem envio, inserção no rascunho e encerramento das trilhas. Microfones físicos e enumeração de múltiplos dispositivos físicos seguem pendentes.
- **Interrupção de TTS.** O Stage pode parar a síntese ou a reprodução de uma resposta e tentar novamente. O teste confirmou que a resposta de áudio tardia é descartada e que o motor é interrompido uma vez por síntese. No Electron Windows, o gate usou Kokoro local e confirmou cancelamento, nova síntese, avanço da reprodução com som silenciado e parada. O Electron no Windows também confirmou que uma falha de reprodução injetada remove a fonte de áudio, informa a falha e permite sintetizar e reproduzir novamente. Áudio físico e outros motores seguem pendentes.
- **Síntese compatível com OpenAI.** O Launcher próprio configura endereço, modelo, voz e chave vinculada ao destino. O Stage pede consentimento antes de ler a credencial e enviar o texto. O Electron no Windows confirmou a configuração pelo Launcher, chave cifrada, recusa sem requisição, envio autorizado, reprodução silenciada e parada com HTTPS local sintético. A resposta ao diálogo foi injetada. Serviço externo e diálogo físico seguem pendentes.
- **Leitura automática.** A opção começa desativada e é persistida em `lia-product.json`. O gate Electron Windows com Kokoro local confirmou seleção, restauração após reiniciar, síntese e avanço da reprodução silenciada após uma resposta, e desativação. A preferência global de voz tem precedência. A seleção de voz clonada ainda não é consumida pelo Stage próprio. Quando o perfil aponta para um provedor de síntese não suportado, o Stage informa que a voz selecionada está indisponível e mantém o chat de texto. Kokoro precisa ser a seleção local explícita ou a opção padrão quando não há provedor selecionado. O Stage respeita o identificador de voz nativa salvo em uma seleção Kokoro. O Launcher oferece as vozes nativas instaláveis Dora, Alex e Santa. O Electron no Windows confirmou a seleção de Alex, a rejeição de um identificador inválido, a restauração da seleção ao reabrir e a reprodução silenciada no Stage.

- **Entrada atual.** `Lia.bat` prepara e inicia o Launcher próprio. O ponto de entrada do Launcher sempre seleciona o Stage próprio, por fonte ou pacote. Em uma árvore sem `airi/`, `Lia.bat -PrepareOnly` instalou com lockfiles e compilou no Windows. Em seguida, o gate Electron confirmou abertura e encerramento do Stage pelo Launcher, e o gate de histórico passou com HTTP local sintético. O [CI Windows](../reports/LIA-BRANCH-INTEGRATION-MATRIX.md#prévia-independente-no-windows) já tinha validado presença, histórico e cofre na prévia.
- **Supervisor do Stage.** O Launcher inicia exclusivamente o Stage nativo por fonte ou pacote. A resolução do workspace AIRI e o build do core-agent legado foram retirados. O supervisor informa alvo indisponível e permite tentar novamente. No Windows, o SHA `6f1a9df4` passou em um arquivo extraído contendo apenas `lia/` e `Lia.bat`. A entrada oficial instalou dependências com lockfile e compilou, e os gates confirmaram abertura e encerramento pelo Launcher, instalação limpa NSIS e desinstalação. Também passaram presença com dois monitores conectados, recuperação de área simulada, histórico e personalidade com serviço HTTP local sintético. Core 158, runtime 384, Stage 35, Launcher 343 com 2 skips e empacotador 3. Lint e typecheck passaram. No mesmo arquivo extraído, imagem, STT e TTS passaram via HTTPS local com credencial e mídia sintéticas, respostas de consentimento injetadas e reprodução silenciada. A primeira tentativa de TTS encontrou o bloqueio de instância única durante ensaios concorrentes. A repetição em sequência passou. O gate de instalação do SHA registrou SHA-256 `EC364942CB5EDC3A157C282E0408261D928632AD6423CCAED188BF1B38A7ADDA` para o instalador privado.
- **Suíte Windows da raiz.** `lia/Test-Lia.ps1 -Prepare` chama a entrada oficial e verifica os quatro pacotes e o empacotador. A execução local em PowerShell 5.1 sobre um arquivo extraído sem `airi/` do SHA `47dcb8ea` aprovou 158 testes de contratos, 384 do runtime, 36 do Stage, 347 do Launcher com 2 skips e 3 do empacotador. Também passaram typechecks, lint e pré-requisitos do pacote privado. O CI nativo usa o mesmo script.
- **Lint próprio.** Em `lia/desktop`, `corepack pnpm run lint` verifica o código TypeScript e JavaScript dos pacotes próprios com Oxlint fixado pelo lockfile. Passou em uma árvore Windows sem `airi/`, junto com os 157 testes de contratos. O CI nativo executa o mesmo comando.
- **Com evidência no Windows.** Conversa local sem chave, Stage ativo com Launcher fechado, retomada ao reabrir o Launcher e teste de pacote interno. O ensaio anterior também registra memória e personalidade no chat, presença livre e colocação no segundo monitor.
- **Empacotamento privado.** O comando `node lia/desktop/scripts/package-windows.mjs --internal-test` empacota o Stage próprio. A opção legada e os caminhos AIRI foram removidos do empacotador. Em uma árvore sem `airi/`, passaram instalação limpa, ciclo Launcher–Stage e desinstalação. Também passou o upgrade NSIS de 0.0.1 para um build privado de ensaio 0.0.2, com troca do hash do Stage, versões verificadas pelo executável e preservação byte a byte da configuração do produto, transportes e histórico sintéticos. O Stage mostrou o histórico nas duas versões. SHA-256 do pacote 0.0.2: `05E374926C45753BA4E9A977227F84D9C7AC69CC4FF30CCC833D8BD6134FA7FB`. O mesmo upgrade preservou o hash SHA-256 do cofre e permitiu decifrar uma credencial sintética ligada ao destino com DPAPI sob a mesma conta Windows. Atualização automática, demais dados, sessão externa autenticada e distribuição pública seguem pendentes.
- **Em aberto.** Áudio físico ponta a ponta (G-AUD), cenários integrados C0–C8 (G-ARCH), consumidores legados de credenciais e validação de serviços externos. OIDC de produção segue desativado.
- **Baseline funcional registrado.** `3ef6d11`. Os resultados de componentes posteriores constam nos relatórios e não promovem esse baseline.
- **Revalidação do chat.** O Stage verifica a rota novamente após preparar histórico e memória, antes de ler a credencial e enviar. A regressão confirmou zero envios quando, durante a preparação, a rota é excluída ou muda de endereço ou modelo. A checagem cobre essa janela de preparação. Configuração e transportes continuam armazenados separadamente, e a checagem não revoga requisições já iniciadas.
- **CI do instalador.** O [workflow Windows em `d503a711`](https://github.com/BloomRX/Lia-Project/actions/runs/45178906422) aprovou instalação limpa, abertura e encerramento do Stage e desinstalação em um runner sem `airi/`.
- **Gate de escrita privada.** O [CI em `42e69db7`](https://github.com/BloomRX/Lia-Project/actions/runs/45182385691) falhou na chamada real de escrita privada e registrou timeout em duas sondas PowerShell legadas. A sonda com o construtor usado em produção passou. O job de escrita privada voltou a passar em [`57e247a8`](https://github.com/BloomRX/Lia-Project/actions/runs/45196303695). A causa da falha anterior segue indeterminada. O gate agora confere também a DACL real, com proprietário e permissão exclusiva do usuário. As sondas detalhadas rodam quando a escrita ou a ACL falha, ou sob `--diagnostics`.
- **Personalidade.** O Stage próprio inclui a personalidade padrão no chat de texto e imagem. A seção Personalidade importa o ZIP exportado pelo Stage legado ou o `card.json` CCv3 e permite editar os dez traços e o contexto base da Lia padrão. O ZIP é lido no Main com limites de tamanho e de entradas. A edição grava um perfil próprio e os cartões importados são preservados. O gate Electron Windows confirmou importação, aplicação de traços, persistência após reiniciar, retorno ao padrão e isolamento do contexto com HTTP local sintético. Cartões importados e traços personalizados ficam restritos à IA local. A migração de extensões e recursos do cartão segue pendente.
- **Ferramenta no Stage próprio.** A data e hora deste computador é a primeira ferramenta do chat nativo. A caixa de permissão começa desmarcada e é consumida no envio. O Main aceita uma chamada tipada por mensagem de texto com IA local, valida a seleção antes de devolver o resultado ao modelo e encerra o ciclo na resposta textual. A resposta fica fora do contexto reutilizável. O Electron passou com HTTP sintético. O mesmo código do Main, executado pelo Node no Windows, também completou a ida e volta com llama.cpp 12424 e Qwen3.5-9B-Q4_K_M em CPU, com duas respostas HTTP 200 e horário final igual ao fornecido pela ferramenta. Agent Hub, ferramentas de escrita e demais integrações seguem pendentes.
- **Catálogo do Agent Hub.** O Stage próprio lê o índice publicado pelo Hub e mostra nome e tipo das capacidades ativas. O Main usa o caminho canônico do perfil do Windows ou a raiz `LIA_AGENTHUB_HOME` do próprio Hub. A janela não recebe caminhos de pacote, prosa do catálogo nem acesso a execução. A leitura é independente do chat e da presença do processo do Hub. O Electron Windows exibiu duas capacidades de um índice realmente publicado pelo Hub em um perfil de ensaio e passou também com um índice sintético. No ensaio do Stage em `d29771ed`, o relatório registrou uma capacidade de outro índice publicado. O JSON e a captura do catálogo foram preservados fora do checkout.
- **Preservação Git antes da retirada do legado.** A `main` em `03bf8bbe` foi preservada em um bundle completo fora do checkout, SHA-256 `94486FE6BCB4348E978A293A60290334BBE79739CEBA09DEAEDF86EB9DC017A7`. A restauração em repositório bare confirmou o mesmo HEAD, passou em `git fsck --connectivity-only` e recuperou a árvore legada `7ca2e9562c6816deb64b658c87b76b87d612d9a1`. O bundle cobre os objetos Git. A cópia local do diretório legado continua preservada, inclusive os arquivos ignorados.

- **Validação da árvore própria.** O [CI Windows em `e151a2d5`](https://github.com/BloomRX/Lia-Project/actions/runs/45616335673) aprovou a árvore completa extraída sem o diretório legado, incluindo instalador, conversa sintética instalada e saída dos processos do pacote. Na cópia Windows local sem o diretório legado, com metadados Git adicionados para validar ignores, passaram 284 testes Node e 429 testes DevFlow com 10 skips. O ensaio DevFlow precede a troca do pré-requisito em `03bf8bbe`, que passou separadamente.

- **Candidata sem a árvore legada.** A árvore Git `eb35b62a`, derivada de `67a633b8` com a exclusão isolada dos 5.271 caminhos legados, passou em instalação e build Windows, ciclo Launcher–Stage, conversa sintética, Kokoro com reprodução silenciada e presença VRM em dois monitores. O NSIS completou em um caminho curto após falhar ao abrir uma inclusão existente de 267 caracteres no primeiro diretório. Em seguida, a instalação limpa, a conversa sintética no Stage instalado, a saída dos processos do pacote e a desinstalação passaram. A candidata foi extraída fora do checkout de desenvolvimento.
- **Escrita privada no CI.** Em `67a633b8`, a escrita falhou em 5,1 s no runner, enquanto a sonda com fases passou. A mudança `ee42255b` drena as saídas do processo sem registrar conteúdo. A escrita e a DACL passaram localmente e o [job de escrita privada](https://github.com/BloomRX/Lia-Project/actions/runs/45620751090) passou no runner. A causa da intermitência não foi demonstrada.

- **Conta OIDC no Launcher próprio.** O gate Windows de desenvolvimento passou em Electron com emissor HTTP local sintético. O Playwright interceptou a abertura do navegador padrão e entregou o callback por uma página em Chromium isolado. A interface em Configuração permite entrar e sair. O Main valida PKCE e identidade, cifra a sessão no cofre existente e devolve apenas o perfil público pelo IPC. O gate confirmou restauração, renovação, revogação e remoção local. Builds empacotados continuam com OIDC indisponível. Emissor externo, navegador do sistema e consumidores autenticados do Stage ainda não foram validados neste fluxo.
- **Instalação limpa da árvore sem AIRI.** Em `dfa4685d`, no Windows, os comandos `node lia/desktop/scripts/package-windows.mjs --internal-test` e `check-native-install.ps1 -RequireAttribution -RequireIndependent` retornaram 0. O instalador 0.0.1 x64 sem assinatura (SHA-256 `A16945F7FA4F5AA46DCCD098B768034287AAD98C70A4B8C09132830330974DC1`) instalou em perfil de teste, abriu o Stage pelo Launcher, completou conversa com serviço local sintético, encerrou os processos e removeu o aplicativo e seu registro por desinstalação. O aviso MIT instalado correspondeu ao texto versionado. Este ensaio foi de instalação limpa. O teste de cancelamento de voz remota em `dfa4685d` usou o Electron de desenvolvimento, serviço HTTPS sintético e reprodução silenciada.
- **Atualização privada Windows.** O ensaio com a base publicada em `27a5f61d` atualizou 0.0.2 para 0.0.3, substituiu o Stage e manteve configuração, histórico visível e uma credencial sintética recuperável com DPAPI. O gate confirmou a saída dos processos e a desinstalação. SHA-256 da prévia de ensaio 0.0.3 `483DDE182B89468BA71CB6B24E712BC3D8489DDD8C1C63F65C52778A11A02AF9`. A conversa nova pelo Launcher foi coberta pelo ensaio de instalação limpa separado.
- **Retirada da árvore legada.** A `main` mantém o desktop próprio como único caminho operacional. Os 5.271 arquivos da cópia AIRI saem da árvore versionada e permanecem recuperáveis pelo Git e pelo bundle verificado. O checkout de migração preserva os arquivos locais. A renderização Live2D, a síntese clonada, o OIDC integrado e a validação externa ainda são lacunas da Lia própria.

- **Próximo corte.** A árvore legada já foi retirada. As lacunas de validação do desktop próprio incluem áudio físico, serviços externos, OIDC de produção, renderização Live2D e distribuição pública. A operação supervisionada `skill.validate` segue o contrato V1 do Agent Hub. As demais capacidades continuam fora desse contrato.

[Evidências da Rodada 22](../reports/LIA-ROUND-22-IMPLEMENTATION-REPORT.md) · [Pendências por ambiente](QUANTO-FALTA.md)

## Histórico de validações e decisões

**Rodada 22 — SEC-05 no chat nativo e STT derivado.** Launcher e Stage
gravam a chave cifrada com origem, escopo e finalidade de chat. Chaves
antigas exigem nova entrada. Chat, descoberta e STT derivado recusam
chave incompatível antes de autenticar. Serviço local sem chave segue
disponível no gate de componentes. O Stage gerenciado passou a ler a
configuração e os transportes na pasta canônica do produto. No Windows, o
formato novo protege a chave de cifra do cofre com DPAPI `CurrentUser`.
PASS Windows no primeiro envio do Launcher → Stage via serviço local e
credencial sintética, com perfis Electron independentes. O Stage respondeu
com o Launcher fechado. Ao reabrir, a Home mostrou a mesma instância e
conseguiu encerrá-la. As escritas de `lia-product.json` agora usam um lock
compartilhado. Set e Adopt genéricos recusam chaves nativas. O IPC legado
de leitura devolve resposta vazia. PASS Windows no primeiro uso sem chave
pela opção IA local, com Qwen3.5-9B e uma resposta de texto completa no Stage.
OIDC continua desativado. Próximo corte é concluir a validação do cofre e
avançar nos consumidores legados fora do IPC genérico. Evidências no
relatório da Rodada 22.

**Rodada 22 — SEC-05 nos adaptadores dedicados de STT.** O Main vincula
a chave cifrada à origem, ao identificador do provedor e ao uso em gravação.
A troca de origem e as chaves legadas exigem informar a chave novamente.
STT local sem chave permanece disponível. O gate Electron no Windows passou
com HTTP em loopback, credencial sintética e ID de provedor personalizado.
O diálogo com rede remota e o microfone físico seguem NOT RUN.

**Rodada 22 — SEC-05 no TTS HTTP nativo do Stage.** O Main vincula a
chave de cada provedor de síntese à origem exata e ao escopo do cofre
cifrado. Para mudar protocolo, host ou porta, informe a chave na tela de
conexão. Chaves legadas também exigem nova entrada. PASS Windows em
Electron 43.4.1 com serviço HTTP local e credenciais sintéticas, 16 grupos.
Regressão Windows: Core 156 PASS, Launcher 358 PASS e 2 skips,
Stage Node 2.521 PASS e 4 skips, Stage Chromium 54 PASS. Build e typecheck
do Stage passaram. O relatório da rodada registra as duas falhas iniciais
corrigidas e os avisos observados nas suítes.
Restam os consumidores legados, OIDC integrado, G-AUD e G-ARCH.
A síntese com provedor externo segue NOT RUN.

**Rodada 22 — consentimento para STT no Main.** No transporte nativo
do Stage, cada envio remoto exige aceite no diálogo da janela que
iniciou a operação, com provedor e URL efetiva. O Main não consulta a
credencial antes do aceite. Recusa, cancelamento ou revisão de
configuração alterada impedem a saída. Loopback continua disponível.
O Main verifica novamente a revisão após preparar o áudio, imediatamente
antes do envio, e recusa transcrição que ecoe a credencial usada.
PASS Windows em HTTPS na mesma máquina, com aceite injetado no Main da
fixture. A recusa, o cancelamento antes do envio e a mudança da configuração
bloquearam o upload. Cada gravação exigiu aceite próprio.
No Renderer desktop, gravações exigem executor no Main. Streaming
legado e Web Speech estão indisponíveis, inclusive nas prévias e no
DevTools do Aliyun. O ensaio do diálogo com serviço remoto e G-AUD
ainda dependem de validação real. A rota nativa exclusiva de macOS
continua fora da cobertura Windows.

**Rodada 22 — fronteira OIDC do Stage.** A troca PKCE agora exige um
owner de sessão no Main e só emite uma notificação de sucesso sem
payload. O Renderer do Stage deixou de consumir o callback legado.
A flag antiga sozinha não ativa o IPC nem o armazenamento OIDC do
Renderer desktop. No Windows passaram 30 testes focados do Stage,
24 do Stage UI, 156 do Core, lint direcionado e typecheck do Stage.
PASS Windows no ciclo com emissor local assinado, incluindo PKCE,
renovação, perfil e revogação pelo Main. A autenticação de produção
permanece desativada.
O contrato IPC de conta do Stage já foi exercitado no Electron com o
owner Main e o emissor local. Perfil e vínculos retornaram somente os
campos públicos previstos. Foram recusados cabeçalhos fornecidos pelo
Renderer. Os testes focados também cobrem isolamento por janela e
descarte de respostas após navegação ou saída do Renderer.
Próximo corte:
ligar as telas de conta e os consumidores HTTP e de streaming às
portas Main, com o mesmo owner, antes de anunciar OIDC disponível no preload. Emissor
externo segue NOT RUN. Consentimento STT, SEC-04, SEC-05, G-AUD e
G-ARCH permanecem pendentes.

**Rodada 21 — segurança do cofre, P0 e contratos de provider (17/11/2026).**
Quatro commits publicados (`908e35e5`, `3fc7856a`, `63a9a6e3`, `ca82ef07`).
O bridge do cofre passou a **exigir** policy de remetente: só o frame de topo da
janela principal e da janela de ajustes alcançam `get/has/set/adopt/delete`
(23/23 testes, mutações derrubam a suíte). O arquivo sensível
`LIA-AGENT-CONSUMPTION-AUDIT.local.md` saiu do estado atual, `*.local.md` foi
ignorado e o caminho pessoal foi sanitizado — **sem segredos, sem rotação**;
a purga histórica das 7 branches está **BLOCKED** (exige reescrever histórico).
A entrada "Anthropic" deixou de anunciar acesso direto (o transporte é
`chat/completions`, a API nativa é `/v1/messages`) e foi provado que não há
caminho de embeddings. **Abertos:** SEC-04 leitura legada (BLOCKED — exige mover
provedor não curado para o Main), SEC-05 (BLOCKED/NOT RUN), consentimento STT
(**FAIL**, não existe), OIDC com emissor real (NOT RUN), G-AUD e G-ARCH
(BLOCKED). O fluxo **legado** de auth ainda entrega tokens ao Renderer e os
persiste em `localStorage` quando o OIDC está ligado — **FAIL comprovado** no
sub-caso; a correção depende de decisão de produto.
Relatório: [LIA-ROUND-21-IMPLEMENTATION-REPORT](../reports/LIA-ROUND-21-IMPLEMENTATION-REPORT.md).

**Rodada 20 — preparação e correções defensivas no Windows (16/11/2026).**
Inventário confirmou quatro WAVs de síntese isolada em `407300b`. G-AUD
continua BLOCKED, P-2 aguarda aprovação e G-ARCH segue aberto. A branch agora
inclui a revalidação de ferramentas, bloqueio de credencial em HTTP externo,
proteções de concorrência OIDC/créditos, sanitização de logs STT e a política
OIDC desligada no build padrão do Stage. No Electron Windows, o recorte
OIDC-OFF apagou cinco slots sintéticos e observou zero solicitações
`/api/auth/` em dez minutos. O gate de providers com serviço local
passou. T-07/T-08 e consentimento de STT seguem pendentes.
Veja [resultados e evidências](../reports/LIA-ROUND-20-IMPLEMENTATION-REPORT.md).

**Rodada 18 — Runtime independente implementado (16/11/2026).** O ciclo de vida
descrito em D-04 saiu do papel e o Launcher deixou de ser dono do Runtime. O que mudou de
fato: (1) o Stage publica um **registro de instância** e atende um **canal de controle
autenticado** (X25519 + HKDF + HMAC por mensagem, `seq` monotônico, lista fechada de
comandos); (2) fechar o Launcher **não encerra** mais o Runtime, e reabrir **adota** o
processo vivo pelo registro; (3) o encerramento passou a ser cooperativo — pedido, hooks,
logs, prazo de 15 s e só então força; (4) o **cofre é do Runtime**: o Launcher não abre
mais o pipe de credenciais, então não há pipe para cair quando ele fecha; (5) o perfil do
Stage saiu da pasta do produto para `<produto>/stage-profile`, com migração cópia-e-preserva;
(6) F2 concluído — 42 arquivos migrados de `lia/core/src/...` para `@lia/contracts/...`,
com guardas S1–S5. Diagnóstico histórico em
[LIA-DESKTOP-LIFECYCLE-DIAGNOSIS-2026-11-16](../reports/LIA-DESKTOP-LIFECYCLE-DIAGNOSIS-2026-11-16.md).
**Validação:** core 153 PASS (inclui integração de dois processos reais), launcher 270 PASS
(31/31 arquivos), stage 873 PASS (8 arquivos não carregam — `@proj-airi/electron-eventa` não
construído no ambiente), `tsc` do launcher 0 erros, build do launcher PASS. Riscos fechados
na revisão: parada de Runtime **adotado** (sem `ChildProcess`) e recusa de matar o próprio
PID num registro corrompido.
**Não validado:** Windows. Named pipe, DPAPI e `taskkill` continuam **NÃO EXECUTADOS**; o
gate de arquitetura permanece **ABERTO** e os limites de 350 MiB / 6 processos continuam
provisórios.

**Rodada 19 — reconciliação geral de branches (16/11/2026, docs-only).** As 12 branches
remotas e as 4 refs de PR foram inventariadas por blob (não por diff de árvore), e as
diferenças foram classificadas em
[LIA-GLOBAL-BRANCH-RECONCILIATION-2026-11-16](../reports/LIA-GLOBAL-BRANCH-RECONCILIATION-2026-11-16.md)
e [LIA-BRANCH-INTEGRATION-MATRIX](../reports/LIA-BRANCH-INTEGRATION-MATRIX.md). Nenhuma
branch foi mergeada, rebaseada, resetada ou removida; `main` não foi tocada; nenhum código
de produto mudou. Os documentos de segurança, áudio, UI/UX e pesquisa das branches de
especialistas foram **preservados** nesta branch (cópia byte-a-byte), sem promoção a
norma. **Estado dos gates:** **G-AUD BLOCKED** (0/15 AV; ver
[LIA-AUDIO-QA-RECONCILIATION](../reports/LIA-AUDIO-QA-RECONCILIATION.md)); **SEC-01/02/03/04/05
abertos** e OIDC-OFF **não implementado** em nenhuma branch
([LIA-SECURITY-RECONCILIATION](../reports/LIA-SECURITY-RECONCILIATION.md)); **L-02
BLOQUEADO** até T-07/T-08; o **gate de arquitetura (G-ARCH)** segue **ABERTO**
(Windows não medido nesta rodada). A
“entrega local do Codex” **não existe** como ref: `9e94dce` não resolve em nenhuma ref
(`gh api` → 422) e `codex/lia-audio-recovery-407300b` não foi publicada — a evidência
Windows (4 + 6 WAVs) é externa ao repositório (`J:\lia-evidence\…`) e não vale para o
gate. Portas seguras do delta `arena/c6b02f64` **não** foram integradas: o código é
byte-idêntico ao HEAD, o port é limpo, e a decisão é **ADAPTAR por item** (gate de
ferramenta e bloqueio de credencial em HTTP não-loopback: PORTAR; `auth.ts`/créditos:
ADAPTAR). A UI da Fase 1 **não** está integrada; a Principal está na base `407300b` nesses
arquivos ([LIA-UIUX-RECONCILIATION](../reports/LIA-UIUX-RECONCILIATION.md)). A pesquisa
permanece *Research reference*; nenhum modelo experimental foi promovido
([LIA-RESEARCH-TRANSFER-RECONCILIATION](../reports/LIA-RESEARCH-TRANSFER-RECONCILIATION.md)).

**Branch de desenvolvimento: `arena/7fa837f0-lia-project` (15/11/2026).** Esta é a
branch ativa. Ela nasceu do `main` atual (`9c7ac18`) e recebeu, por merge (`7117aa8`),
todo o histórico da `arena/01a10290-lia-project`, cujo PR #4 foi fechado sem merge.
Nada de código foi perdido: A-1, as correções das rodadas anteriores, o plano rev.2 e a
integração parcial da Onda 1 continuam presentes. A branch antiga permanece só como
registro; **não escrever nela**. O `main` não contém o trabalho de desenvolvimento —
qualquer branch nova precisa do mesmo merge antes de continuar.

**Auditoria Git das branches (15/11/2026).** Inventário completo, mapeamento das seis
sessões e plano de organização das refs em
[LIA-GIT-BRANCH-ORGANIZATION-AUDIT](../reports/LIA-GIT-BRANCH-ORGANIZATION-AUDIT.md).
Rodada somente-leitura: nenhuma branch foi criada, mergeada, rebaseada ou removida.
Pendências registradas: evidência de áudio contraditória em `407300b`, três versões de
`auth.ts` e duplicação da Fase 1 entre `arena/250b337a` e `codex/lia-ui-ux-fase-1`.

**Auditoria e redesenho da arquitetura desktop (16/11/2026).** Estado real dos três
pacotes, diagrama atual e alvo, comparação A–E, veredito sobre o runtime único, protocolo
de medição reproduzível no Windows e plano incremental com rollback em
[LIA-DESKTOP-ARCHITECTURE-AUDIT-2026-11-16](../reports/LIA-DESKTOP-ARCHITECTURE-AUDIT-2026-11-16.md).
Rodada somente-leitura: nenhum código de produto foi alterado. Achados que contrariam o
estado assumido: fechar o Launcher **encerra** o Runtime (o oposto da decisão de produto),
`holdsOwnedStage()` não descobre Runtime em execução, e o encerramento no Windows começa
por `taskkill /T /F`. O **gate de arquitetura continua ABERTO**: nenhuma medição de
RAM/CPU/GPU/FPS/boot foi executada nesta rodada e nenhuma troca de framework foi
autorizada. As oito decisões propostas foram formalizadas no parágrafo seguinte.

**Decisões formais da arquitetura do desktop (16/11/2026).** O pacote
[D-01…D-08](../architecture/decisions/DECISION-RECORD-2026-11-16.md) registra status,
condições, consequências e sign-off de cada decisão; o
[ADR-0001](../architecture/decisions/ADR-0001-desktop-runtime-d-plus.md) fixa D+ (Electron nos
dois processos com fronteiras fechadas) e rejeita o runtime único. Completam o pacote a
[SPEC de lifecycle](../architecture/decisions/SPEC-launcher-runtime-lifecycle.md), o
[plano do Core](../architecture/decisions/PLAN-core-public-surface.md), o
[experimento do binário](../architecture/decisions/PLAN-shared-electron-binary-experiment.md), o
[benchmark C0–C8](../architecture/decisions/BENCHMARK-C0-C8-windows.md) e a
[matriz de riscos/gates](../architecture/decisions/RISKS-DEPENDENCIES-GATES.md).
**Nenhuma implementação foi feita.** Gates G-0…G-5 **ABERTOS**; sign-off de D-01, D-03, D-04 e
D-07 **PENDENTE**. Correções de número: os 46 são **linhas** (41 imports) em **23 arquivos**, e o
alvo é `@lia/contracts` (`lia/core`), não `@lia/core`.

**Decisões do beta interno (14/11/2026, revisão 2 do plano).** O produto definiu:
beta **interno**; **voz e STT obrigatórios** para aprovação; **Fase 1 de UI autorizada**
(prontidão, confirmações destrutivas, contraste e acessibilidade; sem redesenho);
**OIDC sem decisão** — permanece fora do caminho funcional até decisão, sem remoção
definitiva; instalador **unsigned aceitável** com aviso e hash; **asset sem licença ou
proveniência confirmada não é redistribuído**. Consequências: áudio virou bloqueador
comprovado (B-07) com critérios AV-01…AV-15; Live2D/Cubism e Hero PNG saem do pacote do
beta (VRM AvatarSample fica); Authenticode deixa de bloquear; o beta não pode ser
declarado com OIDC acessível. O plano executável, com gates, ondas, donos de arquivo e
regras anti-conflito, está em
[plano do beta interno](../reports/LIA-BETA-READINESS-PLAN-2026-11-14.md) (§3–§11).
Nenhum código de produto foi alterado nesta rodada; o SHA de código auditado continua
`ae46c49`.

**Onda 1 — integração parcial (15/11/2026).** Foram integrados, de
`arena/4ec8f22b-lia-project` (`be24b94`), sete arquivos de higiene e o relatório
[LIA-BUILD-HYGIENE-2026-11-14](../reports/LIA-BUILD-HYGIENE-2026-11-14.md):
`ai-connection-service.ts`, `config-update-sanitizer.ts`, `ipc.ts`,
`transport-execution-service.ts`, `memory-service.ts`, `memory-context.test.ts` e
`process-monitor.mjs`. Duas correções de revisão foram aplicadas durante a
integração: `process-monitor.mjs` voltou a excluir `firstSeen` de `identities()`
(`firstSeen: _firstSeen`) e `config-update-sanitizer.ts` preservou a semântica
anterior (TAB/LF/CR aceitos; demais controles recusados). `auth.ts` **não foi
integrado** e aguarda parecer de Architecture/Security, pedido em
[LIA-ARCH-SEC-REVIEW-REQUEST-UPDATECREDITS-2026-11-15](../reports/LIA-ARCH-SEC-REVIEW-REQUEST-UPDATECREDITS-2026-11-15.md).
Testes desta integração: lia-app 353 PASS/2 skip; memory-service 6/6;
memory-context 3/3; process-monitor 21/21; lint dos 7 arquivos com 3 erros
pré-existentes. `transport-execution-service.test.ts` ficou BLOCKED (binário do
Electron indisponível no sandbox). **T-01, T-03 e T-04 NÃO estão aprovados** e o
beta continua não declarado.

**A-1 corrigido (14/11/2026, código + testes).** O achado da auditoria foi confirmado
na causa: `defaultActive: false` **nunca foi** interruptor de desligar — é inclusão
ambiente — e o caminho de envio por seleção explícita (`chat.ts` → `getToolsByNames` →
`resolveLlmTools`) não consultava filtro nenhum; o rerun usava o mesmo caminho. A
correção separa as três camadas (registrada / ambiente / habilitada) e cria o
interruptor que faltava: `enabledById` + `setToolEnabled()` no store de ferramentas.
Desabilitada = ausente de `activeTools` **e** não resolvida por `getToolsByNames`
(envio e rerun) **e** execução recusada (`ToolDisabledError`) mesmo em objeto
capturado antes da mudança. O padrão é habilitada — só um `false` explícito desliga —
e re-registro/refresh não reverte a escolha. **Decisão de produto registrada (14/11/2026):** `get_weather`, `image_journal` e widgets
continuam **habilitados** e disponíveis quando solicitados explicitamente; nada foi
desligado, nenhuma configuração existente mudou e a UI de ativação **não** será feita
agora. Fica estabelecido o contrato: `defaultActive` = inclusão automática no contexto;
`enabledById` = habilitação; habilitada continua disponível sob pedido explícito;
desabilitada não é apresentada nem executada, inclusive por referência capturada
anteriormente. A infraestrutura para a futura tela (leitura, mutação e superfície de
estado) já está exposta no store; persistência e UI ficam para a tarefa seguinte (§7 do
relatório). Regressões:
`tools.test.ts` 13/13, `tool-resolver.test.ts` 11/11, `tool-call-rerun.test.ts` 7/7,
`built-in.test.ts` 1/1, tsc sem erros nos arquivos alterados, eslint limpo.
Relatório: [A-1 — ativação de ferramentas](../reports/LIA-A1-TOOL-ENABLEMENT-2026-11-14.md).

**Consolidação pós-A-1 (14/11/2026).** As três entregas dos especialistas foram lidas e
confrontadas com o código em `ae46c49`: QA (matriz de `ae46c49`), Arquitetura/Segurança e
UI/UX. **Beta segue não aprovada.** O núcleo offline está verde (5.664 PASS / 18 skipped no
total consolidado, com carry-forward rotulado), mas não há prova de runtime no SHA
candidato: AI Settings **0/16**, conversa, histórico, tool calling ponta a ponta, órfãos,
sandbox na janela real, voz, GPU, NSIS e C0–C4 estão **NOT RUN/BLOCKED**. Bloqueadores
comprovados: ausência de runtime Windows, tool calling sem round-trip, build do renderer
dependente de `dist.ayaka.moe`, distribuição não executada/sem assinatura, OIDC com tokens
no Renderer/`localStorage` e corrida de refresh pós-logout (SEC-01/02, se OIDC estiver no
escopo) e CI vermelho (lint 81; stage-ui exit 1). Riscos condicionais (SEC-03…09,
TOOL-01/02, DIST-01/02) exigem investigação, não são incidentes comprovados. Decisões
pendentes do produto: OIDC entra/sai, voz entra/sai, beta interno/externo e assinatura,
C0–C4 como gate, autorização da Fase 1 de UI e licença/mirror dos assets. Plano completo,
matriz única e critérios de saída:
[plano de prontidão para beta](../reports/LIA-BETA-READINESS-PLAN-2026-11-14.md).
Nenhum código de produto foi alterado nesta rodada.

**Auditoria de branch (14/11/2026, read-only — estado histórico, anterior ao A-1).** O tip `7cb8172` está sincronizado com o
remoto e o worktree está limpo (exceto o material não rastreável da RX 580). Verificado
nesta rodada: `lia/core` **105/105**; `@lia/lia-app` **353 passed / 2 skips** em 36
arquivos; typecheck **0**; build do Launcher **PASS**; testes direcionados do Stage
**10/10**. A suíte completa do Stage não roda neste ambiente (pacotes de workspace não
buildados) — a evidência Windows anterior é de **2.557 passed / 4 skips** em worktree sujo.
O ponto central: o último commit validado ponta a ponta continua `3ef6d11`, enquanto a
branch já tem **153 commits de código** e 418 arquivos alterados depois dele. Além disso,
o relatório PROMPT-37 e os arquivos de IPC/recursos OIDC existem apenas no worktree da
máquina Windows. Achado novo: `defaultActive: false` **não** impede o envio de
`get_weather`/widgets/image_journal ao modelo — o caminho de chat ignora esse filtro.
Beta continua bloqueada por prova de runtime no tip, AI Settings, tool calling,
distribuição e gate de arquitetura. Relatório completo:
[auditoria da branch](../reports/LIA-BRANCH-AUDIT-2026-11-14.md).

**Correção de sandbox do Stage e AF-1b (PROMPT-43, 13/11):** a prontidão agora falha
fechado quando falta seleção canônica, registro gerenciado, credencial ou consistência entre
seleção e registro. A tela legada `ConfigView.vue` continua disponível, mas sua gravação
passa pela política do host, envia a seleção esperada e recebe erros tipados para seleção
gerenciada ou obsoleta. Providers não gerenciados válidos continuam fora do gate de
transporte gerenciado. As janelas Electron do Stage e o desktop overlay usam preferências
centralizadas com `sandbox: true`, `contextIsolation: true` e `nodeIntegration: false`; o
preload é um único `index.cjs` e expõe somente a fachada IPC permitida. Core e Launcher,
regressões direcionadas do Stage (13 testes), typechecks/builds e gates Electron locais
passaram. No reteste PROMPT-44, a suíte Stage passou: 214 arquivos, 2.557 testes e 4 skips;
`oidc-link.test.ts` também passou isolado (30 testes), sem reproduzir a falha anterior de
callback HTTP 200 após logout. Esse reteste ocorreu com alterações OIDC/chat preexistentes
no worktree; não prova causalidade nem substitui uma execução limpa. O gate Electron anterior
comprovou as preferências efetivas e a ausência de `process`/`require` num renderer de teste
que usa o helper de produção e o preload compilado.
**A aplicação Stage real continua sem prova pelo fluxo oficial `Lia.bat`**: nesta sessão
desassistida não foi possível habilitar controle de desktop, e o launcher não foi iniciado.
Renderização real, AI Settings, conversa, tool calling, voz e C0–C4 continuam sem prova. O
dispositivo gráfico detectado anteriormente foi um adaptador virtual Parsec, não evidência
da RX 580. A Lia continua **não aprovada ponta a ponta**. Detalhes: [relatório da correção](../reports/LIA-STAGE-SANDBOX-AF1B-FIX.md) e
[retomada PROMPT-44](../reports/LIA-WINDOWS-POST-SANDBOX-AF1B-VALIDATION.md).

**Validação integrada Windows anterior (PROMPT-40/42, 13/11):**
ver [relatório](../reports/LIA-WINDOWS-INTEGRATED-VALIDATION.md).
Testes e builds automatizados de Core, Launcher e Stage passaram no worktree, mas a
validação foi sobre HEAD `08183053d0c0ffbfe3bc0cfe3e613e1aa21f8dab` **mais alterações locais
preexistentes**, incluindo o caminho de conversa/transporte do Stage; portanto não equivale
ao commit publicado isoladamente. O boot oficial do Launcher abriu janela e encerrou sem
órfãos, mas AI Settings, Stage, conversa real, tool calling, voz e C0–C4 não foram provados
na UI. A auditoria AF-1b dessa rodada encontrou que `isSafeToStart()` aceitava seleção gerenciada
sem registro de transporte; o transporte no worktree testado recusa registro ausente ao
enviar, mas a recusa na interface não foi validada. Essa causa foi corrigida no PROMPT-43;
a Lia **não está aprovada como ponta a ponta**.

**PROMPT-42 (12/11, sem gate Windows) — AF-1, SEC-1 e auditoria de runtime.** A seleção de
provider passou a ter **autoridade única efetiva**: o Stage consulta
`decideSelectionWrite` antes de gravar `provider.chat.preferred` e recusa trocar um provedor
gerenciado pelo Launcher (`selection-owned-by-launcher`) ou sobrescrever uma seleção que
mudou desde a leitura (`stale-selection`); provedores fora do catálogo continuam editáveis,
nada é convertido em Groq e limpar segue permitido. O bridge devolve resultado tipado; a
tela mostra a mensagem específica. SEC-1: o Launcher agora roda com **`sandbox: true`**
(flags em `web-preferences.ts`), viável porque o preload só usa `electron` e nenhum módulo
`node:`; teste anti-regressão de 3 casos. Auditoria de runtime completada com as sete
evidências: inventário real (§2.3) e matriz (§6.4) no
[relatório de decisão](../reports/LIA-DESKTOP-RUNTIME-ARCHITECTURE-DECISION.md) — protótipo
comparável e C0–C4 seguem **NOT RUN**, portanto **o gate de Arquitetura continua ABERTO**.
Testes desta rodada: `@lia/lia-app` **345 passed** (36 arquivos), `lia/core` **105**,
typecheck **0**; Stage `provider-config-service` **1**. Boot real com sandbox e recusa AF-1
na janela: **NOT RUN** (Windows). Tool calling: prova read-only preparada com
`get_weather`, **NOT RUN**.

**Estabilização da arquitetura (12/11, sem gate Windows).** Contrato de host versionado no
Core (`lia/core/src/host/contracts.ts`): o Core pergunta por capacidade (`windows`, `audio`,
`screen`, `tools`…), não por runtime, com recusa tipada e sem lançar em payload inválido.
Fronteiras congeladas em teste (Core sem Electron; renderer sem Node; Electron do Launcher
só em `index.ts`/`ipc.ts`). Auditoria de identidade confirmou que o AI Settings escreve
apenas `provider.chat.preferred`; o achado **AF-1** registrava que o renderer do Stage ainda
gravava o mesmo campo por `electronLiaProviderChatConfigSet` (dois escritores). **Corrigido
no PROMPT-42** com política + testes; validação na janela real ainda pendente. IPC endurecido: lote de credenciais limitado a 8,
referências `[\w.:-]{1,64}`, sem caractere de controle. `lia/core` 105 PASS; Launcher 323
PASS/2 skips na rodada anterior (345 PASS após o PROMPT-42); typecheck 0. Nenhuma credencial cadastrada. Relatório:
[estabilização](../reports/LIA-ARCHITECTURE-STABILIZATION-2026-11-12.md).

**Etapa 0 do plano mestre, decisão de runtime (12/11).** Auditoria da arquitetura e
comparação de Electron, Tauri 2, Qt 6, Flutter, WinUI 3 e híbrido registradas em
[decisão de runtime](../reports/LIA-DESKTOP-RUNTIME-ARCHITECTURE-DECISION.md). Decisão:
**Cenário C — híbrido com Electron retido**, sem migração; Core e contratos já são
agnósticos de runtime e o maior custo medido é o **segundo runtime Electron**
(`LiaStage.exe`) empacotado junto ao Launcher. Medições novas, protótipos e C0–C4 no
Windows: **NOT RUN** neste ambiente. Nenhuma credencial foi cadastrada e nenhum provider
foi ampliado, conforme a regra de continuidade. Plano end-to-end do AI Settings em
[LIA-AI-SETTINGS-END-TO-END-PLAN](LIA-AI-SETTINGS-END-TO-END-PLAN.md).

**PROMPT-40, validação Windows do AI Settings (12/11).** `git pull --ff-only`
foi concluído após preservar o rascunho local conflitante; branch em
`224655291b59ee4eb99aa87eda73693d434a0b74`. `Lia.bat` iniciou o Launcher
Electron real: build de Core/Main/preload/Renderer concluído, janela `Lia`
criada e `lia-app.renderer-ready` em +1311 ms. **Validação funcional BLOCKED
na abertura de AI Settings**: Computer Use não pôde ser habilitado nesta sessão
desassistida, `agent-browser` não está instalado e o Launcher não foi iniciado
com CDP. Nenhuma chave foi obtida/usada; catálogo, conexão, seleção,
conversa/persistência e screenshot não foram testados. Janela fechada e
processos da sessão encerrados; nenhum órfão detectado. Para continuar, habilitar
`/computer on` e inserir uma chave Groq válida somente no campo do Launcher,
nunca no chat. Sem PASS funcional ou aprovação de PROMPT-39; PROMPT-38 continua
independente. [Relatório PROMPT-40](../reports/PROMPT-40-WINDOWS-AI-SETTINGS-VALIDATION.md).

**PROMPT-39, AI Settings MVP (12/11).** O Launcher passou a ter a central de
configuração de IA baseada em catálogo: Groq `ready` e OpenAI-compatível listado como
indisponível; uma conexão por provedor; chave no vault; descoberta de modelos; `modelId`
manual; teste de conexão; seleção em `provider.chat.preferred` e recuperação após
reinício. O Main é a autoridade (catálogo, política de endpoint, vault, gravação com
rollback); o Renderer só recebe estado não secreto. Testes: `@lia/contracts` 98/98;
`@lia/lia-app` 301 PASS/2 skips; typecheck e build do Launcher PASS.
**O gate Windows de 9 passos NÃO foi executado** — nenhum PASS de runtime é declarado.
O tool calling do PROMPT-38 segue como gate independente. Proposta e evidências em
[proposta](../product/LIA-LAUNCHER-AI-SETTINGS-PROPOSAL-2026-11-12.md) e
[relatório](../reports/PROMPT-39-LAUNCHER-AI-SETTINGS.md).

**PROMPT-38, runtime do Launcher e Groq (12/11).** O Renderer abriu no
runtime real do Launcher com `lia-app.window-created` e `lia-app.renderer-ready`
sem reload manual. A validação do fluxo real do Groq permanece bloqueada pela
configuração: a chave ativa no ambiente foi confirmada como inválida
(`401 invalid_api_key` em `api.groq.com`), e o diretório canônico de dados do
produto (`%APPDATA%\Lia`) está ausente de `lia-product.json` e
`lia-secrets.json` no runtime atual. Sem uma chave Groq válida e a selva de
configuração do Launcher materializada no mesmo ambiente de execução, não há
prova funcional do tool-call real. Evidências e exigências em
[PROMPT-38](../reports/PROMPT-38-LAUNCHER-RENDERER-GROQ.md).

**PROMPT-37, chat real no Windows (12/11).** Groq `openai/gpt-oss-120b`
respondeu ao primeiro envio e a cinco turnos consecutivos espaçados. O
histórico foi reaberto com as cinco respostas. O Main confirmou HTTP 429 em
envios rápidos e a correção local passou a mostrar limite de uso no chat.
Catálogo e sonda de texto passaram pelo runtime real do Stage. Evidências e
limites em [PROMPT-37](../reports/PROMPT-37-CHAT-REAL-PROVIDER-FIX.md).

**Prontidão beta — 08/11, Ainda bloqueada.** Retomada de `dcd0b05` preservada.
Cofre recusa mutações de container vazio/corrompido/ilegível; 13 testes focados
e 22 Stage PASS. Logs Main mascaram formatos conhecidos também no arquivo.
Editor de chat nativo/aliases usa porta Main, preservando serviços sem chave;
23 testes focados PASS após revisão. Credenciais legadas alcançáveis continuam
abertas e classificadas na [auditoria beta](../architecture/LIA-BETA-CREDENTIAL-AUDIT-2026-11-08.md).
Shell/Config pt-BR/en e RAF da sombra corrigidos; demais traduções parciais.
Regressão: Launcher 280 PASS/2 skips, Stage 2358 PASS/4 skips na rodada
sequencial com guarda de alias e delta OIDC, Chromium Launcher 16/Stage 54/editor 6,
Core legado 368 PASS, types/builds PASS. Gates Electron PS5.1/7 PASS no build
com delta OIDC em `5990954c-d418-450a-9c7a-ad57a826ee41` e
`f033d116-d013-4012-afcd-4b33b1904c2a`, 16 grupos em cada, fixture HTTP local.
Baseline antigo: uma hora concluída, métricas por processo/GPU disponíveis,
sem prova de baixo consumo ou vazamento. Licenças físicas inventariadas;
direitos de assets e runtimes proprietários pendentes. Pacote privado atualizado
gerado pelo wrapper completo, exit 0; fluxo autenticado sintético PASS em
`J:/lia-evidence/completion-resume-runtime-1794184979920/report.json`.
1335 arquivos Stage iguais ao ASAR; NSIS sem assinatura, não publicado.
**As duas coletas de uma hora terminaram.** Private Working Set médio de
1068,01 para 870,87 MiB; CPU média de 7,55% para 8,95%, com interferência
no host antigo. [Comparação](../architecture/LIA-BETA-PERFORMANCE-2026-11-08.md)
registra o aumento do pico de memória dedicada GPU e as lacunas de FPS e jogos.
Capturas do pacote autenticado revisadas, com corpo inteiro no modo Livre.
OIDC Desktop cancela a tentativa no Main antes do logout legado, ao substituir
o login ou fechar a janela. Contraprova mostrou publicação tardia de tokens em
dois casos. A correção protege o cancelamento e as falhas de entrega do IPC.
Delta com 15 testes focados, 54 Chromium, typecheck e build PASS. Agregado
Stage Node: 2365 PASS, 4 skips e um timeout de `image-journal` (2 PASS isolados).
Gates Electron de componentes PS5.1/7 PASS com 16 grupos em cada rodada.
**Sessão OIDC e REST de conta preparados, com ativação pendente.** Escopo
`lia:main:oidc` fechado no IPC genérico. O owner Main e o serviço REST têm
testes separados e ainda não foram ligados ao login. A coordenação do cofre
agora usa lock do SO compartilhado, CAS por entrada e reversão condicionada
ao recibo da própria gravação. Set/Adopt e os ingressos Main capturam revisão
antes de esperar. Processos Node reais no Windows provaram exclusão, escrita
obsoleta recusada, segredos distintos preservados e recuperação após morte
do escritor. O callback de sucesso ainda alimenta conta, sincronização,
chat e voz no Renderer.
Rodada de coordenação: Core 381 PASS, Launcher 285 PASS/2 skips, foco Launcher
29 PASS, Stage Node final 2406 PASS/4 skips, foco Stage final 88 PASS.
Gate Windows de componentes no Electron 43.4.1: 16/16 PASS com HTTP local
sintético, evidência `4533fba0-f147-415e-baaa-52fbc37388f0`.
Os timeouts anteriores continuam registrados no relatório beta.
O pacote medido antecede essas correções. Distribuição P1 aguarda os P0.
Baseline `3ef6d11`.
[Relatório beta e pendências](../product/LIA-BETA-READINESS-2026-11-08.md).

**Preparação OIDC retomada em 11/11.** Portas Main inativas para vínculo no
navegador, chat SSE, sincronização REST/WS, TTS HTTP/WS e STT duplex. A
revisão incluiu a composição de deltas nos consumidores, renovação e
isolamento por janela. Foco final 123 PASS, Stage 2486 PASS/4 skips,
Chromium 54 PASS, typecheck, build e lint PASS. O timeout histórico de
`image-journal` reapareceu isolado e está registrado no relatório beta.
O callback legado continua ativo. **Próximo: preparar
catálogos de voz e demais REST autenticados, depois integrar as portas em
conjunto e testar o IPC Electron e o emissor real.** Beta bloqueada.
[Contratos, matriz e evidências](../architecture/LIA-OIDC-STREAMING-PREPARATION-2026-11-10.md).

**Retomada REST e IPC OIDC.** Catálogos e pacotes de voz, créditos e pacotes
de compra têm REST Main preparado. Canais dedicados para recursos, conta,
vínculo, logout e transporte HTTP passaram no Electron 43.4.1 com HTTP local.
Foco 121 PASS. Stage agregado com 2493 PASS, 4 skips e timeout de
`image-journal`. Trabalho local ainda parcial. **Próximo: contratos de checkout,
sessões, personagens e provedores, IPC de WebSocket e integração conjunta.**
Callback e consumidores legados ativos. Beta bloqueada.

**Finalização retomada — 08/11, integração em andamento.** Trabalho da execução
interrompida preservado: configuração IA no Launcher, personalidade, memória,
presença e pipeline privado Windows. Inventário, revisão independente e testes
encontraram corridas reais; ainda não há aprovação do app completo. Correções
de startup/cancelamento passaram no fluxo Windows com HTTP sintético; transação
Main revisada e 91 testes focados PASS, sem publicação de alteração cuja gravação
falhou. Regressão Stage: 2350 PASS/4 skips; Launcher: 279 PASS/2 skips;
Chromium: 54 + 6 PASS; builds e typechecks pertinentes PASS. Gate de componentes
Electron aprovado em PowerShell 5.1 e 7, sem aprovar serviço externo ou áudio
físico. Empacotamento privado gerou NSIS; o fluxo dos executáveis empacotados
passou no Windows com HTTP sintético autenticado e sem chave. Corrigidos o
nome do aviso Electron e a inspeção física do ASAR (24 testes focados PASS).
Instalador sem assinatura e instalação limpa NÃO EXECUTADA. Próximo: migração
dos consumidores legados de credenciais e tradução completa; gates externos,
áudio físico e instalação limpa continuam bloqueando beta. Não repetir a investigação dos
subagentes nem descartar seus arquivos. Plano e pendências priorizadas em
[Conclusão funcional](LIA-APP-COMPLETION-PLAN.md). Estudo de engines e coletor
Windows disponíveis; nenhum benchmark comparativo ou migração foi aprovado.
Coleta exploratória do pacote por 15 s, com múltiplas janelas/CDP: cerca de
1997 MiB de working set e 8,49% de CPU da máquina em média na coorte observada;
não aprova baixo consumo, GPU/FPS, jogos nem comparação com outras engines.
Baseline funcional continua `3ef6d11`.

**Credenciais Main-native:** a falha entre perfis foi corrigida com proprietário
Main e lease privada por execução; nenhum material criptográfico foi copiado nem
perfil ativo compartilhado. O fluxo Windows com credencial sintética passou,
incluindo resposta visível, memória e personalidade. A variante local sem chave
também passou. [Contrato e limites](../architecture/LIA-CREDENTIAL-OWNER.md).
Serviço externo informado continua inacessível; migração de leitores legados,
voz física, imagem externa e distribuição pública ainda não estão aprovados.
Presença Livre: corpo inteiro e sombra neutra aprovados em revisão visual;
movimento, pausa, retorno Tamagotchi e colocação no segundo monitor conectado
passaram. Desconexão/DPI, hover/input e jogos continuam pendentes.
Transação de preferências Main: 91 testes PASS e revisão independente sem
achados após a correção de publicação somente após `rename`.

**Transcrição gravada nativa — 07/11.** Cancelamento atravessa sessão, Renderer,
IPC e HTTP Main, com UUID, isolamento por janela, deadline distinta e descarte
de respostas tardias. Cinco definições de gravação usam `audio-transcription`
no mesmo repository; o alvo derivado padrão mantém seu registro de chat.
Playgrounds e filtro de confiança preservados. Quatro editores remotos salvam
chave explicitamente no cofre, inclusive em settings follower, sem persistir a
digitação. 760 testes Lia, 78 Core, conjuntos compartilhados e Chromium,
lint, typechecks e build Stage aprovados. Gate Electron local: 16/16 grupos
em PowerShell 5.1 e 7; evidências e limites em
[Transcrição nativa](../architecture/LIA-NATIVE-TRANSCRIPTION.md).
Não é fechamento global de credenciais: chat fora do catálogo, STT de sessão,
editor genérico e outros consumidores legados continuam pendentes. Próximo:
migrar esses consumidores por protocolo e executar o roteiro físico com serviço
autorizado. Baseline funcional continua `3ef6d11`; nenhum instalador foi validado.

**Fala automática nativa.** O Stage da Lia usa a mesma síntese da prévia para
as duas definições compatíveis com `audio/speech`. O host injeta a síntese,
preservando a fila, normalização, reprodução e interrupção do Stage. O painel
Voz foi publicado em `0411025`. Build Stage, 97 testes focados, 20 de pipeline
compartilhado, 143 do harness e gate Electron 16/16 em PowerShell 5.1/7.
Validação física de áudio pendente. Próximo: cancelamento da transcrição de
gravações e migração de adaptadores adicionais.
[Mapa, evidências e roteiro manual](../architecture/LIA-NATIVE-SPEECH-PREVIEW.md#fala-automática-no-stage).

**Voz — configuração avançada nativa.** As duas definições compatíveis com
`audio/speech` têm endereço e chave configuráveis no painel Voz. A leitura
devolve apenas presença da chave. O teste toca a prévia real da configuração
salva. 91 testes focados, 8 Chromium, build Stage e 16/16 grupos no Electron
Windows em PowerShell 5.1 e 7. [Evidências](../architecture/LIA-NATIVE-SPEECH-PREVIEW.md#configuração-no-painel-voz).

**Pós-Corte B — prévia de voz compatível pelo Main.** Corte B consolidado em
`13cbb52`. A prévia para os dois adaptadores `audio/speech` usa o transporte
Lia, chave já no cofre e endpoint salvo. Main protege os escopos, limita bytes
e reaproveita cancelamento e isolamento por janela. 118 testes focados, 77 Core,
143 harness, lint, typecheck, build Stage e 16/16 grupos no Electron Windows
em PowerShell 5.1/7. Próximo: configuração avançada de voz e fala automática.
[Mapa, auditoria e evidências](../architecture/LIA-NATIVE-SPEECH-PREVIEW.md).

**PROMPT-31 no Windows (06/11/2026) — gate de componentes do Corte B PASS.**
No working tree sobre `9d7a831`, o build completo do Stage passou, os 142 testes
originais do harness passaram e a suíte final tem 143 PASS. PowerShell 5.1 e 7
executaram separadamente os 16 grupos, com exportações verificadas por SHA-256,
sem processos rastreados remanescentes nem credenciais sintéticas nos logs.
O backup do PROMPT-29 preserva os seis arquivos anteriores. Alterações locais
aguardam revisão. Baseline funcional `3ef6d11`.
[Relatório e evidências](../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md#18-prompt-31--integração-e-validação-no-windows).

### 0.0 PROMPT-31 — harness do gate corrigido: identidade de processo, segredos e exportação (06/11/2026, sem commit)

**O que foi corrigido, e por quê.** O PROMPT-30 mediu seis defeitos no harness do
gate Electron. Nenhum deles toca o produto: as alterações estão em
`airi/apps/stage-tamagotchi/scripts/provider-runtime-electron/` e nestes
documentos. `transport-execution-service.ts`, o catálogo, o fluxo de credenciais
e a interface **não foram alterados**.

| Defeito | Correção |
|---|---|
| liveness por `process.kill(pid, 0)` confundia PID reciclado com processo vivo | identidade `(pid, createdAt)` comparada exatamente, em `lib/process-identity.mjs` |
| `descendants()` via 4 snapshots perdia filhos efêmeros | monitor contínuo, um por tempo de vida do Electron (`lib/process-monitor.mjs`) |
| log mascarava 2 de 10 segredos, justamente no caminho de falha | registro único + `writeArtifact`, que redige e **recusa gravar** o que ainda contiver valor (`lib/secret-redaction.mjs`) |
| versão do PowerShell não registrada | `environment.json` com PSVersion, edição, Windows, node, electron, pnpm (`run-gate-windows.ps1` §9) |
| evidência só em `Tests/artifacts/`, apagada com o workspace | pacote exportável em `<ExportRoot>/<runId>/` com `manifest.json` e SHA-256 (§10) |
| `checks` sem contabilidade de grupo | `begin`/`pass`/`fail` por grupo; `report.groups` distingue `passed`, `failed`, `running` e `not-run` |

**Medido nesta rodada (Linux, dependências instaladas nesta sessão):**

| Verificação | Resultado |
|---|---|
| `node --test lib/*.test.mjs gate-integrity.test.mjs` | **142 casos, 0 falhas** |
| suíte Lia (`stores/lia` + `services/lia` + `main/services/lia`) | **1524 casos / 91 arquivos, exit 0** |
| `vue-tsc --noEmit` (Stage) | **exit 0** |
| ESLint na pasta do harness | **exit 0** |
| `git diff --check` | **exit 0** |
| `node --test gate.test.mjs` | **`# pass 0 / # skipped 1` — NÃO EXECUTADO** |

**O que isso NÃO prova.** O gate Electron continua **não executado**. O parser de
`CreationDate` é testado contra as duas formas documentadas (5.1 e 7), não contra
um Windows real. O aviso de frame descartado segue baseado em análise estática.
PowerShell 5.1 e 7 continuam por validar. **Corte B não está aprovado**, e a
cobertura do gate é dos dez provedores curados de chat sobre HTTP local — não de
voz remota, instalador ou serviço externo.

Detalhe completo: [`../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md`](../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md) §17.

### 0.1 PROMPT-28 — o cofre fecha por capacidade: nenhum provedor de voz recebe credencial no Renderer (02/11/2026, sem commit)

**O que estava aberto.** O `resolveApiKey` do store de provedores da Lia era o
único caminho do renderer ao cofre e recusava só dois casos: provedor de
transporte nativo (os dez curados) e o alvo derivado
`lia-groq-transcription`. **Todo outro id** — inclusive cada provedor de voz
remoto (`openai-audio-speech`, `elevenlabs`, `minimax-speech`) e qualquer id sem
definição — recebia `{ apiKey }` do cofre. O preview de voz monta o cliente TTS
**neste** renderer (`voice-preview.ts` → `providerRuntime.getInstance` →
`speechStore.speech`), então a chave de voz chegava aqui. O main não barrava
nada: `secrets-service.ts` só confere o escopo do cofre pedido.

**A regra agora.** Uma definição só entrega credencial a este processo se
declarar, no próprio registro, uma task que a Lia ainda executa no renderer:
`chat` ou equivalente de transcrição (`speech-to-text`,
`automatic-speech-recognition`, `asr`, `stt`). A lista mora em
`RENDERER_CREDENTIAL_TASKS` e a decisão em `rendererMayHoldCredential`, ambas em
`renderer/stores/lia/provider.ts`; a leitura das tasks vem do registro real
(`providerRuntime.providerTasks`, novo acessor bound-only em
`provider-runtime.ts`, lendo `findProviderDefinition(id)?.tasks`). Id sem
definição → lista vazia → **fail-closed**.

**Por que por capacidade, e não "bloquear voz".** Medido no catálogo (63
definições): 18 declaram fala sem `chat` e **cinco** — `voicevox`,
`app-local-audio-speech`, `index-tts-vllm`, `kokoro-local`, `custom-local-voice`
— declaram `requiresCredentials: false`. Um predicado por voz teria bloqueado
justamente os motores locais que nunca precisaram de segredo. O predicado que o
PROMPT-27 rascunhou ("sem `chat` → negar") foi **descartado** por esse motivo.

**Efeito por operação:**

| Operação | Antes | Agora |
|---|---|---|
| chat curado (10) | shim no main, resolver recusa | inalterado |
| descoberta de modelos / probe | main, sem chave | inalterado |
| Groq transcription | recusa explícita, roda no main | inalterado |
| preview TTS remoto | **recebia a chave do cofre** | falha segura, chave nunca lida |
| voz local sem segredo | funcionava | inalterado |
| chat fora do catálogo | legado com chave | legado com chave (dívida mantida, de propósito) |
| STT legado (não-Groq) | legado com chave | legado com chave |
| id sem definição | **recebia a chave** | recusado |

**Falha do preview agora é explícita, não `TypeError`.** Um TTS remoto sem
credencial quebra dentro de `createProvider` (`config.apiKey.trim()`); o driver
em `voice-preview.ts` reembrulha isso em `Error("Voice provider \"…\" cannot be
prepared in this window")` com `cause`, e o `voice-editor` já converte erro em
`previewState = 'error'` — o botão mostra o estado de erro, nada de silêncio.

**Medido nesta rodada (Linux, deps instaladas nesta sessão):** suíte Lia
**91 arquivos / 1524 casos, exit 0**; `vue-tsc --noEmit` no Stage **exit 0**;
ESLint nos 7 arquivos tocados **exit 0**; `git diff --check` **exit 0**. Arquivo
novo de prova: `voice-preview-credentials.probe.test.ts` (9 casos, era sonda de
3). Dois testes existentes que **pinavam o comportamento antigo** de
`speech-noop` (`secretGet` chamado) foram atualizados para pinar o novo contrato
**sem perder o que provavam** — ambos seguem verificando o mesmo veredito de
configuração/`unsupported`; os imports desses dois arquivos também foram
reordenados porque o `perfectionist` já acusava erro neles antes desta rodada.

**Gate Electron: NÃO EXECUTADO** — segue dependente de Windows. Nada aqui
autoriza declará-lo aprovado.

### 0.2 PROMPT-27 — gate não executado (Linux, sem binário), build do Stage bloqueado em asset externo, preview de voz medido (01/11/2026, sem commit)

**Tentado e não concluído, com causa medida.** O **gate Electron** não rodou:
`electron@43.4.1` está no `node_modules` **sem `dist/` e sem `path.txt`**, não há
cache em `~/.cache/electron`, `install.js` falha em `fetch failed` (o asset
oficial responde 302 e o host que serve o conteúdo, `objects.githubusercontent.com`,
sai com exit 35), e o gate é `skip` fora do Windows — `node --test` devolveu
`# pass 0 / # fail 0 / # skipped 1`. **Skip não é aprovação.** O ambiente desta
rodada é Linux sem `DISPLAY`, sem `powershell.exe` e sem `wine`.
**Build do Stage:** `electron-vite build` compila **main** (541 módulos,
`out/main/index.js` 2,4 MB) e **preload** (`out/preload/index.mjs` — o
pré-requisito que o gate lê) e falha no **renderer**, em `configResolved`, porque
o plugin `Download` busca modelos Live2D/VRM em `dist.ayaka.moe` e no
`cubism.live2d.com` (ambos exit 35). **Falha de infraestrutura, não de código.**
Corrige-se aqui a afirmação anterior de que o build falhava “antes de compilar
qualquer fonte”: ele falha antes do renderer, depois de main e preload.
**Auditoria do preview de voz (medida):** o caminho está vivo ponta a ponta —
`LiaConfigPanel.vue:97` → `VoiceSection.vue` → `voice-preview.ts:83`
`getInstance()` → `provider.ts:1008` resolver → `secretGet`, e a chave devolvida
aparece em `provider.speech('tts-1').apiKey`; no Main,
`canRendererReadLegacySecret` devolve `true` para escopo fora do catálogo. O que
**não** existe é escritor: `setApiKey`, `prepareNativeExecution` e `adoptCredential`
só recebem ids curados, e o Stage não tem página de provedores. Classificação:
**exposição possível, não comprovada** (caminho de cofre) e **legado fora do
escopo** (`apiKey` em texto claro de instalação pré-cofre). Correção mínima
proposta — recusar no resolver ids cujas `tasks` não incluem `chat` — **não foi
implementada**, por falta de necessidade demonstrada; aguarda autorização.
**PASS automatizado (medido agora):** suítes da Lia **1515 casos em 91 arquivos
(exit 0)**, incluindo a sonda nova do preview de voz (**3/3**); `vue-tsc` exit 0;
`tsc` do harness do gate exit 0; ESLint do arquivo novo exit 0; `git diff
--check` exit 0.
**Continua aberto:** gate de runtime, build do renderer, preview de voz, ids fora
do catálogo, transcrição sem cancelamento, Anthropic sem chave real.
Detalhes: [`../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md`](../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md) §14.

#### 0.2.1 Roteiro Windows entregue (mesma missão, rodada 2)

Novo arquivo `airi/apps/stage-tamagotchi/scripts/provider-runtime-electron/run-gate-windows.ps1`:
runner **fino** que executa os comandos que o repositório já declara, na ordem
documentada, e não toca em Git. Verifica branch/HEAD/working tree, node e pnpm,
`playwright`/`vite` resolvendo do app, versão do `electron` = `43.4.1` e o
SHA-256 do asset contra o `checksums.json` **do próprio pacote** (confere:
`c2ef9a5f…0e13a`); instala o runtime só pelo `install.js` oficial (ou aceita um
zip local com hash conferido via `-ElectronZip`); roda `pnpm run build`; roda
`node --test`; localiza a pasta de artefatos **desta** execução e re-checa de
forma independente a ausência de credencial sintética no `electron.log` (procura
os prefixos, nunca os valores). Sai 1 se o gate falhar, se alguma etapa falhar ou
se aparecer credencial. **Não foi executado aqui — não há `pwsh` neste ambiente**;
foi revisado estaticamente e os três comandos centrais foram confirmados no
checkout.
**Re-medido nesta rodada:** suítes da Lia **1515 casos / 91 arquivos, exit 0**;
sonda do preview + consumidores AIRI + transcrição **23 casos, exit 0**;
`vue-tsc` exit 0; ESLint exit 0; `git diff --check` exit 0; gate
`# pass 0 / # skipped 1`; `pnpm run build` exit 1 no download Live2D (main e
preload compilam). Detalhes: §15 do documento de cobertura.

### 0.3 PROMPT-26 — consumidores AIRI do chat fechados, gate Windows com procedimento completo (01/11/2026, sem commit)

**Fechado:** os três consumidores do AIRI que ainda construíam cliente de chat no
renderer — `use-vision-inference` (devtools de visão), `markdown-stress`
(Configurações → Sistema → Developer) e `artistry-autonomous` (diretor autônomo,
disparado por `chat.ts` quando o card liga `artistry.autonomousEnabled`) — deixaram
de receber credencial. Duas camadas, ambas necessárias: `installChatFactory` em
`provider-runtime.ts` passou a envolver **também `getProviderInstance`**, então
esses consumidores executam no Main pelo mesmo shim do chat, sem transporte novo;
e o resolver de `provider.ts` recusa **todo id curado** e o alvo derivado
`lia-groq-transcription` **antes de tocar o cofre**, então qualquer caminho que
escape da primeira camada falha fechado em vez de autenticar no renderer.
**Medido agora:** suítes da Lia `stores/lia` + `services/lia` + `main/services/lia`
**1512 casos em 90 arquivos (exit 0)**, incluindo o arquivo novo
`renderer-airi-consumers.test.ts` (**15/15**); `tsc` do harness do gate exit 0;
`vue-tsc` do Stage exit 0; ESLint nos oito arquivos tocados exit 0; `git diff
--check` exit 0.
**Gate Electron:** continua **não executado** e não foi trocado por unitários. O
procedimento ficou completo e reproduzível — versão travada `43.4.1`, binário
oficial em `node_modules/electron/dist/electron.exe`, sha256 do asset
`win32-x64` publicado no próprio pacote, os três comandos na ordem, PowerShell e
sessão de desktop como pré-requisitos, e o modo de preservar log sem credencial.
**Continua exposto:** provedores fora do catálogo ainda resolvem no renderer
(pinado em teste como dívida) e `voice-preview` lê config de provedor de **áudio**,
que não é curado — sem escritor de segredo para esses escopos na UI distribuída,
mas a exposição é latente. Também seguem abertos: transcrição sem cancelamento do
chamador e Anthropic sem validação com chave real.
Detalhes: [`../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md`](../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md) §13.

### 0.4 PROMPT-25 — descoberta genérica no Main, follower-only recuperado, gate ainda não executado (01/11/2026, sem commit)

**Fechado:** (a) o **seletor compartilhado de modelos** (`providerStore.fetchModelsForProvider`,
usado por consciousness/hearing/vision/editor de voz) deixou de resolver credencial
no renderer para os dez curados — um slot opcional (`registerProviderModelLister`)
delega a listagem ao Main, e um id sem dono segue o caminho legado; (b) a **janela
follower-only aberta antes da líder** deixou de falhar por ordem de janelas: se há
endpoint configurado, o factory cria o registro pelo mesmo `ensureProviderRecord`,
no mesmo repositório do Main, sem credencial, e relê; sem endpoint, falha fechado;
tombstone continua não ressuscitando.
**Decidido com evidência:** **não** implementar cancelamento de transcrição nesta
rodada — nenhum chamador tem `AbortSignal` para oferecer, o modelo atual é “ticket
obsoleto”, e o caminho exigiria contrato IPC novo (jobId + cancel) sem consumidor.
O deadline do Main continua e agora tem prova de que é reportado como `timeout`.
**PASS automatizado (medido agora):** `stores/lia` + `services/lia` +
`main/services/lia` **1497 casos em 89 arquivos (exit 0)**; `packages/stage-ui`
(`hearing`, `providers`, `chat`, `composables/audio`) **341 casos em 28 arquivos,
todos PASS** (a execução sai 1 por uma rejeição não tratada de rede em
`updateCredits` — `api.airi.build` bloqueado no sandbox, pré-existente);
`vue-tsc` do Stage exit 0; `tsc` do harness do gate exit 0; ESLint nos arquivos
tocados exit 0.
**NÃO executados:** **gate Electron real** (sem `dist/` do Electron — o asset
oficial responde 302 e o TLS de `objects.githubusercontent.com` falha com exit 35 —,
Linux sem display e gate Windows-only; **não substituído por unitários**), build do
Stage (falha em `configResolved` baixando modelos Live2D de `dist.ayaka.moe`,
antes de compilar), Stage completo, modelo externo.
**Auditoria de credenciais:** chat, descoberta, probe e transcrição dos dez curados
não leem credencial no renderer. **Não** é verdade que nenhuma chega: o resolver
do líder ainda pode alimentar consumidores AIRI que constroem cliente no renderer
(`use-vision-inference`, `markdown-stress`, `artistry-autonomous` e os ramos
legados de `hearing`), e provedores fora do catálogo seguem legados.
Detalhes: [`../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md`](../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md) §12.

### 0.5 PROMPT-24 — credenciais fechadas, gate Electron ampliado, 01/11/2026 (sem commit)

**Fechado nesta rodada:** (a) o **primeiro envio** de um provedor sem registro não
leva mais credencial no payload IPC — `draft` carrega só `baseUrl`, o main rejeita
qualquer campo de credencial antes do fetch e do cofre, e o renderer não recebe a
chave de volta; a ordem é gravar credencial → persistir registro → confirmar →
executar; (b) a **transcrição de `groq`** executa no main (`lia:transcription:run`,
payload sem endpoint e sem chave, multipart no main, cofre lido lá), e a exceção
`groq` de `canRendererReadLegacySecret` **foi removida** — todo curado é negado ao
renderer, com ou sem registro.
**PASS automatizado (medido):** `stores/lia` + `services/lia` + `main/services/lia`
**1488 casos em 88 arquivos (exit 0)**; `packages/stage-ui` (`hearing` +
`libs/providers`) 140 casos em 23 arquivos (exit 0); `vue-tsc --noEmit` do Stage
exit 0; ESLint nos arquivos tocados exit 0. Novos testes desta rodada:
`curated-providers-local-http.test.ts` (21, servidor HTTP real, dez provedores no
serviço de execução real do main), `model-listing-scope.test.ts` (11),
`transcription-service.test.ts` (9), `transcription-bridge.test.ts` (5),
`first-send-credential.test.ts` (9).
**NÃO executados:** **gate Electron real** (sem binário do Electron no ambiente —
`electron@43.4.1` sem `dist/`, download do asset falha com exit 35 — e o gate é
Windows-only; **não foi substituído por unitários**), Stage completo, Chromium,
build do Stage, modelo externo, núcleo `lia/core`.
**Limitações que continuam:** listagem de modelos segue no caminho legado do AIRI
(`providerStore.fetchModelsForProvider`) para o seletor genérico — para curado ela
agora sai sem autenticação (sem vazamento, mas pode falhar); provedores fora do
catálogo continuam resolvendo credencial no renderer; Anthropic usa a camada
OpenAI-compatible (`/v1/chat/completions` existe — 405 no GET e ausência de 404 —
mas **não** foi exercitada com chave real); transcrição de arquivo não tem
cancelamento do chamador (nunca teve; o main impõe deadline).
**Próximo:** rodar o gate Electron ampliado em Windows; migrar o seletor genérico
de modelos; validar Anthropic com uma requisição real e curta (Dev).
Detalhes: [`../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md`](../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md) §11.

### Corte B — provedores de chat nativos no main, 31/10/2026 (histórico da rodada anterior)

> **Nota de leitura (01/11/2026):** o texto abaixo é o registro da rodada
> anterior, preservado como histórico. O item (d) — exceção `groq` — e as
> limitações sobre `draft.apiKey` e transcrição foram **superados pelo §0.5**
> (PROMPT-24; era §0.1 quando a nota foi escrita; já foi §0.3 e §0.4 conforme
> novas rodadas entraram no topo).
 os dez
provedores curados (`openai`, `groq`, `cerebras-ai`, `anthropic`, `xai`,
`mistral-ai`, `openrouter-ai`, `openai-compatible`, `lm-studio`, `ollama`) passam a
executar no processo main pelo transporte próprio já existente; o renderer monta
um shim e encaminha a requisição por IPC. **Nenhum segundo sistema de transportes**
foi criado e nenhum contrato de `lia/core` foi alterado. Efeitos:
(a) a lista de dez IDs virou uma só fonte (`shared/lia/provider-catalog.ts`) —
antes estava triplicada entre renderer e main; (b) endpoint padrão passou a ser
resolvido em cascata no `ensureProviderRecord`, sem regravar registro inalterado;
(c) provedor curado sem nativo **falha fechado** (`ProviderError('configuration')`)
em vez de cair em `withResolvedCredential`; (d) `canRendererReadLegacySecret` nega
todo ID curado — exceção única e fixada em teste: `groq`, pela transcrição;
(e) a ponte de chat saiu do bloco líder-only e instala em toda janela, corrigindo
o 401 da janela follower-only `#/chat`; (f) identidade AIRI removida do OpenRouter
(título neutro `Lia`, sem `HTTP-Referer`); (g) a cópia em texto claro da chave no
`localStorage` passa a ser removida **somente** após o main confirmar, em
processo, que o cofre guarda aquele mesmo valor (`secret:adopt` →
`stored`/`matching`), preservando `conflict`.
**PASS automatizado:** stores/renderer-services/main-lia **643 casos em 49
arquivos** (exit 0), `vue-tsc --noEmit` do Stage exit 0, ESLint nos arquivos
tocados exit 0. **NÃO executados:** núcleo `lia/core` (nada nele foi alterado),
Chromium, build do Stage, Electron real, modelo externo. Não há gate de runtime
nesta rodada e nada foi commitado nem publicado.
**Limitações:** `groq` continua legível no renderer para a transcrição; o primeiro
envio de um provedor sem registro ainda leva a chave no payload IPC (o main a
descarta); Anthropic reproduz a suposição AIRI de `/v1/chat/completions`, não
verificada contra a API real; listagem de modelos segue legada.
**Próximo:** migrar a transcrição para remover a exceção, gravar o registro antes
do primeiro envio, e rodar o gate Electron com os dez sobre servidor local.
Detalhes: [`../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md`](../architecture/LIA-NATIVE-PROVIDER-COVERAGE.md).
Baseline funcional permanece `3ef6d11618f787dae6d197645d440a5775a60ad6`.

**Transport Configuration — revisão de 30/10 e P2 de 31/10/2026, versionamento autorizado:**
persistência própria no main, CAS, migração idempotente e execução HTTP/SSE por
IPC revisados. A execução migrada não devolve chaves do cofre ao renderer; getter negado
para seus escopos, inclusive removidos. Corrigidos alias de credencial, retorno
ao legado após remoção (IDs distintos incluídos), cache atrasado, importação
concorrente e descarte do store. UI trata erro de remoção em pt-BR/en.
**PASS:** núcleo próprio 77, Core-agent 156, stores/main/cache/cofre 449, Chromium 16,
typechecks, lint e builds Core/Stage/i18n. Electron real com HTTP local: 11 grupos,
rede do renderer bloqueada, cofre real, restart/cancelamento/crash e processos
encerrados. Não equivale a modelo externo nem Stage completo com personagem.
**Limitação de segurança global:** leitores legados fora dos escopos protegidos
e cópias históricas ainda podem expor credenciais no renderer. Não fechar esse canal sem migrar seus
consumidores, preservando voz. Relatório: `docs/product/RELEASE-WINDOWS-2026-10-30-TRANSPORT-CONFIGURATION.md`.
P2 revisado: registro antes do IPC, bloqueio após descarte, cancelamento único
do ID tardio e descarte do buffer de resposta incompleta. Teste direto: 10 PASS;
conferência para publicação: 57 PASS / 4 arquivos (port/main/IPC de segredos/cache).
Lint/typecheck do P2 e diff check PASS. Gates completos/externos não repetidos.
Seis Core e relatórios de auditoria preservados por SHA-256. O Dev criou
`b34a70f`; os oito arquivos novos restantes são incluídos na consolidação desta
rodada. Commit/push autorizados pelo Dev na branch de trabalho, sem promover baseline.
**Próximo:** migrar leitores legados de credenciais/protocolos; validar Stage
completo/serviço externo e instalador. Baseline funcional permanece `3ef6d11`.

**Checkpoint de transportes em 30/10/2026 — INCOMPLETO:** implementação local
preservada em commit WIP para sincronização Git, após os commits de governança
do Dev. Inclui contratos/repositório próprios, IPC, importação dos registros e
integração inicial do consumidor. **Não é entrega funcional aprovada.** Nesta
retomada, 13 testes do repositório PASS e diff sem erros de whitespace. A última
validação de lint continua FAIL: runner Electron foi alterado indevidamente por
auto-fix (`it` sem definição), além de estilo/ordem de declaração no store.
Não houve novo gate de aplicativo, build ou aprovação de migração completa.
Seis Core preexistentes, cópia local da auditoria e cache ficaram fora do commit.
Detalhes: `docs/product/TRANSPORT-CONFIGURATION-WIP-2026-10-30.md`.
**Próximo item:** corrigir o runner com seu perfil Node e o lint do store;
concluir revisão de segurança/concorrência, rodar validações pertinentes e gate
Electron sobre o código final antes de declarar a fatia concluída. Baseline
funcional permanece `3ef6d11618f787dae6d197645d440a5775a60ad6`.

**Runtime E2E em 30/10/2026 — componentes Electron reais:** cofre `safeStorage`,
IPC Eventa, preload de produção, persistência e transporte próprios exercitados
em janela Electron 43.4.1 com perfil isolado e servidor HTTP local. **PASS Windows
real de componentes:** JSON/SSE, descoberta, duas credenciais sintéticas separadas,
modelo livre, vazio/HTTP/SSE seguros, cancelamento, prazo padrão (30 034 ms),
reinício com descriptografia e saída inesperada do renderer sem pedido/processo
remanescente. Não é gate do Launcher/Stage completo nem de modelo externo.
Corrigida espera infinita quando `cancel()` da fonte nunca resolve: prazo e
descarte agora continuam ativos e liberam o reader. RED 6 → GREEN 35 casos de
provider. Migração adicional do ID persistido `lm-studio` com endereço explícito;
sem endereço preserva executor/default legado, endereço inválido não faz fallback.
**PASS automatizado:** núcleo 62, stores 377, Chromium 13, lint, typechecks e build
Stage. Nenhuma chamada externa ou chave real; seis Core preexistentes preservados.
**Independência parcial:** configuração/ativação/dispatcher, Core/xsAI, outros
protocolos, voz e avatar continuam necessários. Baseline funcional inalterado.
Relatório/matriz/roteiro: `docs/product/RELEASE-WINDOWS-2026-10-30-RUNTIME-E2E.md`.
**Próximo item:** configuração própria de transporte/protocolo com compatibilidade
dos registros antigos; depois adapter de protocolo adicional com fixtures. Gate
do Stage completo/serviço externo e instalador continuam **NÃO EXECUTADOS** nesta
rodada; não remover AIRI nem declarar a release pronta.

**Runtime próprio de providers em 30/10/2026 — primeira fatia:** implementados
contratos, registry, cache, HTTP/SSE, descoberta, texto, cancelamento, prazo e
descarte em `lia/core/src/providers/`, sem imports AIRI/SDK. O ID genérico
persistido `openai-compatible`, com endpoint explícito, usa esse transporte no
chat real via ponte local do host; não chama a fábrica AIRI nesse ramo. Teste
com Core/xsAI reais comprovou texto/espaços e duas rodadas de ferramenta com
credencial por requisição; rede simulada. Servidor HTTP local real confirmou
API nativa sem SDK. Corrida de factory antiga após troca de endereço corrigida
com contraprova. **PASS:** núcleo 56, stores 371, UI Chromium 11, Web Platform
nativa Chromium 2, lint, typechecks e build Stage. Seis Core preexistentes
preservados e excluídos da entrega. Baseline Windows inalterado.
**Independência permanece parcial:** Core/xsAI, dispatcher/config/ativação do
Stage, outros IDs e voz/visão ainda legados; nenhum Stage UI compartilhado foi
alterado. Modelos reais, janela Electron neste fluxo, hardware e instalador
**NÃO EXECUTADOS**. Relatório/matriz:
`docs/architecture/LIA-PROVIDER-RUNTIME-2026-10-30.md`.
**Próximo estágio:** configuração própria de transportes, preservando os registros
antigos, e adapters de protocolos adicionais com fixtures antes de ampliar a
migração. Não remover AIRI nem declarar o chat inteiro independente.

**Modelos livres em 29/10/2026:** removida coerção de IDs fora do catálogo no
editor de serviço/modelo. Principal e reserva aceitam IDs manuais; sugestões
locais e descobertas são opcionais, com estados pt-BR/en, debounce, deduplicação
e descarte de respostas antigas. Chaves de rascunho/vault continuam transitórias.
Teste de conexão agora envia o modelo escolhido em uma requisição de **texto**,
sem exigir listagem; não aprova ferramentas ou imagem. Salvar ativa a preferência
pelo mecanismo existente e preserva campos opcionais do documento (`brain` e
`setup` eram descartados pelo handler anterior, reproduzido antes da correção).
**PASS automatizado:** stores/lia 365, browser 11, persistência/lifecycle 11;
lint de 13 arquivos, vue-tsc, build i18n e build Stage. Sem alteração no runtime
compartilhado Stage UI, dependências ou schema. **NÃO EXECUTADO:** serviço/modelo
real, reinício instalado e gate Windows completo; nenhuma chamada externa nesta
rodada. Seis Core preexistentes preservados; baseline funcional inalterado.
Evidências e lista de arquivos: `docs/product/MODELOS-LIVRES-2026-10-29.md`.
**Próximo passo desta entrega:** gate Windows com serviço autorizado e limites
explícitos; rotas Brain por envio continuam tendo precedência quando configuradas.
Não retomar remoção AIRI nem alterar políticas de roteamento nesta entrega.

**Governança de arquitetura em 28/10/2026:** `AGENTS.md` ganhou a **§99 —
Independência arquitetural do AIRI**, que passa a ser a direção permanente e
prevalece sobre qualquer documento anterior. A Lia é o produto; o AIRI é
referência técnica externa. Foram corrigidas 22 passagens que ainda tratavam o
AIRI como base ou stack (§1, §6, §7, §8, §16, §31, §34, §36, §54, §73, §74, §75,
§78, §86, §92, §94, §95, §96, §98.3, §98.4, §98.18), e a §99 é nova.
`LIA-ARCHITECTURE.md` recebeu nota de supersessão e
segue como registro histórico. Tarefa **documental**: nenhum código, dependência,
lockfile, build ou instalador alterado; `airi/` intocado. Plano atualizado em
`docs/architecture/AIRI-DECOUPLING-PLAN-2026-10-28.md` (A1 concluída, C1
resolvido, B0 adicionada).

**Investigação de independência em 28/10/2026:** mapeado o que falta para remover
`airi/` com segurança. Nada foi alterado. Fatos: `airi/` são **5 687 dos 5 906**
arquivos rastreados (96%) e **580 MB**, dos quais 465 MB são a documentação do
próprio AIRI, sem uso pela Lia. Launcher e `@lia/core` **não importam nada do
AIRI** — a dependência real é o Stage, que **é** o app AIRI (~260 mil linhas,
21 pacotes do workspace), e o instalador Windows é esse mesmo app rebatizado.
`@proj-airi/*` **não é publicado no npm** (404); `@xsai/*` e `@moeru/*` são (MIT).
Bloqueio principal: `AGENTS.md` §6–§7 manda **depender** do AIRI, o oposto desta
missão. Relatórios: `docs/architecture/AIRI-INDEPENDENCE-2026-10-28.md` e
`AIRI-DECOUPLING-PLAN-2026-10-28.md`.

**Análise comparativa em 28/10/2026 — AIRI estável:** consultada a stable
**`v0.13.0`** (`3c4aca209330f1a78fe7288e8c4ca75639cd10e6`); a Lia permanece em
**`v0.12.0-beta.5`** (`2c1e223`), com **529 commits** de distância e **zero**
merges de subtree desde a integração. Nenhum código foi integrado nesta tarefa.
Três itens classificados como *Vale aproveitar*: grapheme clusters no TTS
(**defeito presente** em `tts-chunker.ts:72`), IPC uma vez por request
(`onlySameWindow`, já disponível no `eventa` 1.0.0 fixado) e resolução de
caminhos de renderer/preload num só lugar. O item de maior prioridade é o TTS.
Relatório: `docs/architecture/AIRI-UPDATE-REVIEW-2026-10-28.md`. Nada foi
compilado nem executado; conclusões vêm de leitura e comparação de arquivos.

**Entrega funcional de 28/10/2026 — Home:** ação **Encerrar conversa** usa o
`stopStage()` existente, bloqueia duplicatas durante a parada e só mostra sucesso
quando a resposta confirma `stopped`. Erro seguro permite retry; PID histórico
não impede o caminho canônico de iniciar. Launcher: **247 PASS / 2 skips**;
Home em Chromium: **7 PASS**; lint, typechecks e build de produção PASS.
Windows: Launcher compilado + IPC/gerenciador reais com processo Node controlado
confirmaram iniciar, parar pela Home e reabrir sem duplicar a instância. Isso
**não aprova AIRI Stage, conversa, imagem ou voz reais**, NÃO EXECUTADOS nesta
rodada sem chamadas externas. Um descendente apareceu na segunda checagem
imediata e estava ausente depois; latência de saída não medida. Baseline mantido.
Seis Core preexistentes preservados e excluídos do commit. Evidências e comandos:
`docs/product/RELEASE-WINDOWS-2026-10-28-HOME-STOP.md`.
**Próximo item:** corrigir feedback de salvar em ConfigView (reload apaga a
mensagem), com regressão no componente e estados de carregamento/erro. A revisão
dos seis Core preservados continua separada; não os incluir em entregas da Home.

**Hardening Alethe em 28/10/2026:** editor com texto DOM inerte e URLs HTTP(S)
sem credenciais; reserva atômica de estimativas e diagnóstico de excedentes.
Chromium real: 1 PASS; orçamento: 10 PASS, incluindo processos Windows;
estrutura skills: 5 PASS. Sete referências reparadas. Tokens reportados seguem
posteriores à chamada, sem promessa de teto rígido. Não houve nova chamada de IA,
gate de produto ou promoção do baseline. Seis Core preexistentes preservados.
Relatório atual: `docs/architecture/ALETHE-HARDENING-2026-10-28.md`.
A restrição histórica do editor citada na auditoria abaixo é atualizada por este
relatório; não equivale a aprovação de sandbox adversarial ou de todos providers.

**Auditoria em 28/10/2026:** inspecionadas 21 skills raiz e 28 AIRI, incluindo
Alethe 19 integrado em `a0e56fa8`. Nenhuma funcionalidade nova nesta tarefa.
Seis arquivos Core preexistentes continuam modificados e excluídos dos commits
da auditoria. A regra permanente de commit/push em AGENTS.md substitui a antiga
proibição de push nesta branch, preservando baseline e demais salvaguardas.
Resultados e pendências em `docs/architecture/AGENT-SKILLS-AUDIT.md`.
Teste estrutural das skills: 5 PASS após 10 subfalhas iniciais. Alethe: um
worker CLI real read-only, soma 5, processo encerrado e relatório recuperado.
Limites: tokens reportados não são teto por chamada; editor HTML não aprovado
para playbooks não confiáveis; gates do aplicativo não executados nesta auditoria.
Na auditoria, o próximo trabalho de produto era revisar os seis Core preservados;
pendências de skills/editor exigem correção e validação próprias, sem remover AIRI.

| Item | Valor |
| --- | --- |
| Branch | `arena/01a10290-lia-project`; tip sempre via `git rev-parse HEAD` |
| Baseline funcional Windows | `3ef6d11618f787dae6d197645d440a5775a60ad6` — **não promover commit posterior** |
| `main` | `db99c709059a6d074b18361bfb32c9f144620632` — sem merge |
| Fase | **8.0D aberta**, gate de conteúdo da imagem ainda FAIL; 8.0E não iniciada |
| Plano local | `docs/product/PLANO-FINALIZACAO-LIA.md` (o caminho em `docs/project/` não existe) |
| Independência do AIRI | `lia/` criado: `core` (contratos, **26 testes**), `stage` (**9**), `launcher` (**8**) — ver a seção *Independência do AIRI*, abaixo |

### Independência do AIRI — 27/10/2026

Medido contra um clone limpo do `moeru-ai/airi` em `2c1e223`
(`v0.12.0-beta.5`), **fora** da árvore do repositório:
**353 arquivos criados pela Lia, 95 do upstream modificados, 0 removidos.**

O commit-base deixou de ser desconhecido — era a única pergunta de proveniência
em aberto, e a resposta já estava em `docs/upstream/AIRI-INTEGRATION.md` §1. O
registro em `docs/airi-modificacoes-registro.md` §1 foi corrigido.

**Código novo em `lia/`** — ao lado de `airi/`, jamais dentro, e **fora** do
`pnpm-workspace.yaml` do AIRI:

| Módulo | Conteúdo | Testes |
| --- | --- | --- |
| `lia/core` | `@lia/contracts`: ciclo de vida + protocolo, **zero dependências** | 26 PASS |
| `lia/stage` | host do Stage com plataforma injetada; `index.ts` é o único que importa Electron | 9 PASS |
| `lia/launcher` | decisão `packaged` × `development` em função pura | 8 PASS |

**Isto NÃO é o Stage pronto.** Abrir janela, renderizar personagem e encerrar
sem órfão no Windows estão **NÃO EXECUTADOS** — o ambiente do agente não tem
display nem binário do Electron. Teste unitário verde não é o gate visual.

**Achado que condiciona o resto:** a Lia hoje não é um app separado do AIRI, é
o AIRI com 353 arquivos injetados — 165 deles dentro de
`apps/stage-tamagotchi`, e com alterações em `packages/core-agent` e
`packages/stage-ui`, que são compartilhados e seriam sobrescritos por um
`subtree pull`.


**Windows real comprovado nesta rodada de 20/10/2026:**

- `Lia.bat` original → Launcher → Conversar → build concluído → Node real →
  Stage visível. Encerramento gerenciado observado e processos removidos.
- Chat: corrigida seleção por janela; nova conversa manteve a resposta **42**.
- Stream vazio agora produz erro em pt-BR e terminal `failed`, com retry e
  rascunho/anexos preservados. Não aprovar apenas o HTTP 200 do serviço.
- **A2 / M3.1 concluído:** quatro imagens recusadas pelo limite do modelo (3),
  aviso em pt-BR, texto e quatro prévias preservados, zero requisições do prompt
  sintético ao serviço. Contagem inclui histórico elegível e cobre envio/retry/
  captura de voz. Retry antigo sem ID mantém alvo por índice e passa pelo preflight.
- Voz B1/B1.1 continua PASS **histórico**, sem novo teste humano de microfone.

**Automatizado final da A2:** Core 353 testes, serviços de autoridade 76,
browser 15, Launcher 247 + 2 skips, Node 267, Python 487 casos/10 skips:
**PASS**. Lint dos arquivos alterados, typechecks Core/Stage e build Core: PASS.
A1 concluído: 11 casos novos da política real, 15 aprovados; opt-out e preferência
intactos. Isso não aprova failover E2E contra serviços reais.
Python teve FAIL intermitente em limpeza de fixtures (WinError 32/5), inclusive
na repetição após A1; a repetição após A2 passou em 272 s. Detentor/causa não
identificados; não ignorar, aumentar timeout ou declarar esse problema resolvido.

**Compatibilidade Spark corrigida:** comparação mínima sem Persona/histórico,
mesma imagem/SSE/limite 128: schema Spark com strict=true → stop vazio/um EOS;
strict=false → descrição correta. Mantidos schema e ferramenta, validação Zod
local antes do despacho e contrato interno de broadcast. Sem hardcode de modelo.
29 testes dirigidos, lint e typecheck Stage UI PASS. Build de produção Stage PASS;
Node 267 e Launcher 247 + 2 skips PASS nesta repetição.
Python após Spark teve FAIL de limpeza. O checkout recebeu posteriormente
limpeza resiliente e evidência de cinco repetições aprovadas. **Preflight de
21/10:** Python 495/10 skips PASS, Node 267 PASS, Launcher 247/2 skips PASS e
core-agent 144 PASS; instalação e builds de pré-requisito PASS. Isso não prova
quem detinha os handles antigos. O contrato de três chunks do commit `9267a50`
não reproduzia a perda de espaço. Em 22/10, um teste com deltas unitários
reproduziu no harness real: a guarda `trim()` descartava whitespace isolado.
Correção mínima aprovada com RED → GREEN e contraprova contra a guarda antiga.
Conteúdo, slices, histórico e hooks preservam espaços/quebras. 145 testes
core-agent, 255 Chat/Stage UI, 15 browser; lint, typecheck e build PASS.
Python 496/10 skips, Node 267, Launcher 247/2 skips PASS na repetição.
Windows com **transporte SSE sintético** mostrou palavras separadas e conteúdo
salvo exato; sonda restaurada. Não equivale a novo gate do serviço/modelo/voz.

**Bloqueio de saída da 8.0D:** no Windows, as sete ferramentas foram mantidas e
a resposta voltou a aparecer, mas o retângulo foi chamado de quadrado: conteúdo
da imagem **FAIL**. Texto independente em nova conversa GPT-OSS mostrou **42**:
PASS Windows real. Também foi observada perda de espaço (“círculoazul”) e prévia
de raciocínio em inglês. Não promover gate nem baseline por sucesso do stream.
9router `http://localhost:20128/v1`: último reteste de envio manteve HTTP 401
`invalid_api_key` (catálogo era acessível). Nenhuma chave foi lida/impressa para contornar.

**Onde parou:** A1 e A2 concluídos; A3 (matriz inicial) criado e atualizado com
estados conservadores. Cloud Sync v1 (A4) e fatiamento de instruções (A5) pendentes.
**Organização em 21/10:** fixtures em `Tests/tmp/`; saída de QA avulsa e staging
de benchmark em `Tests/artifacts/`. 157 arquivos legados movidos com SHA-256
conferido; 14 diretórios vazios arquivados sob `Tests/tmp/legacy-20261021/`.
Raiz sem `.devkit-*`. Runtime e dados de usuário preservados.
Validação final: Python 496/10 skips, Node 267 e Launcher 247/2 skips PASS;
sem novas fixtures residuais. Lint de ferramentas da raiz BLOCKED por falta
de configuração ESLint aplicável (exit 2); não foi declarado PASS.

**Reteste real em 22/10:** primeiro pedido BLOCKED 413 (7006 > 7000 tokens de
entrada). Pergunta mais curta recebeu resposta, mas conteúdo FAIL: quadrado
em vez de retângulo e terceira forma inventada. PNG enviado intacto por hash,
842 bytes/240×160; sete ferramentas mantidas. Texto bruto errado já veio do
serviço. Whitespace preservado no store, inclusive três deltas só de espaços.
Texto independente: 42 visível, rota de texto e zero imagens no pedido, PASS
funcional; UX FAIL por reasoning inglês/placeholder. Sondas restauradas.

**Erros de envio concluídos em 22/10:** catálogo seguro antes da persistência,
exibição/cópia pt-BR/en reativa e legado sem reescrita. 111 testes dirigidos,
275 de regressão Chat, 13 browser; lint de 9 arquivos, typecheck Stage UI,
build i18n/Stage PASS. Windows com transporte sintético: 413 seguro na tela/store,
rascunho preservado, retry 200 concluído; duas requisições e sondas restauradas.
Python 496/10 skips, Node 267 e Launcher 247/2 skips PASS. Um console.error
bruto antigo no Core segue pendente.

**Reasoning concluído em 23/10:** janela Chat recebe marcador gerenciado pela
autoridade já usada na principal; política explícita de apresentação não depende
de snapshot. Flag desenvolvedor reativa, histórico/stream intactos e standalone
preservado. RED funcional, contraprova e correção de regressão standalone na
revisão; 22 browser dirigidos, 11 contratos e 18 browser de regressão PASS.
Lint de 8 arquivos, typechecks Stage/Stage UI e build Stage PASS. Typecheck teve
TS2307 de pré-requisito em execução intermediária; repetição com dist estável
passou, sem atribuir causa confirmada à concorrência.
Fixtures do host agora fornecem contexto real (28 PASS, lint +2 arquivos).
Fixtures antigas do reporter foram corrigidas em commit separado para emitir
resposta real no mock (12 PASS), preservando política/asserções. Tipo usa API
pública do Stage UI após corrigir import TS2307. Stage Node completo final:
1798 PASS/4 skips em 144 arquivos; falhas intermediárias preservadas no relatório.
Python 496/10 skips, Node 267 e Launcher 247/2 skips PASS. Windows real sem transporte de teste:
resposta 42, raciocínio salvo e ausente do DOM, flag false e placeholder pt-BR;
captura aprovada. Sessão encerrada às `2026-10-23T12:54:23.461Z` em 584 ms,
Launcher exit 0, Electron do checkout ausente. Baseline inalterado.

**Próximo item exato:** proteger logs brutos de falha de envio do Core,
incluindo orquestrador, promises/callbacks do llm-service e parser de resposta.
Preservar identidade da rejeição, sinks e estados terminais, com sentinelas
sintéticas em testes antes da correção. Gate de conteúdo da imagem continua
FAIL; loop real de ferramentas pendente. A sonda de conexão atual só usa ping
e não aprova loop.
Continuar as pendências da 8.0D antes
de avançar Launcher/presença/release. Não alterar fallback, Persona ou secrets.

Execução de QA de 23/10 encerrada normalmente às `12:54:23.461Z` em 584 ms;
Electron do checkout ausente. O gate de apresentação desta rodada não usou
sonda de transporte. Evidências locais em `Tests/runs/release-20261022/`.
Relatório atual, arquivos, comandos e DoD em
[`RELEASE-WINDOWS-2026-10-23.md`](../product/RELEASE-WINDOWS-2026-10-23.md).
Histórico de imagem e erros no relatório de 22/10.
Instalador/instalação limpa NÃO EXECUTADOS; release incompleta, baseline inalterado.

**Restrições de continuidade:** o preflight em `20b9da7` encontrou árvore limpa;
o plano está versionado. Sem reset/clean/rebase/merge, nova branch ou
mudanças em `Lia.bat`/`DevKit.bat`.
Push normal somente na branch acordada, seguindo a regra permanente de AGENTS.md.
**Quanto falta:** [`QUANTO-FALTA.md`](QUANTO-FALTA.md). **Antes de código:** §6.

---

## 1. Repositório, branch e baseline validado

| Item | Valor |
| --- | --- |
| Repositório | `BloomRX/Lia-Project` |
| Branch de trabalho | `arena/01a10290-lia-project` |
| **Último commit funcional validado em Windows** | `3ef6d11618f787dae6d197645d440a5775a60ad6` |
| `main` | `9c7ac18` — **não recebeu merge**; 1 commit documental à frente de `db99c70` |
| Prefixo de código | tudo sob `airi/` |
| Máquina de desenvolvimento/teste | Ryzen 5 5500 · AMD RX 580 8 GB · 16 GB RAM — perfil de compatibilidade importante; **nunca** otimizar a arquitetura exclusivamente para ela (migrado da §88 do `AGENTS.md`) |

**Atenção:** a branch contém código funcional **posterior** ao baseline acima — a rota
Brain multimodal da Phase 8.0D-M1, o bootstrap de roteamento da Phase 8.0D-M2 e a retenção
de turno falho da Phase 8.0D-M3 (seção 5). O reteste Windows da M2 **provou** o bootstrap
gerenciado do Brain e a seleção de rota (`mode=absent` → `automatic`; Qwen selecionado;
`initialRouteOverride*` observado na execução). O que continua **pendente** é o gate de
conteúdo da imagem: entender a imagem de fato, com resposta correta. O baseline só avança
quando um commit passar por esse gate Windows; até lá ele permanece `3ef6d11`.

### O tip da branch não é registrado aqui

A branch pode conter commits documentais posteriores ao baseline funcional, então
qualquer SHA de tip gravado neste arquivo nasceria obsoleto no commit seguinte. **O tip é
sempre verificado dinamicamente no preflight**, nunca lido deste arquivo:

```bash
git rev-parse HEAD                                            # tip local
git ls-remote origin refs/heads/arena/01a10290-lia-project    # tip remoto (devem bater)
git fetch -q origin main && git rev-list --count FETCH_HEAD..HEAD   # à frente de main
git status --porcelain | wc -l                                # deve ser 0
```

Pelo mesmo motivo **não existe contagem fixa de commits à frente de `main`** neste
arquivo: ela muda a cada commit e deve ser calculada no preflight. O que este arquivo
fixa são apenas duas coisas — o `main` de referência (`db99c709…`, válido enquanto
`main` não se mover) e o baseline funcional validado.

### Baseline funcional validado

`3ef6d11618f787dae6d197645d440a5775a60ad6` — **B1.1 / last Windows-validated functional
commit**.

É o último commit **de código** que passou pelo gate de runtime real. Commits posteriores
na branch podem ser puramente documentais; eles não alteram o baseline e não precisam
atualizar este arquivo. Quando um novo commit de código passar por um gate real novo, o
baseline passa a ser ele.

Commits funcionais da fase atual, do mais antigo ao mais recente:

```
d819397  phase 8.0D: derive final route conformance facts
8ddcbd2  phase 8.0D: preserve image attachments on retry
9ad9119  phase 8.0D: preserve voice turn fidelity
27ba585  phase 8.0D: bootstrap Lia-managed transcription      <- B1
3ef6d11  phase 8.0D: harden managed microphone bootstrap      <- B1.1 / last Windows-validated functional commit
```

**Nenhuma sessão deve criar outra branch, fazer merge em `main` ou abrir PR por conta
própria.** A branch de trabalho é fixa por sessão.

---

## 2. Cadeia de voz — WINDOWS E2E PASS

```
Lia.bat → managed STT → microphone → transcription → D2B12 → Brain → response → Kokoro TTS
                                     = WINDOWS E2E PASS
```

Confirmado pelo usuário em Windows real, rodando o commit `3ef6d11`, pelo fluxo normal:

- Lia iniciada por `Lia.bat`, sem nenhum passo manual;
- **nenhuma** configuração em AIRI Settings > Hearing;
- microfone/Hearing funcionou automaticamente;
- o usuário falou e a fala apareceu transcrita na interface, abaixo da Lia;
- o transcript entrou no fluxo normal de conversa;
- Lia respondeu;
- a resposta foi reproduzida por TTS.

### O que isso significa, em fatos

| Fato | Estado |
| --- | --- |
| **B1 — managed STT landed** | `27ba585` |
| **B1.1 — microphone bootstrap hardening landed** | `3ef6d11` |
| **Windows E2E** | **PASS confirmado em runtime real** |
| STT em produção | Groq, definição OpenAI-compatible, modelo `whisper-large-v3-turbo` |
| Hearing no modo **Complete** | configurado **automaticamente** pelo Launcher |
| Seleção manual de STT pelo usuário | **não é necessária** |
| Web Speech | **apenas diagnóstico histórico — NÃO é fallback** |
| Voice → D2B12 → Brain → TTS | **validado em runtime real** |

### Blocker encerrado — não reabrir

O blocker "microfone não habilita / fala não transcreve no Windows" está **encerrado**.

**Não reabrir sem nova evidência concreta de regressão** — ou seja, um novo
comportamento observado em Windows real, com o log do console do renderer do Stage.
Não reabrir por leitura de código, por suspeita estática, nem por teste automatizado
isolado: os testes passam e o runtime real também passa.

---

## 3. Como o Hearing gerenciado funciona (para não quebrar)

Autoridade de produto: o **Launcher** decide o STT e escreve o documento canônico
`lia-product.json`. O renderer do Stage **lê** essa decisão por IPC read-only e a projeta
nos stores do AIRI. Não existe setter de STT no renderer.

- `packages/lia-core/src/product/config.ts` — schema canônico, **sem nome de vendor**.
- `apps/lia-app/src/main/lia-host.ts` — `ensureSttReadyForConversar()` roda antes de
  `stage.start` e grava `voice.stt.preferred`.
- `apps/stage-tamagotchi/src/renderer/stores/lia/hearing.ts` — projeta o alvo canônico e
  faz o bootstrap do microfone.
- `apps/stage-tamagotchi/src/renderer/stores/lia/provider.ts` — alias de credencial
  **somente no caminho de leitura**.

Invariantes que B1/B1.1 estabeleceram e que valem como contrato:

- `voice.enabled === false` é **opt-out absoluto**: nunca chega ao handshake de permissão.
- O microfone **não é religado** depois que o usuário o desliga de propósito.
- O one-shot do bootstrap é consumido **por sucesso**, não por tentativa.
- Não existe watcher de microfone no store de Hearing.
- Nenhuma chave, áudio, transcript, `deviceId` ou label de dispositivo é logado ou
  persistido. Diagnósticos são metadata-only, prefixo `[LIA-HEARING]`.
- O modo de transcrição é **segmentado** (fala → pausa → texto), não palavra a palavra:
  é o caminho `startAutoSegmentation()`, e é o comportamento correto.

---

## 4. Estado da validação automatizada

Números da Phase 8.0D-M3 (retenção de turno falho + roteamento pelo prompt efetivo).
**Teste automatizado verde não é gate de runtime** — ver a seção 5 para o gate Windows
pendente.

| Verificação | Resultado |
| --- | --- |
| Stage `vitest run --project node` | 142 arquivos, **1757 passed**, 1 skipped |
| `@proj-airi/stage-ui` `--project node` | 151 arquivos, **1095 passed** |
| `@lia/core` | 28 arquivos, **353 passed** |
| `@proj-airi/core-agent` | 13 arquivos, **142 passed** |
| `@lia/lia-app` | 19 arquivos, **202 passed**, 2 skipped |
| typecheck `stage-tamagotchi` | **0 `error TS`** |
| typecheck `stage-ui` / `@lia/core` / `core-agent` / `@lia/lia-app` | **0 `error TS`** |
| `pnpm lint` (sem `--fix`) | **0 warnings, 0 errors em 3301 arquivos** |

Mutation tests (cada mutação restaurada e confirmada por `md5sum -c`):

| Mutação | Falhas |
| --- | --- |
| **M3** marcação da cauda do envio falho desativada em `executeSend` | **6 de 7** testes de exclusão; a requisição seguinte volta a levar **4 imagens** em vez de 1 — exatamente o `Too many images` do Windows |
| **M3** contribuição do histórico efetivo removida de `hasImageInput` | **3**; o retry só-texto sobre histórico com imagem volta a resolver **`openai/gpt-oss-120b`** em vez de `qwen/qwen3.8-27b` |
| **M3** filtro de `role: 'error'` removido da projeção | **5** (3 core-agent + 2 stage-ui); a bolha de erro volta a entrar no prompt do provider |
| **M2** chamada `ensureBrainReadyForConversar(snapshot)` removida de `conversar()` | **10 de 11** testes do ciclo de vida gerenciado |
| **M2** sonda de elegibilidade + gate de identidade do engine removidos | **1** (o teste “provider que o Brain não atende não fabrica automatic”) |
| **M2** chamada `decisionLog?.(decision)` removida da ponte | **3** (s1, s2, s3) |
| **M2** bloco `initialRouteOverride*` removido do formatador | **3** (m1, m2, m5) |
| **M1** `imageInput: true` removido do Qwen | 13 (8 lia-core + 5 Stage) |
| **M1** segunda rota removida da política | 12 (gates 3, 4, 5, 6, 6c, 8 + testes de política) |
| **M1** transporte do attachment até a request removido | 2 (gate 7 + o teste de attachments pré-existente) |

Comandos (a partir de `airi/`):

```bash
cd apps/stage-tamagotchi && npx vitest run --project node [arquivo]
cd packages/stage-ui && npx vitest run --project node [arquivo]
npx vitest run packages/core-agent          # a partir de airi/; @proj-airi/core-agent não tem script test
NODE_OPTIONS=--max-old-space-size=3072 npx vue-tsc --noEmit -p tsconfig.json   # em apps/stage-tamagotchi
pnpm lint
```

Armadilhas de tooling que continuam valendo:

- em `apps/stage-tamagotchi` passar **sempre** `--project node` (o default roteia para
  `browser`/chromium, ausente aqui);
- `vue-tsc` estoura heap no padrão — usar `NODE_OPTIONS=--max-old-space-size=3072`;
- `pnpm typecheck` na raiz **não completa** neste ambiente: nunca declarar como PASS;
- nunca `eslint --fix`;
- o ambiente **reverte sozinho**: conferir `git status`/HEAD no início de toda rodada e
  re-clonar da URL do GitHub na branch correta quando necessário.

### Validação automatizada do PROMPT-42 (12/11/2026)

| Verificação | Resultado |
| --- | --- |
| `lia/core` (`node --experimental-strip-types --test test/*.test.ts`) | **105 passed**, 0 fail |
| `@lia/lia-app` (`vitest run`) | 36 arquivos, **345 passed**, 0 skipped |
| `@lia/lia-app` typecheck (`tsc --noEmit`) | **0 erros** |
| Novos: política de escrita da seleção | **10 passed** |
| Novos: integração de autoridade única Launcher×Stage | **7 passed** |
| Novos: baseline de segurança / preload puro | **3 passed** |
| Stage `provider-config-service` (arquivo existente) | **1 passed** |
| Stage `vue-tsc` | **NOT RUN** — binário ausente no install filtrado desta sessão |
| Windows (sandbox, AF-1 na tela, tool calling) | **NOT RUN** |

### Validação automatizada do PROMPT-39 (12/11/2026)

| Verificação | Resultado |
| --- | --- |
| `@lia/contracts` (`node --test test/*.test.ts`) | **98 passed**, 0 fail |
| `@lia/lia-app` (`vitest run`) | 29 arquivos, **301 passed**, 2 skipped |
| `@lia/lia-app` typecheck (`tsc --noEmit`) | **0 erros** |
| build do Launcher (`main`/`preload`/`renderer`) | **PASS** |

Não há gate de runtime novo: o roteiro Windows de 9 passos do AI Settings não foi
executado. Ver o relatório da rodada para o detalhamento.

### Decisão de runtime e fronteiras (12/11/2026)

| Verificação | Resultado |
| --- | --- |
| Decisão arquitetural registrada | **PASS** (Cenário C — híbrido, Electron retido) — decisão, não gate |
| Core/contratos sem Electron | **PASS** (teste `runtime-boundary`) |
| Renderer sem Node/Electron e Main com superfície limitada | **PASS** (mesmo teste) |
| Sete evidências do PROMPT-42 | 4 providas + 2 parciais (sem medição comparável); protótipo **NOT RUN** |
| Medição C0–C4 e protótipo de runtime único no Windows | **NOT RUN** |
| Gate de Arquitetura | **ABERTO** — contrato de host não substitui medição |
| Migração | **NÃO AUTORIZADA** nesta rodada |


### Contrato de host e segurança do IPC (12/11/2026)

| Verificação | Resultado |
| --- | --- |
| Contrato de host versionado (`@lia/contracts`) | **PASS** — 7 testes |
| Fronteiras Core/renderer/Main | **PASS** — `runtime-boundary` (5) |
| Autoridade única da seleção (Launcher) | **PASS** — `ai-selection-authority` (5) |
| Superfície IPC revisada (26 canais) | **PASS** — `ipc-surface` (7) |
| Sanitizador de credenciais do renderer | **PASS** — 5 casos |
| AF-1: política de escrita única no Stage | **PASS offline** — 17 testes; janela real NOT RUN |
| AF-1b: tela legada do Launcher ainda escreve a seleção sem catálogo | **RESIDUAL** — falha fechada no start; decisão de produto + Windows |
| AF-3/SEC-1: `sandbox: true` no Launcher | **PASS offline** — 3 testes; boot real NOT RUN |
| Gate Windows / runtime | **NOT RUN** |


---

## 5. Estado da 8.0D e a rota multimodal (Phase 8.0D-M1 / M2)

> **Status do gate Windows da M1: FAIL / NÃO VALIDADO.** O Qwen **não chegou a
> executar** — não falhou: não foi testado. Ver “Primeiro gate Windows da M1” abaixo.
> O baseline funcional **não avança**; continua `3ef6d11`.

Conforme `docs/product/lia-ui-implementation-roadmap.md`, a família de fases é
`8.0A → 8.0J` e o trabalho atual está em **8.0D — First Multimodal Brain Adapter**.

A reconciliação curta dos critérios de 8.0D **já foi feita** (auditoria read-only aceita).
Resultado, com a Phase 8.0D-M1 já aplicada:

| critério | status | observação |
| --- | --- | --- |
| text conversation | **DONE** | validado em Windows real no baseline `3ef6d11` |
| image/screen understanding | **IMPLEMENTADO, bootstrap+rota PROVADOS em Windows, gate de conteúdo da imagem PENDENTE** | rota Qwen (M1) + bootstrap de roteamento (M2, provado em Windows) + retenção de turno falho (M3). Falta o sucesso do turno de imagem no provider. Ver abaixo |
| audio understanding ("where supported") | **NOT STARTED** | o candidato aprovado é text+image; B1/B1.1 é STT *antes* do brain, não áudio nativo no brain |
| tool calling | **PARTIAL** | transporte + gate de compatibilidade provados no seam da Lia; o *loop* completo pertence ao `@xsai/stream-text` e segue como item de closure |
| latency | **NOT STARTED** | nenhuma medição existe; o contrato de telemetria exclui timing por desenho |
| region/network impact | **NOT STARTED** | nenhuma referência no escopo Brain |
| failure behavior | **PARTIAL** | failover real registrado e classificado; a **retenção de turno falho** foi corrigida na M3 (um envio que falhou não participa mais do contexto de provider futuro). Teste dirigido da política real PASS em 20/10/2026 (15 casos, incluindo 11 novos); recuperação E2E contra serviços reais NÃO EXECUTADA |
| default não medido no alvo | **PARTIAL** | medido só pelo E2E de voz |

### O que a Phase 8.0D-M1 entregou

Uma rota Brain **realmente multimodal**, sem substituir o brain textual:

- engine `groq`, agora com **dois** modelos: `openai/gpt-oss-120b` (textual, primeira rota)
  e `qwen/qwen3.8-27b` (visão, segunda rota);
- o engine declara o **superset** de capabilities; cada modelo declara as suas. É o
  contrato que já existia (`routes.ts`/`resolver.ts` julgam engine **e** modelo pelos
  próprios descritores), não um contorno;
- um turno que exige `imageInput` torna o GPT-OSS inelegível e resolve para o Qwen **por
  capability**, através da política declarada — sem heurística de filename, prompt,
  provider ativo ou UI;
- turno **sem** imagem continua resolvendo para `openai/gpt-oss-120b`; o Qwen nunca é
  promovido por acidente;
- mesma credencial Groq, mesmo provider, nenhuma key nova, nenhum provider novo,
  `activeProvider`/`activeModel` globais intactos;
- Voice/STT/TTS intocados (gate automatizado pinça as identidades do B1/B1.1).

O transporte de imagem já existia e é **agnóstico de modelo**:
`core-agent/src/runtime/chat-orchestrator-runtime.ts` monta partes `image_url` em data URL
base64, e `sanitizeMessages` as preserva enquanto `streamOptionsContentArrayCompatibilityOk`
é verdadeiro (default por model key). Limite publicado do modelo: **3 imagens** por turno,
cada uma contando 2048 tokens de entrada.

### Primeiro gate Windows da M1 — **FALHOU** (evidência real)

O usuário rodou o fluxo normal em Windows (`Lia.bat` → Conversar), anexou uma imagem e
enviou o prompt determinístico. Resultado:

```
Remote sent 400 response: {"error":{"message":"messages[9].content must be a string",
"type":"invalid_request_error","param":"messages[9].content"}}
```

e, no log do Launcher/Stage para os mesmos envios lógicos:

```
status="noBrainRouteSelected"  attempt0.providerId="groq"
attempt0.modelId="openai/gpt-oss-120b"  → terminal failed
```

Ou seja: **o Qwen não foi executado**. O turno com imagem caiu na rota globalmente ativa
(GPT-OSS), e o Groq rejeitou o array de conteúdo.

**Causa raiz exata — provada por execução, não por leitura de código.** Rodando o código
de produção real do `@lia/core` (catálogo de produção + política de produção +
`decideBrainRouteFromProductState`) sobre o documento canônico que um Launcher normal
produz:

| estado do documento | turno com imagem | `routeOverride` |
| --- | --- | --- |
| como o Launcher deixa (`brain` ausente) | `{"status":"modeUnspecified"}` | `undefined` |
| com `brain.mode="automatic"` | `automatic` / `selected` → `groq` + `qwen/qwen3.8-27b` | presente |

`readBrainRoutingMode` devolve `undefined` porque **nada no produto escreve `brain.mode`**:
`brainRoutingModeUpdate` não tinha nenhum call site de produção, `defaultLiaProductConfig`
não tem a chave `brain`, o Launcher não tinha nenhuma referência a `brain`, e não existe
IPC nem UI que grave o campo. `modeUnspecified` → sem rota → `resolveLiaBrainSendRouteCandidate`
devolve `undefined` → o envio mantém o provider/modelo ativo → a imagem chega a um modelo
textual.

**Dívida de compatibilidade separada (registrada, NÃO usada para mascarar o defeito):** a
string de erro do Groq `messages[N].content must be a string` **não** casa com nenhum dos
padrões de `CONTENT_ARRAY_RELATED_ERROR_PATTERNS` (`core-agent/src/runtime/llm-service.ts`),
que cobrem “invalid type: sequence, expected a string” e “expected/should be … string”.
Portanto o auto-degrade de content-array não dispara para essa variante. **Isto não foi
“corrigido” de propósito**: fazer um turno com imagem passar como texto-only seria um falso
PASS. O comportamento exigido continua sendo
`imageInput → Brain autoritativo → qwen/qwen3.8-27b → imagem chega ao provider`.

### O que a Phase 8.0D-M2 entregou (correção autorizada)

O menor bootstrap de produto possível, análogo em espírito ao STT gerenciado, e dono do
mesmo princípio: **o Launcher é a autoridade de configuração de produto**.

`ensureBrainReadyForConversar(snapshot)` em `airi/apps/lia-app/src/main/lia-host.ts`,
chamado em `conversar()` antes de o filho subir:

- `brain.mode` **explícito** é absoluto: `disabled` e `manual` nunca são sobrescritos, e um
  `automatic` existente é preservado sem regravação;
- **só** um modo ausente pode ser default, e só quando **todos** valem:
  1. existe chat provider configurado;
  2. o **Brain real de produção** — mesmo catálogo, mesma política, mesma decisão canônica
     que o Stage roda — **selecionaria** uma rota para um turno de texto simples em modo
     automático (a elegibilidade é **perguntada** ao roteador, nunca presumida);
  3. o engine dessa rota **é** o chat provider configurado (identidade engine↔provider,
     sem segunda tabela de mapping) — é isso que impede selecionar o Groq Brain para quem
     não o justifica;
  4. a credencial **existente** daquele provider está presente (só a presença; o valor nunca
     é lido, copiado ou logado);
- persiste pelo writer canônico (`brainRoutingModeUpdate`); sem mutação de config no
  renderer, sem tocar `activeProvider`/`activeModel`, sem B1/B1.1/STT/TTS, sem 8.0E;
- falha de escrita degrada honestamente: documento intacto, conversa segue, motivo emitido.

Não é uma segunda autoridade de roteamento: a decisão continua sendo do roteador canônico,
feita pelo Stage.

**Diagnóstico metadata-only adicionado** (para o próximo gate não precisar inferir nada):

| fato | onde |
| --- | --- |
| modo canônico recebido (owner do campo) | evento `lia-app.conversar-brain-mode mode=automatic\|manual\|disabled\|absent` |
| default aplicado / recusa e motivo | `lia-app.conversar-brain-defaulted mode=automatic` / `lia-app.conversar-brain-not-ready reason=…` |
| **status da decisão** + engine/modelo selecionados | linha nova `[LIA-BRAIN-DECISION]` (`brain-decision-diagnostic.ts`, dev-gated) |
| resultado do `routeOverride` autoritativo | campos `initialRouteOverride*` acrescentados ao fim da linha `[LIA-BRAIN-DIAG]` |

Nada de prompt, imagem, ferramenta ou credencial em nenhum deles.

### Gate de saída PENDENTE — Windows E2E visual

Testes automatizados verdes **não** são este gate. Roteiro exato:

1. abrir a Lia pelo fluxo normal (`Lia.bat`), sem configurar nada;
2. **anexar uma imagem** numa conversa;
3. perguntar algo **determinístico** sobre o conteúdo dela (ex.: texto legível na imagem,
   contagem de objetos, cor dominante);
4. confirmar que a rota usada foi **`groq` + `qwen/qwen3.8-27b`**;
5. confirmar que a resposta está **correta com base no conteúdo da imagem** — não uma
   resposta genérica plausível;
6. confirmar de passagem que um turno **só de texto** continua no GPT-OSS.

Provas de runtime a ler no log (todas metadata-only; **não** inferir nada
indiretamente desta vez):

| o que procurar | onde | o que significa |
| --- | --- | --- |
| `lia-app.conversar-brain-mode mode=…` | log do Launcher | modo canônico que este lançamento recebeu. Na primeira execução de um install existente espera-se `mode=absent`; da segunda em diante, `mode=automatic` |
| `lia-app.conversar-brain-defaulted mode=automatic` | log do Launcher | o default foi gravado (só na primeira execução) |
| `lia-app.conversar-brain-not-ready reason=…` | log do Launcher | o default foi recusado — o motivo está no próprio evento |
| `[LIA-BRAIN-DECISION] status=… selection=… selectedEngineId=… selectedModelId=…` | log do Stage | **status real da decisão**. Para o turno com imagem espera-se `status="automatic" selection="selected" selectedEngineId="groq" selectedModelId="qwen/qwen3.8-27b"` |
| `initialRouteOverrideStatus=… initialRouteOverrideProviderId=… initialRouteOverrideModelId=…` | fim da linha `[LIA-BRAIN-DIAG]` | o `routeOverride` autoritativo que a execução recebeu de fato |

`noBrainRouteSelected` **não** deve mais aparecer. Se aparecer, a linha
`[LIA-BRAIN-DECISION]` diz qual foi o status da decisão — não é preciso deduzir.

Só depois desse gate o baseline funcional avança e `image/screen understanding` pode ser
marcado DONE.

### O que a Phase 8.0D-M3 entregou — retenção de turno falho e roteamento pelo prompt efetivo

Duas falhas reais observadas em Windows depois que a M2 fez o Qwen finalmente executar:

1. `Too many images provided. This model supports up to 3 images`;
2. num turno posterior **só de texto**, `messages[9].content must be a string` com GPT-OSS.

A auditoria read-only (aceita em `a8900b7`) provou as duas por execução, e a causa raiz é
uma só: **o registro da conversa e o prompt do provider eram a mesma lista**. Um envio que
o provider rejeitou continuava durável, visível **e** projetado — então cada tentativa
falha de imagem doava a sua imagem ao pedido seguinte, e um turno só de texto herdava a
imagem de um turno antigo sem que o requisito de rota soubesse disso.

O que mudou:

- **`excludedFromProviderContext`** — campo **genérico** em `ChatHistoryItem`
  (`core-agent/src/types/chat.ts`). Ausente/`false` é o comportamento histórico. Só um
  `true` explícito retira a mensagem da projeção; UI, persistência e retry continuam
  vendo-a.
- **Uma única regra de contexto de provider** — `core-agent/src/messages/provider-context.ts`
  (`isProviderContextMessage`, `selectProviderContextMessages`,
  `countProviderContextImageParts`, `hasProviderContextImageInput`). É a **única**
  definição de “o que chega ao provider”, consumida pela projeção do runtime **e** pelos
  fatos de capacidade do Brain. A segunda definição que existia em
  `stage-ui/src/stores/chat.ts` (`toProviderHistory`, que alimentava o artist task) foi
  **removida** e passou a usar a mesma regra.
- **Marcação na fronteira de settlement** — `executeSend` marca a cauda que o envio lógico
  acrescentou **antes** de a bolha de erro ser acrescentada. Vale para **qualquer** falha
  terminal, com ou sem fallback resolver registrado; nada inspeciona o erro.
- **`role: 'error'` nunca entra no prompt** — filtrado na costura canônica de projeção.
  Uma bolha de erro deixa de ser reescrita como texto de usuário sintético nos pedidos
  seguintes.
- **Requisito de Brain pelo prompt efetivo** — `chatTurnFactsFromSend` recebe agora
  `providerHistory` (obrigatório em todos os call sites) e deriva `hasImageInput` da
  attachment atual **ou** do histórico ainda visível ao provider. Consequência aceita de
  produto: enquanto uma imagem bem-sucedida estiver no contexto efetivo, um turno novo só
  de texto **também** exige `imageInput` e vai para `groq` + `qwen/qwen3.8-27b`.

Nada foi achatado: nenhuma imagem histórica é convertida em texto nem removida
silenciosamente para “caber” num modelo.

**Não entregue nesta fase — dividido como 8.0D-M3.1:** o preflight do limite de **3
imagens** do modelo de visão. Expressar um limite numérico exige alargar o schema de
capacidades, que hoje é booleano por construção (`LiaBrainCapabilities`, nove campos, e
`satisfiesBrainCapabilities` compara `!== true`); o lugar natural é
`LiaBrainModelDescriptor.metadata`, hoje documentado como opaco e nunca lido pelo
registry. Fazer o registry lê-lo **é** o alargamento, então foi parado e reportado em vez
de alargado. A M3 já elimina a causa observada em Windows (imagens de tentativas falhas);
o teto continua real para **4 ou mais imagens bem-sucedidas** na mesma conversa, e o M3.1
deve rejeitar o envio **antes** do pedido com erro determinístico de produto — nunca
descartando imagens.

**Dívida de Cloud Sync registrada:** o Cloud Sync v1 envia texto puro para user/assistant,
partes de imagem não fazem round-trip e mensagens de erro são locais. Portanto a marca de
exclusão é autoritativa na **persistência local** e a semântica de turno falho **não é
plenamente representável entre dispositivos** no v1. A M3 não amplia o schema de wire e
não é uma migração de protocolo.

**Gate:** testes automatizados verdes **não** são este gate. O E2E multimodal em Windows
continua **NOT PASS**; o baseline funcional validado continua sendo `3ef6d11`.

### 8.0D-M3.0a — Stage invisível no Windows por `dist` obsoleto do core-agent

**O que aconteceu, observado no Windows real:** depois de puxar o código da M3, o Stage
abria como ícone na barra de tarefas mas **nada aparecia na tela** — janela presente,
invisível. Não era regressão de produto: era artefato de build obsoleto.

**Causa raiz (invariante quebrado):** *código-fonte do renderer e o `dist` compilado de
cada pacote de workspace que ele importa precisam estar consistentes quando o Stage dev
inicia.* A cadeia que quebrou:

- `@proj-airi/core-agent` publica pelo `dist/` compilado (`main: ./dist/index.mjs`), e
  `dist/` é **gitignored** (`airi/.gitignore`) — ou seja, nunca vem no pull;
- a M3 adicionou exports públicos novos (`selectProviderContextMessages`,
  `isProviderContextMessage`, `countImagePartsInMessage`, `countProviderContextImageParts`,
  `hasProviderContextImageInput`), re-exportados **em runtime** por
  `stage-ui/src/stores/chat/provider-context.ts` a partir do **código-fonte** do renderer;
- `Lia.bat → pnpm dev:lia → @lia/lia-app dev` reconstrói apenas `@lia/core`, e o Stage
  gerenciado roda `@proj-airi/stage-tamagotchi dev` = `install-electron && electron-vite dev`
  — **nenhum dos dois construía o core-agent**;
- com o `dist` pré-M3, o import falha no **link** ESM (`does not provide an export named
  'selectProviderContextMessages'`) antes de qualquer código rodar: nada monta, nada é
  logado, e como a janela é `transparent: true` o Stage fica só como ícone.

**Prova no Windows (executada pelo usuário):**
`findstr /C:"selectProviderContextMessages" packages\core-agent\dist\index.mjs` → **vazio**;
em seguida `pnpm -F @proj-airi/core-agent run build` → **o Stage abriu imediatamente**.
`dist` obsoleto, confirmado — não hipótese.

**Correção da M3.0a — e o seu limite real (corrigido pela M3.0b):**
`apps/stage-tamagotchi/package.json` — `dev` e `dev:xwayland` agora começam com
`pnpm -F @proj-airi/core-agent run build && `. Somente os scripts `dev` foram alterados:
`build`, `start`, `start:xwayland`, `app:build` continuam idênticos, porque release já é
ordenado pelo turbo (`build.dependsOn: ["^build"]` + a dependência `workspace:^` da
`stage-ui`). O contrato está pinado por
`apps/stage-tamagotchi/src/main/dev-build-contract.test.ts`, que **executa** a string real
do script num shell com comandos stub (ordem + abortar em falha) e roda módulos ES reais em
processo Node filho para provar a falha de link.

**Essa correção cobre APENAS o caminho manual** (`pnpm dev:tamagotchi`). Ela **não** protege
`Lia.bat → Conversar com Lia`, e a documentação desta seção afirmava que protegia — essa
afirmação estava **errada** e foi corrigida. O log de runtime do Windows mostrou o motivo:

```
lia-app.conversar-brain-mode mode=automatic
lia-app.stage-log spawn: node ...\apps\stage-tamagotchi\node_modules\electron-vite\bin\electron-vite.js dev
```

O `AiriStageManager` lança o entrypoint do electron-vite **diretamente com Node**, sem shell
e sem package manager (é a correção de ownership da Phase 7.2, e os testes existentes
assertam `command()` sem `pnpm`, `execPath`, `argv = [electron-vite.js, "dev"]`,
`shell === undefined`). Ele nunca lê o `package.json` do Stage. O run do Windows que abriu
só passou porque um `postinstall`/`build:packages` tinha acabado de rodar
(`@proj-airi/core-agent:build ✔ Build complete`) — ou seja, **não** é prova de frescor
durável no caminho gerenciado.

### 8.0D-M3.0b — pré-requisito de build no caminho gerenciado

**Invariante fechado:** `Lia.bat → Launcher → Conversar → pré-requisito de build garante o
artefato do core-agent → só depois de sucesso, spawn direto do electron-vite`.

**Implementação:** módulo novo `apps/lia-app/src/main/stage-build-prerequisite.ts`, chamado
dentro de `AiriStageManager.spawnStage()` — portanto **dentro da promise single-flight de
`start()`**, antes do spawn. Um duplo clique não dispara dois builds nem dois stages.

**Portabilidade no Windows (verificada, não suposta):** `execFile('pnpm', ...)` **não
funciona**. Medido aqui: `execFile('pnpm', ['--version'])` → `ERR ENOENT` (pnpm nem está no
PATH num workspace Corepack), e no Windows o shim é `pnpm.cmd`, que o Node recusa spawnar
sem `shell: true` desde o hardening CVE-2024-27980 — exatamente a rota DEP0190 que a Phase
7.2 removeu. Por isso o build roda **como o próprio Stage roda**: resolve o `bin` da
ferramenta como um ARQUIVO concreto e executa com `process.execPath`
(`node <tsdown>/dist/run.mjs`, cwd `packages/core-agent`). Um único caminho de código, sem
shell, sem PATHEXT, sem cmd.exe; o pré-requisito é um filho curto e aguardado, **nunca** o
processo owned.

**Ownership preservado:** o filho Stage continua `process.execPath [electron-vite.js, dev]`
com `shell` undefined. `applies()` é síncrono de propósito: quando não há
`packages/core-agent/package.json` (produção empacotada) nada é aguardado, o spawn continua
no mesmo tick e os **13 testes existentes de ownership/stop passam sem alteração**.

**Fail-closed:** build com exit ≠ 0, ferramenta não resolvida, script composto (exigiria
shell) ou manifest ilegível ⇒ `phase: 'error'`, **zero** spawns, mensagem honesta. Nunca
lança contra um `dist` sabidamente obsoleto.

**Diagnóstico (só metadados, sem caminhos/segredos/conteúdo):**
`stage-prerequisite name=core-agent-build state=starting|succeeded|failed|skipped reason=…`.

**Isto NÃO é o PASS multimodal no Windows.** O baseline funcional validado continua sendo
`3ef6d11`; o gate de conteúdo visual da 8.0D continua **PENDENTE**.

### DEVFLOW-D1 — entrypoint único de desenvolvimento (só ferramenta)

O código da M3.0b existe em **`c65de97`**. Mas o **gate gerenciado durável no Windows
continua `NOT PASS`**: ele só será provado quando o DevFlow o executar numa máquina real.
Nenhum teste automatizado desta fase prova runtime.

**O que a D1 entregou:** `DevKit.bat` na raiz virou o entrypoint humano único — dois cliques
e `1) Executar rodada atual`. A orquestração Lia vive em `tools/lia_dev.py` +
`tools/devflow/`, separada das primitivas Git universais de `tools/project_cli.py`. A rodada
ativa é um contrato **machine-readable** (`tools/devflow/rounds/m3_0b.json`), nunca prosa
deste arquivo. Documentação: `docs/project/DEVFLOW.md`.

A rodada exige a branch, identifica o HEAD, remove **só** `airi/packages/core-agent/dist`
(gerado), roda os testes direcionados, lança o caminho gerenciado, detecta os três marcadores
**na ordem** e só então pergunta `A personagem apareceu normalmente? [S/N]`. **Log nunca vira
PASS visual.** Artefatos em `Tests/runs/devflow/<timestamp>-<round>/` (gitignored, retidos 20
execuções / 30 dias), sanitizados com o redator universal.

**A D1 é somente ferramenta:** não altera código de produto, não toca
Brain/provider/voz/vision, e **não avança o baseline funcional — que continua `3ef6d11`**.

**A D1 existiu em `32025ab`.** Antes da primeira rodada real no Windows, uma **auditoria
independente** encontrou defeitos limitados de correção e segurança. A **D1.1 os fecha**:

1. **falso PASS por teste pulado** — testes indisponíveis eram ignorados no veredito; agora
   todo teste declarado é **obrigatório**: falha ⇒ `FAIL` sem lançamento, indisponível ⇒
   `REFUSED` sem lançamento;
2. **falso PASS com checkout sujo** — `dirty` era registrado mas não barrava nada; agora
   `git status --porcelain` não vazio ⇒ `REFUSED` **antes** de qualquer limpeza, teste ou
   lançamento (só a contagem é impressa);
3. **afirmação visual pedida cedo demais** — estava num `finally`, então podia perguntar
   "A personagem apareceu?" com o Stage morto, marcador ausente ou timeout; agora só é
   perguntada **depois** de todos os marcadores na ordem;
4. **proteção reparse/junction superestimada** — usava só `Path.is_symlink()`, que no
   Windows não detecta junction; agora `tools/devflow/filesystem.py` é a **única**
   autoridade (bit `FILE_ATTRIBUTE_REPARSE_POINT`, compatível com Python 3.10, inspeção
   lexical antes de resolver, erro de inspeção ⇒ recusa), usada pela limpeza **e** pela
   retenção;
5. **teardown que não alcançava a árvore** — encerrava só o filho direto, podendo deixar
   `pnpm`/Electron/Stage órfãos; agora o filho nasce em grupo de processo próprio e o
   teardown é enraizado no PID da rodada (`taskkill /PID <raiz> /T /F` no Windows,
   `os.killpg` no POSIX), no `finally`, também após Ctrl+C;
6. **retenção acoplada ao checkout de origem** — derivava a raiz permitida de
   `Path(__file__).parents[2]`, então nunca funcionava em repositório temporário/worktree;
   agora a autoridade é o argumento `repo`.

Um `PASS` continua exigindo, e agora **prova no `run.json`**: SHA exato, `dirty=0`, todos os
testes obrigatórios passando, marcadores ordenados e afirmação humana aceita — o runner
rebaixa para `NOT_PASS` se faltar evidência. O `tested_sha` do manifesto pode seguir `null`:
o runtime **não** o escreve, porque isso sujaria o repositório no meio da rodada.

**A D1.1 existiu em `12ab92e`.** A **primeira rodada real no Windows** (`DevKit.bat →
1) Executar rodada atual`) alcançou o HEAD exato `12ab92e759f9` com `alteracoes_nao_commitadas=0`,
removeu `airi/packages/core-agent/dist` com segurança e **o fail-closed funcionou**: o teste
automatizado `devflow` saiu com `exit 1` e a rodada parou **antes** de lançar a Lia. Isso é o
comportamento correto.

O que estava errado era o **auto-teste**, não o gate. Causa-raiz confirmada por reprodução:
`OwnedProcessTests.test_teardown_is_idempotent_and_scoped_to_the_owned_pid` fazia
`subprocess.Popen(['sleep', '30'], start_new_session=True)` **sem guarda de plataforma**.
`sleep` não é um executável padrão do Windows, então o teste estourava com
`FileNotFoundError` e a suíte inteira devolvia `exit 1`. (`start_new_session` não era o
problema: no CPython ele é aceito e ignorado no Windows — `unused_start_new_session`.)
Era o **único** executável externo sem guarda em toda a suíte; os outros quatro (`git`, e
`sh`/`kill`/`cmd` dentro de testes guardados) estavam corretos.

A **D1.2** fecha isso:

1. **auto-teste portável** — pai, neto e espectador viraram processos `sys.executable`
   dormindo com `time.sleep`. Um único teste cross-platform prova agora os pontos A–H
   (raiz viva, descendente vivo, espectador vivo → `terminate()` → raiz morta, descendente
   morto, espectador **vivo**, `terminate()` repetido idempotente), usando as mesmas flags
   de plataforma do DevFlow. Sem `sleep`, `sh`, `kill`, PowerShell ou WMIC;
2. **prova comportamental** — a suíte inteira é re-executada num subprocesso com `PATH`
   contendo **só o git**; se algo depender de ferramenta POSIX, a sonda falha. Há também um
   contrato por AST como defesa em profundidade;
3. **falha autodiagnosticável** — existe **um único** sanitizador
   (`report.sanitize_test_output`), aplicado **na fronteira de persistência**, alimentando
   console, `TestResult.detail`, `REPORT.txt` e `run.json`. Bounded (14 linhas / 1200
   caracteres), reusa o redator universal, colapsa `<HOME>`, descarta linhas com formato de
   conversa e preserva o fluxo útil (stderr vence, stdout é fallback). Antes,
   `TestResult.detail` recebia os **últimos 400 caracteres crus** do subprocesso e ia
   direto para `run.json` e `REPORT.txt` — isso foi corrigido;
4. **`REPORT.txt` mostra o detalhe de teste que falhou**, mantendo os que passaram concisos.

A ordem fail-closed da D1.1 foi preservada sem enfraquecimento: branch/worktree limpo →
preparo seguro → **todos** os testes obrigatórios → só então o gate do Windows → marcadores
ordenados → pergunta visual → relatório.

**A D1.2 existiu em `e204ecb`.** O **DEVFLOW-AUTO-1** muda o contrato com o dono do projeto:
não existe mais menu no duplo clique.

- **`DevKit.bat` é o único entrypoint humano e duplo clique = AUTO.** Ele se copia para
  `%TEMP%` (o `cmd.exe` lê `.bat` por deslocamento de byte, então sobrescrever o original no
  meio da execução o corromperia), descobre o Python e chama `lia_dev.py bootstrap`.
- **Bootstrap auto-atualizável:** sincroniza o branch de trabalho e depois lança um **processo
  novo** com `auto --post-sync`. O manifesto também é lido depois do sync. É isso que garante
  que o código que avalia o gate é o recém-atualizado, e não módulos antigos já importados.
- **Política Git de zero escolha:** branch de trabalho **configurado** em
  `tools/devflow/devflow-config.json`; checkout limpo ⇒ `fetch`+`rebase` sem perguntar;
  alterações locais são **classificadas** (segredo, caminho fora da política, peso de modelo,
  binário >5 MB ⇒ bloqueiam; código-fonte do projeto ⇒ checkpoint local determinístico após
  o verificador de segredos universal). Ambíguo ⇒ FAIL CLOSED, sem descartar nada. Nunca
  `main`, nunca `--force`, nunca conflito resolvido sozinho. Depois do gate, só o **HEAD exato
  testado** e limpo é publicado; se o remote avançou, a publicação é recusada e pede
  revalidação. Gate reprovado nunca publica.
- **O clique em "Conversar" virou automático:** `LIA_DEVFLOW_AUTORUN=conversar` faz o Launcher
  chamar **exatamente** `host.conversar()`, a mesma função que o botão alcança via
  `lia:stage:start`. Sem caminho alternativo de Stage: a cadeia
  `Lia.bat → Launcher → AiriStageManager → Stage` continua sendo o que é validado. Fora da
  flag, nada muda no produto.
- **O S/N virou evidência de máquina.** Além da cadeia ordenada, a rodada exige **quatro**
  fatos terminais, em qualquer ordem: `lia-stage renderer=ready`, `lia-stage window=visible`,
  `lia-stage renderer-app=mounted` e `lia-stage avatar-scene=mounted` (renderer → IPC →
  main). Faltar um ⇒ FAIL; marcador proibido ⇒ FAIL. Tudo inerte sem
  `LIA_DEVFLOW_DIAGNOSTICS=1`. "ready in 512 ms" continua sendo apenas opcional e nunca é
  evidência terminal.
- **Schema v2:** `runtime_assertions` (ordered/terminal/forbidden/optional), `launch.env`,
  `launch.auto_action` e um `scenario { driver, steps }` genérico. Nenhuma rodada futura foi
  implementada — só a arquitetura que as torna dirigíveis.

**AUTO-1a existiu para corrigir defeitos que impediriam essa primeira execução.** Uma
auditoria independente do commit AUTO-1 confirmou a arquitetura e apontou problemas reais:

- o `DevKit.bat` se copiava para `%TEMP%` e a cópia usava `%~dp0`, que lá é o próprio
  `%TEMP%` — o duplo clique **sempre** falharia com "tools\lia_dev.py nao encontrado";
- o gate parava de esperar assim que a cadeia ordenada completava, então lia a evidência
  terminal de linhas que ainda não tinham chegado e reprovava uma Lia saudável;
- a identidade do repositório era `'Lia-Project' in url`, que aceita qualquer host ou dono
  com essa substring;
- o checkpoint usava `git add -A`, stageando o checkout inteiro em vez dos caminhos
  revisados;
- `publish()` recusava um fast-forward legítimo;
- `Process cleanup: PASS` saía de qualquer string de estágio não vazia, e `terminate()`
  engolia falha de `taskkill`;
- a sonda de PATH criava um `git.cmd` que `subprocess(shell=False)` não alcança no Windows;
- o marcador `avatar-scene=mounted` vinha do mount do app raiz, não do avatar.

Todos foram corrigidos. O marcador raiz foi renomeado para `renderer-app=mounted` e o sinal
de avatar passou a vir do próprio componente de cena; `window=visible` agora exige
`isVisible()`. `allow_checkpoint` fica desligado por padrão — para esta execução o contrato
é checkout limpo.

**AUTO-1b fechou os cinco defeitos que a segunda auditoria encontrou no AUTO-1a.** Todos
permitiam um relatório mais otimista do que a evidência:

- `%ERRORLEVEL%` dentro do bloco parentetizado do `:dispatch` era expandido no **parse**,
  então um bootstrap com falha saía com código 0;
- `handle = self.spawn(...)` ficava fora do `try`, e qualquer exceção durante a espera pelos
  marcadores (inclusive Ctrl+C) vazava a árvore inteira da Lia;
- o snapshot de descendentes era pedido **depois** de a raiz morrer, quando o filho do Stage
  já foi reparentado — a resposta era sempre "nenhum descendente". Prova observada: um neto
  criado por `fork` sobreviveu com `descendants=0` e `ok=True`;
- `result.result = 'PASS'` nunca consultava `cleanup_state`, e o `run.json` persistia só
  `verdict`, então uma Lia deixada rodando era publicada como PASS;
- o bootstrap de transição conferia o remote com `findstr` por substring
  (`github.com.evil.com` passava), gravava a URL num arquivo de nome fixo no `%TEMP%` e a
  imprimia na recusa.

Hoje: fluxo por rótulo com captura de código em cada caminho; `finally` cobrindo o gate
inteiro; identidade da árvore gravada no spawn e `TeardownResult.state` tri-estado
(`PASS`/`FAIL`/`UNKNOWN`, onde `UNKNOWN` nunca vira `PASS`); `overall_verdict` separado de
`runtime_verdict` no `run.json` e um passo 8b que reprova antes de publicar; e identidade de
remote por **igualdade exata** contra seis formas canônicas, sem imprimir a URL e com o SHA
resultante relido e comparado.

**AUTO-1c fechou os cinco bloqueadores de Windows apontados pela terceira auditoria.** Eram
todos defeitos que só aparecem na máquina real:

- `for attempt, sig in ((0, signal.SIGTERM), (1, signal.SIGKILL))` é um literal avaliado na
  construção, e `signal.SIGKILL` não existe no Windows Python: **todo** teardown no Windows
  levantava `AttributeError` antes de chegar ao `taskkill`, e por estar num `finally` ainda
  mascarava o relatório do gate;
- nenhuma função de `kernel32` tinha `restype`/`argtypes`; o `c_int` padrão trunca um HANDLE de
  64 bits, então a comparação com `INVALID_HANDLE_VALUE` nunca casava e
  `ctypes.get_last_error()` lia um slot que `ctypes.windll` nunca preenche;
- `OpenProcess` ou `GetExitCodeProcess` falhando era contado como "processo morto", e a soma
  virava `descendentes: nenhum vivo`;
- `TeardownResult.state` não conhecia o resultado do `taskkill`, então um kill recusado com a
  raiz já morta lia como `PASS`;
- o bootstrap de transição resolvia o SHA alvo **antes** do `fetch`, ou seja, desistia no único
  cenário que ele existe para resolver.

Hoje: ramos Windows/POSIX separados e `_escalation_signals` devolvendo `()` no Windows; tabela
`WIN32_PROTOTYPES` completa aplicada sobre `ctypes.WinDLL('kernel32', use_last_error=True)`,
com `HANDLE = c_void_p`, `th32DefaultHeapID` como `ULONG_PTR` e `PROCESSENTRY32` de 304/296
bytes; inspeção de PID tri-estado onde só `ERROR_INVALID_PARAMETER` ou um código de saída real
provam ausência; `kill_ok` dominando o `state`; e a ordem identidade → branch → status
verificado → fetch → resolução → ancestralidade → `--ff-only` → SHA resultante → DevKit.

**Limitação de transição:** o checkout do dono do projeto ainda tem o `DevKit.bat` anterior
ao AUTO, e um recurso do DevKit novo não roda dentro do antigo antes de ser baixado. Por
isso existe `tools/devflow/upgrades/LIA-DEVFLOW-UPGRADE.bat`, que só precisa do `git` e deve
ser entregue **FORA do checkout** (anexo ou download). Ele ainda **não** deve ser executado.

**O gate gerenciado da M3.0b no Windows continua `NOT PASS`** e o baseline funcional continua
**`3ef6d11`**. Nenhum commit de ferramenta foi ou será promovido a baseline funcional. A
próxima prova é **um único duplo clique** do dono do projeto no Windows, e ele **ainda não
foi solicitado**.

**Nada foi apagado.** Os `.bat`/`.ps1` históricos estão inventariados e classificados
(KEEP / INTERNAL / CANDIDATE-MERGE / CANDIDATE-DELETE) em
`tools/devflow/script-inventory.json`, como entrada para o **D3**. `devkit.json` continua
com `ignore_dirs: ["airi"]` — a razão está documentada em `DEVFLOW.md` e a decisão é do
**D2**.

### Itens de closure restantes da 8.0D (fora desta fase)

1. **tool-calling closure** — teste dirigido do loop completo: rota resolvida → modelo
   devolve `tool_call` → ferramenta executa → resultado volta ao modelo. O loop vive no
   `@xsai/stream-text`; prová-lo exige modelo real ou um mock arquitetural pesado, por
   isso não foi alargado o escopo nesta fase.
2. **latency measurement** (Windows real).
3. **region/network measurement** (Windows real).
4. **directed failure-behavior test** (automatizável) — recoverable→failover /
   permanent→não-failover. A parte de **retenção** do turno falho já está coberta pela M3.
5. **8.0D-M3.1 — preflight do limite de imagens do modelo de visão.** Rejeitar o envio
   antes do pedido, com erro determinístico de produto, quando o contexto visual efetivo
   exceder o limite do modelo selecionado. Exige metadata de capacidade numérica; ver
   acima. Nunca resolver descartando ou achatando imagens.
6. **Cloud Sync v1 — semântica de turno falho entre dispositivos.** A marca de exclusão é
   local; partes de imagem não fazem round-trip no v1. Registrado como dívida de sync, não
   como migração de protocolo.
7. **variante de string de erro do Groq para content-array** — `messages[N].content must
   be a string` não casa com `CONTENT_ARRAY_RELATED_ERROR_PATTERNS`
   (`core-agent/src/runtime/llm-service.ts`). Registrado como dívida; **não** alargar o
   auto-degrade para “resolver” a M1, porque isso transformaria um turno com imagem num
   falso PASS textual. A M3 remove a **causa** observada (um turno só de texto não é mais
   roteado a um modelo textual enquanto uma imagem vai no mesmo pedido); a dívida de
   casamento de string permanece para os demais casos.

**8.0D não está CLOSED.** E **8.0E não foi iniciado**: nenhum screenshot capture, window
capture, câmera, audio input nativo, nova UI de provider, novo provider ou mudança de key.

---

## 6. Regras permanentes que continuam valendo

Resumo operacional. A lista completa e o histórico de armadilhas estão em
`docs/product/HANDOFF-PROMPT.md` e em `AGENTS.md`.

- Falar sempre em pt-BR.
- Nunca `git reset --hard` / `restore` / `clean` / `stash` / `rebase` / `--amend` /
  force push. Nunca descartar trabalho preexistente.
- Nunca declarar PASS sem ter executado. Teste automatizado verde **não é** PASS de
  runtime: o gate é Windows real.
- Nunca gravar segredo em log, `localStorage` ou config. Reportar apenas
  configurado/não-configurado e o provider ID.
- Provedor e model **nunca hardcoded**; `lia-product.json` é a única autoridade de produto.
- Não tocar em Persona, secrets, TTS runtime, fallback de chat, web/pocket ou live model
  discovery sem autorização explícita da rodada.
- `DevKit.bat` da raiz não pode ser alterado, substituído ou renomeado.
- Commits separados por responsabilidade; informar hash, arquivos e riscos.
- **STOP AND REPORT** em vez de contornar um bloqueio, alargar escopo ou commitar
  workaround.

---

## 7. Como manter este arquivo

Atualizar aqui, no mesmo commit, sempre que mudar:

1. a branch de trabalho, ou o `main` de referência;
2. **o baseline funcional validado** — ou seja, quando um novo commit **de código** passar
   por um gate de runtime real (registrar o SHA, o gate e o resultado);
3. uma decisão de produto que altere o comportamento visível;
4. a transição de fase no roadmap.

**Não exigir atualização deste arquivo a cada commit documental.** Commits que só mudam
`docs/` não alteram o baseline funcional e não precisam tocá-lo. É exatamente por isso
que o tip da branch e a contagem de commits à frente de `main` **não** são registrados
aqui: seriam obsoletos no commit seguinte. Ambos se verificam no preflight (seção 1).

Não transformar este arquivo em relatório de rodada. Relatório de rodada vai para
`docs/product/` com nome próprio; aqui entra só o estado resultante.
