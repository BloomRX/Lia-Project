# Lia Memory V2.1-B — notas Markdown locais

Base `df8aa959`, worktree isolado em J:/Lia/_worktrees/Lia-Project/memory-v21b.
As mudanças locais de organização do coletor e as alterações anteriores da
V2 ficaram nos checkouts de origem.

A implementação adapta o núcleo de leitura do [LR-CMP-006](https://github.com/BloomRX/Lia-Research/blob/05c89fd0b5d1723b8c77559e28f164bb9dab42d6/comparisons/MD-NOTES-INTEGRATION.md).
O painel de Memória do Stage permite conectar uma pasta por projeto via
seletor nativo. O Main deduz o projeto pelo contexto existente, mantém
a escolha no perfil e permite revogação. Sem projeto não há acesso. A
escolha armazena caminho e identidade da pasta, sem gravar trechos.

A busca manual monta um índice descartável para aquela consulta. Lê
Markdown UTF-8 e devolve caminhos relativos, SHA-256, tamanho, modificação,
linha e trecho. O resultado é uma fotografia daquela consulta. Repetir a
busca reconcilia alterações e exclusões na pasta sem usar hits anteriores.
Os tetos são 4.096 entradas visitadas, 12 níveis, 400.000 bytes por arquivo,
8.000.000 bytes por consulta, 12 resultados e 240 caracteres por trecho.
Entradas ocultas por nome, diretórios internos, links, junctions e arquivos
com múltiplos hard links ficam fora da busca. A abertura e a leitura
verificam identidade, metadados e caminho canônico. O mecanismo não é
uma sandbox contra outro processo local alterando simultaneamente o filesystem.

O painel exibe texto literal. A busca e a exibição dos resultados ficam
fora das requisições ao provedor e do armazenamento da memória interna.
A V2.1-A permanece responsável pelos escopos da memória interna. Não há
escrita de notas, embeddings, sincronização ou integração com serviços.

## Busca pelo chat

O Stage reconhece pedidos explícitos como `Buscar nas notas do projeto: farol`
e `Search my project notes for lighthouse`. Ao enviar, a Lia oferece a busca
na conversa de projeto ativa. A proposta lê a configuração da pasta e
preserva o rascunho. **Buscar nas notas do projeto** autoriza a leitura e
leva ao painel de Memória. Sem pasta, **Abrir notas do projeto** leva ao
painel com o termo preenchido para que a pessoa possa escolher a fonte.

Os resultados usam a mesma busca manual e exibem caminho relativo,
linhas, trecho e SHA-256. A proposta e a leitura ficam fora do histórico
e das requisições ao modelo. A pasta precisa ter sido autorizada no Main.
O Main verifica a conversa antes de pesquisar e cancela a varredura se
ela mudar, se a janela navegar ou se encerrar. O cancelamento é cooperativo
entre operações do filesystem. A troca de conversa segue enquanto a
operação de leitura já iniciada é liberada.

PASS no Electron Windows com arquivos sintéticos em disco e resultado
injetado do seletor de pasta. O roteiro confirmou ação explícita, foco,
cancelamento, edição, pt-BR e en-US, resultados literais e recusa de uma
conversa obsoleta. Durante o ensaio de troca de projeto, a leitura de
metadados de uma nota ficou retida. A versão inicial ainda abriu a nota
depois da troca. A versão final cancelou a busca antes dessa abertura.
O servidor sintético recebeu apenas uma pergunta comum, sem trecho ou
metadados da busca.

Confira o [gate Windows](../../Tests/windows/README-completion.md#busca-markdown-pelo-chat).

## Buscar notas para o próximo passo

Ao retomar um projeto com próximo passo guardado, **Buscar notas para
este passo** abre a busca de Memória. Escreva o termo, escolha **Revisar
busca** e confira a pasta e o termo na confirmação nativa. **Buscar e
registrar** autoriza a consulta de leitura e guarda a data, o termo, a
contagem e a indicação de resultado parcial. O registro substitui o da
última busca deste passo. A consulta usa apenas a pasta já conectada ao
projeto e não depende de IA, do histórico ou da preferência de enviar
notas ao modelo.

O ponto reapresenta o registro em **Última busca nas notas** após
reiniciar. Caminhos, hashes e trechos continuam restritos aos resultados
da consulta em sessão. Para usar um trecho com IA, faça a revisão
separada desse trecho. **Cancelar busca** interrompe a leitura pendente.
Se a gravação atômica já tiver sido publicada, a interface reconhece o
resultado guardado. Alterar ou remover o próximo passo descarta o
registro correspondente.

A Memória usa formato v5 para registros de busca na ausência de
[passos concluídos ou arquivados](LIA-MEMORY-V2.1-A.md#avançar-e-consultar-o-histórico-de-passos).
Para voltar ao v4, exporte ou copie os passos e registros que deseja reter.
Remova os registros de histórico, reabra os passos concluídos e edite os
passos que tenham busca registrada para descartar esses registros antes
de usar a versão antiga.

O gate Windows executou a busca no Electron com notas sintéticas em
arquivos reais. Com as respostas ao diálogo injetadas, confirmou a
opção padrão de cancelamento, zero leituras do arquivo ao recusar, troca
de projeto durante a confirmação, cancelamento tardio depois de iniciar
a gravação, persistência após reabrir, rascunho preservado e zero
requisições ao modelo para essa ação. Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-busca-supervisionada`.

### Sugerir um termo de busca

Em **Buscar notas para este passo**, **Sugerir termo com IA local** preenche
o campo com um nome, palavra ou código que já conste no próximo passo
guardado. A pessoa pode ajustar o texto ou digitar o próprio termo. Digitar
enquanto a resposta está pendente cancela a sugestão e preserva a edição.
**Revisar busca** abre a confirmação com a pasta e o termo que estão em uso.

A sugestão exige **Usar minhas notas** e uma conexão de IA local
configurada no Launcher. O Main envia apenas o texto do próximo passo e
valida a revisão da memória e a rota local antes do pedido e na volta.
As notas Markdown, o histórico e o rascunho ficam fora do pedido. A
sugestão só preenche o campo em sessão. A busca manual permanece
disponível quando a IA está indisponível ou a preferência está desligada.

O gate com HTTP local sintético no Electron Windows confirmou o
opt-out, o texto exato enviado, a ausência de leitura da pasta ou
gravação durante a sugestão e a preservação de uma edição feita
enquanto o servidor segurava a resposta.

No Electron Windows 43.4.1, o Qwen 3.5 9B local sugeriu em 2,86 s
o código exato do próximo passo. A busca, autorizada depois no diálogo
Win32, encontrou a nota e registrou a consulta. O seletor de pasta
usou uma fixture. [Roteiro de
verificação](../../Tests/windows/README-completion.md#busca-markdown-pelo-chat).
Evidências em
`J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-sugere-termo-de-busca`.

## Usar um trecho em uma mensagem

No resultado, **Revisar trecho** abre uma confirmação do Main com caminho
relativo, linhas e o texto literal. Cancelar é a opção padrão. **Usar
trecho** inclui uma seleção removível no compositor e devolve o foco ao
campo de mensagem. O envio exige uma mensagem de texto separada.

O Main mantém uma única autorização temporária vinculada à conversa, ao
projeto e à pasta. O Renderer envia apenas o identificador. Antes de
despachar, o Main confere o destino local e relê somente o arquivo escolhido,
validando o SHA-256. A mudança de conteúdo preserva o rascunho e exige
nova revisão. Trocar de conversa, desconectar a pasta ou retirar a seleção
invalida a autorização. Uma tentativa que chegou ao provedor gasta a
autorização, inclusive se o provedor recusar a requisição.

O envio aceita somente o provedor de chat configurado em loopback. O
trecho segue como citação delimitada com origem e linhas, sem ferramentas
ou imagem. A resposta fica visível na sessão, fora do histórico em disco
e do contexto de mensagens posteriores. A leitura em voz alta fica
restrita ao caminho local. A Lia não grava alterações no arquivo original.

**Contexto enviado à IA** mostra o caminho relativo e as linhas junto à
resposta. Essa indicação segue o ciclo da troca, apenas durante a sessão.

O gate passou no Electron Windows com arquivos reais de teste, servidor
HTTP local sintético e respostas de diálogo injetadas após verificar
as opções nativas. Confirmou cancelamento, remoção, rejeição de arquivo
alterado, nova revisão após HTTP 429, proveniência no payload e ausência
da troca no histórico e na requisição seguinte. A regressão de
histórico também passou. Typecheck, build do Stage, lint do Desktop
e 104 testes do Stage passaram no Windows.

Em um ensaio separado, o Stage compilado abriu no Electron 43.4.1
e enviou a confirmação a um Qwen 3.5 9B local em llama.cpp, sem
servidor sintético. O modelo devolveu em 15,4 s o código aleatório
presente somente na nota de teste. A nota original ficou intacta e a
troca ficou fora do histórico. O ensaio usou respostas injetadas para
os seletores nativos e um perfil descartável. As duas execuções estão
em `J:/Lia/_evidence/lia-ecosystem-consolidacao-20261129/desktop-trecho-markdown-local`.

## Gates

- Node. Dois testes focados, incluindo 4.200 notas, caminho relativo,
  travessia, junction, diretórios proibidos, nota longa, mudança, remoção,
  indisponibilidade e persistência por projeto. A suíte do Stage passou com 60.
- Windows. Build e typecheck do Stage e lint do desktop passaram.
- Electron Windows. `node lia/desktop/scripts/check-native-markdown.mjs`
  passou com filesystem real e retorno injetado do seletor de pasta,
  sem serviço de modelo. Confirmou seleção, proveniência, texto literal,
  isolamento, reabertura, mudança da fonte, indisponibilidade e revogação.
  Relatório e captura em J:/Lia/_evidence/memory-v21b.
- Regressão de histórico e memória V2.1-A. `check-native-history.mjs`
  passou no Electron Windows com serviço HTTP local sintético.
