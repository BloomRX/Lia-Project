# Lia Conductor • núcleo Windows

Candidato local sobre Lia-Project `affcdcca`. A pasta operacional chamada `68ab9d7` está nesse HEAD, com runner v19, fila, recibos, Job Objects, controle de contas, reserva e recuperação próprios. A [PR 75](https://github.com/BloomRX/Lia-Project/pull/75) aberta em `d3c9753d` diverge da distribuição. O Studio já possui coordenação e inventário de processos. Preservar esses consumidores. [LR-CMP-009](https://github.com/BloomRX/Lia-Research/blob/main/comparisons/alethe-upstream/MIGRATION.md) orienta a migração seletiva.

## Invariantes

Uma única pasta de fila local em NTFS por máquina, um `tick` existente e uma trava pesada absoluta compartilhada com os gates. Todos os projetos e jogos usam essa pasta. Processos externos que ignorem a trava ficam fora da exclusão. O JSON v1 contém a reserva e o histórico na mesma troca atômica. Manter esse diário evita dupla gravação com SQLite durante a migração. Medir contenção e custo de regravação antes de trocar o armazenamento. Cadastro espera até 15 minutos. Ao expirar, reenviar os mesmos bytes e ID.

Somente o operador controla diretório, política, código, perfis, executáveis, chaves públicas e fontes. Use ACLs de Windows e contas de execução segregadas. Não dê acesso de escrita ao diário a clientes ou projetos. O cliente entrega um pedido ao operador. As assinaturas comprovam o uso de chaves cadastradas. O SID do processo, PID e nascimento do runner identificam a execução local. Um processo com controle dos arquivos ou do mesmo usuário privilegiado está dentro do limite de confiança.

## Preparar um piloto sem mexer na produção

Use Python base, OpenSSH do Windows e uma pasta nova. `test_conductor.py` monta um piloto descartável com chaves temporárias e executor simulado. Rode na pasta tools/alethe-queue.

```powershell
python -I -B -m unittest discover -s . -p test_conductor.py
```

Para operação futura, use o `accounts.json` do motor, com rótulos P1 a P4 e caminhos absolutos de perfis dedicados. Prepare um arquivo OpenSSH allowed_signers com uma identidade e chave pública por linha, sem curingas. Restrinja cada papel a chaves distintas. Veja um modelo de `conductor.json` com valores ilustrativos. Substitua os hashes pelos SHA-256 hexadecimais minúsculos dos bytes dos arquivos.

```json
{
  "queue":"J:/piloto/fila",
  "heavy_lock":"J:\\piloto\\heavy.lock",
  "executor":"S-1-5-21-SUBSTITUIR",
  "accounts_sha256":"HASH",
  "signers":"J:/piloto/allowed_signers",
  "tokens":100000,
  "projects":{
    "jogo":{
      "cwd":"J:/piloto/jogo", "requester":["ana"], "approver":["bia"],
      "bytes":4096, "tokens":25000,
      "routes":{"T1":{"provider":"codex","model":"MODELO_APROVADO","effort":"low",
        "mode":"read-only","heavy":false,"mcp":false,"accounts":["P1"],
        "cost":"small","estimate":3000,"attempts":2}},
      "sources":{"pesquisa":{"path":"J:/piloto/resumo.md","sha256":"HASH",
        "inputs":[{"path":"J:/piloto/entradas.json","sha256":"HASH"}]}}
    }
  }
}
```

O autor escolhe a faixa justificada no brief da skill lia-agent-orchestration. A rota aprovada determina modelo, esforço, perfil, ferramentas e capacidade. Use perfil dedicado à lista mínima de MCPs quando mcp for true. Codex recebe o sandbox do modo escolhido. Para Claude, use um perfil com subpasta claude e `"tools":["Read","Grep"]` na rota. O preflight de cotas e a disponibilidade de opções continuam dependentes do CLI e da conta. A reserva especial do Alethe segue exclusiva do fluxo legado.

Para conhecimento do Research, fixe o resumo e suas entradas. Para testes reutilizados inclua no manifesto de entradas revisão, árvore, comando e ambiente. Atualize-o quando qualquer um mudar. O núcleo valida os hashes no cadastro e confere as entradas de novo antes de lançar. Cada referência entra uma vez por hash. Para uma skill, substitua o objeto da fonte por `{"hub":["CAMINHO_PYTHON","-m","lia_agenthub"],"lock":"LOCK","package":"PACOTE","member":"references/guia.md","sha256":"HASH"}`. Use o Python que já resolve o Hub e passe revogações e dependências por options conforme [read-context](https://github.com/BloomRX/Lia-AgentHub/blob/main/docs/operations/SKILL-CONTEXT-SELECTIVE.md). O Hub permanece dono do catálogo e da descoberta.

## Piloto e sessões

Gere um arquivo novo com `python -I -B package_pilot.py piloto.zip`. Confira o SHA-256 do ZIP aprovado antes de extrair em diretório privado novo. O manifesto verifica conteúdo, sem substituir a confiança no pacote. O ZIP conserva a árvore do motor e inclui as skills de orientação e lia-conductor para os dois hosts. Não instale automaticamente. Para o Studio use o adaptador complementar com hashes da tríade queue.py, conductor.py e orchestrate.py. A cópia antiga de queue.py isolada só atende filas legadas.

Defina ALETHE_QUEUE_PY e LIA_CONDUCTOR_DIR no ambiente do piloto autorizado e siga a skill lia-conductor. O comando prepare produz pedido sem assinatura e recusa sobrescrita. O operador usa submit após obter as duas assinaturas. Quem acompanha usa `track ID --after CURSOR`. O cursor é por missão. Wrappers Python carregados por importlib usam `api.submit_signed(queue, caminho)` sob `api.queue_lock`. Com política, Queue.add direto não substitui a entrega assinada. Use a simulação install-schedule sem --apply antes do corte e compare a ação instalada. Não copie apenas queue.py.

## Renovação pelo operador

Os novos pedidos de prepare assinam scope-v1, a política canônica exceto tokens da raiz e de cada projeto. Altere somente esses tetos inteiros não negativos sob a trava da fila, por substituição atômica. Os valores são acumulados. Para renovar 5000 unidades acrescente 5000 ao teto aplicável. Reduzir um teto bloqueia novas reservas acima dele. O histórico, os débitos e as reservas permanecem. Alterar autorização, modelos, estimativas ou fontes exige novo pedido. As chaves e os perfis continuam verificados em cada despacho.

Pedidos anteriores com hash do arquivo integral são aceitos. A versão original fica em policy-history/HASH.json na admissão. Para missões anteriores a este build, preserve ali os bytes originais da política antes de alterar o teto. O snapshot inclui automaticamente policy-history, verifica cada hash e recusa arquivos divergentes. Na restauração, preserve os caminhos relativos de manifest.json e confira todos os hashes antes de retomar. Se faltar a versão original ou o conteúdo divergir, o despacho é recusado.

## Retorno e retomada

result.md tem até 4096 bytes e exatamente três linhas. A primeira é um objeto JSON UTF-8 de até 2048 bytes com seis strings e chaves únicas. A segunda aceita DONE, DONE_WITH_CONCERNS, BLOCKED ou NEEDS_CONTEXT. A terceira exige resumo não vazio.

```text
{"resumo":"verificado","arquivos":"","decisoes":"","testes":"comando, resultado, saída","limites":"","proximo":"revisar"}
STATUS: DONE
SUMMARY: verificado
```

O recibo guarda handoff com fields, status e summary ou null se inválido. O checkpoint versão 1 contém version, task_id, worker_id, attempt, previous, handoff, request_sha256 dos bytes assinados e brief_sha256 do texto UTF-8 compilado antes do sufixo de retomada. Nunca deduza aprovação do texto.

## Contrato de entrada

Exemplo de pedido UTF-8 sem BOM, com hash da política completa.

```json
{"action":"submit","policy":"HASH","id":"jogo-01","project":"jogo","requester":"ana","approver":"bia","tier":"T1","priority":2,"depends_on":[],"context":["pesquisa"],"brief":"Verifique a conclusão do relatório no checkout em leitura. Sem alterações. Cite o teste local e sua saída."}
```

Cada responsável assina os mesmos bytes em seu ambiente. Os arquivos finais ficam junto do pedido. Mudar qualquer byte invalida as assinaturas. Os comandos abaixo ilustram a entrega ao operador.

```powershell
ssh-keygen -Y sign -f $chaveAna -n lia-requester pedido.json
Rename-Item pedido.json.sig pedido.json.requester
ssh-keygen -Y sign -f $chaveBia -n lia-approver pedido.json
Rename-Item pedido.json.sig pedido.json.approver
python -I -B queue.py --dir $fila submit pedido.json
python -I -B queue.py --dir $fila notifications --after 0
python -I -B queue.py --dir $fila receipts jogo-01
python -I -B queue.py --dir $fila balance --project jogo
```

Prioridade de −10 a 10, maior primeiro. Cadastre dependências antes dos dependentes. O ID é global. Repetir um pedido igual é idempotente. Após processar cada lote de até 100 eventos, persista a última sequence no consumidor. O recibo mantém o retorno compacto quando o worker respeita o formato. Saída inválida permanece na tentativa. Falha de telemetria não comprova sucesso nem autoriza duplicação.

Cancelamento usa outro pedido assinado com action cancel, policy, project, id, requester, approver e target igual ao hash do pedido original. Em execução, o marcador stop pede encerramento cooperativo. A reserva permanece até prova de término. Sucesso já consumado prevalece. Na interrupção, o próximo plano aponta ao checkpoint e à tentativa anterior. Recuperação manual segue o comando recover existente com token exato.

## Contabilidade

O teto local cobre a soma das estimativas em voo, consumo informado e débitos revisados das missões assinadas. Escopo acumulado do diário, global e por projeto. A unidade segue o v19, com leituras de cache separadas nas contagens por componentes. O recibo conserva os campos observados e distingue custo USD, cota, estimativa e uso. O total bruto fica em observed.total. A unidade v19_excluding_cache_reads soma entrada sem hits, criação de cache e saída. Só o total bruto não determina essa unidade e exige revisão. Eventos repetidos com identidade estável dentro da tentativa contam uma vez. IDs divergentes com o mesmo valor são distintos. Conflitos com o mesmo ID impedem liquidação automática. Sem ID, não se deduplica por igualdade de valores. Faltando uso, novas admissões ficam bloqueadas. Após investigação, use pedido assinado de action review com os mesmos campos do cancelamento mais attempt, debit positivo e reason. O débito administrativo fica separado das medições. O provedor pode ultrapassar a estimativa.

Para avaliar economia, compare o mesmo checkout, tarefa, critério de qualidade, ferramentas e estado de cache. Some todos os workers e tentativas de cada braço com receipts, reportando separadamente cache, custo, falhas e revisões. Descarte comparações incompletas. Nenhuma economia paga foi medida.

## Transição e retorno

1. Com autorização operacional, suspenda novas admissões e drene a fila. Preserve os agendamentos, allowlist, executáveis, pastas de tentativas, planos e perfis no lugar. Faça novo `python -I -B queue.py --dir $fila snapshot $destinoNovo`. Confira manifest.json. O snapshot contém metadados do diário, configuração da fila e policy-history. Preserve também allowed_signers e suas ACLs separadamente. Restrinja sua ACL. O histórico recompõe events.jsonl.
2. Valide a cópia sem executar tick nela. Use status ou leitor read_only. No corte aprovado, aponte os agendamentos existentes ao mesmo build testado, preserve a pasta e a trava e habilite a política. Nunca mantenha dois despachantes. Planos legados conservam suas autorizações. Com a política instalada, add para planos novos é recusado. Gates continuam na allowlist existente.
3. Para voltar, congele admissões, aguarde a drenagem e restaure os apontamentos para affcdcca mantendo o diário mais recente. O motor antigo exige authorized booleano verdadeiro e deixa as missões signed-v1 paradas. Preserve essas missões para retomada no build novo. Nunca restaure um snapshot antigo sobre trabalho posterior. Se houver corrupção, reconcilie tentativas e recibos em cópia isolada antes de qualquer troca.
4. O Agendador usa InteractiveToken. O fechamento do cliente foi testado com processos Windows independentes. Logoff, reinicialização física, operação paga e troca do serviço real exigem ensaio autorizado.

## Autorizações delegadas

O operador usa as duas assinaturas existentes para um pedido action grant com id, policy, project,
requester, approver, expires (ISO 8601 com fuso), token_sha256, tokens, max_tasks e templates.
Use um token aleatório de 32 bytes representado em hexadecimal, mantido em arquivo privado
da identidade delegada. O hash assinado é o SHA-256 dos 64 caracteres ASCII sem quebra de linha.
Em cada template, fixe tier, brief e context. Defina after para indicar qual template anterior
permite a correção ou a revalidação. As rotas delegadas usam uma tentativa e os perfis da política.

Configure delegation_exchange como caminho absoluto na política antes de assinar. Para cada
concessão, crie os subdiretórios ID/inbox e ID/outbox. Proteja a raiz e o diretório ID contra
escrita por agentes. Permita à identidade delegada escrever apenas em inbox e ler outbox.
Mantenha o diário e a política fora da exchange e graváveis apenas pelo operador. O processo
da fila precisa ler, gravar e remover arquivos da exchange. Não compartilhe o token com outros
agentes nem o inclua em prompts ou logs. Mantenha outbox sob retenção operacional.

O agente executa conductor.py diretamente com --exchange, --grant, --credential e
submit ID TEMPLATE ou track ID --after CURSOR. Use --parent ID para correção ou revalidação.
O comando retorna o nome da resposta pendente quando o tick ainda não passou. Leia esse
arquivo em outbox após a passagem. Reenvios de cadastro com o mesmo ID e template são
idempotentes. O mesmo tick responsável pela fila processa a exchange e despacha as missões.

Para revogar, assine um pedido action revoke com o mesmo ID e projeto. O próximo tick
cancela pendências e pede a interrupção das tarefas em execução. A expiração impede novas
admissões e despachos. Autorizações e revogações ficam no diário e no snapshot. A soma de
consumo aferido e reservas respeita os limites da concessão, do projeto e da fila.

Uma rota Claude pode fixar claude_config_dir com o caminho absoluto do perfil Pro dedicado. Isso preserva o mapa de contas e os diretórios Codex já usados pela fila.


## Autorização pelo operador Windows

Habilite windows_authorization e, em cada projeto aprovado, defina windows_missions.
Cada fluxo fixa initial, tokens, hours, max_tasks e templates. Os templates indicam tier,
brief e context. Use next para transições condicionadas a succeeded, failed ou timeout.
Cada destino declara after com o nome da etapa anterior. A implementação automática
aceita apenas rotas somente leitura, sem MCP e com uma tentativa.

O agente de coordenação executa authorize-local após a autorização explícita no chat.
A referência do chat fica no diário como dado informado pelo coordenador. A autenticação
local vem do SID executor e das ACLs do Windows. O registro não prova criptograficamente
a autoria da mensagem de chat. Qualquer processo com as mesmas permissões do operador
está dentro da mesma fronteira de confiança. Não dê essas permissões aos workers.

A concessão fica no diário com escopo, limite, validade e referência de autorização.
O tick existente usa o fluxo aprovado e registra cada etapa. revoke-local marca o
escopo revogado e o próximo tick cancela pendências e interrompe execuções em curso.
As concessões assinadas anteriores continuam verificáveis.


## Projetos registrados

projects lista workspaces, aliases e fluxos. authorize-local aceita o alias e --brief
com o pedido do usuário. Rotas de leitura podem receber somente fontes fixadas por hash.
Para desenvolvimento, o projeto fixa origin e base. O Conductor cria uma worktree nova
a partir da revisão aprovada e a reutiliza para implementação, teste e correção. O worker
respeita as instruções e skills do repositório nessa revisão. Trabalho não publicado na
árvore de origem fica fora da nova missão.

Rotas de escrita exigem Codex, project_sandbox, rede desativada, uma tentativa e ausência
de MCP. O Conductor confere a disponibilidade do sandbox antes de cadastrar a missão e
novamente antes de iniciar o worker. O fluxo bloqueia se o sandbox estiver indisponível.
Claude pode acompanhar e coordenar o fluxo. A integração de alterações ao branch original
fica fora da etapa autônoma.
