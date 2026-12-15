# Fila do Alethe no Windows

Use Python com `pythonw.exe` na mesma instalação. Na raiz do repositório, use `python tools/alethe-queue/queue.py --dir <fila-privada>` seguido de um comando:

- `add A --plan <plano.json> --codex-home <perfil-dedicado> --checkpoint <checkpoint.md> --authorized`. Cadastre as dependências primeiro e repita `--depends-on ID` conforme necessário. Use `--heavy` para tarefas pesadas. Sem `--authorized`, a tarefa fica na fila.
- `tick` reconcilia os resultados do Alethe e despacha tarefas elegíveis. Para planos, use o `python.exe` da instalação base do Windows. A fila recusa o executável de um venv nesse modo porque o redirecionador pode ter um PID diferente do runner. Só interrupções são retomadas automaticamente, até duas tentativas no total por padrão (`--max-attempts`). Na retomada, o plano recebe os caminhos do checkpoint e da última tentativa.
- `status` exibe a fila. `block ID` e `unblock ID` controlam tarefas pendentes. A fila reserva um slot por perfil. Planos pesados reservam `<fila-privada>/heavy.lock` antes do despacho e o retêm até a saída do runner, inclusive se o tick cair. Um lock externo adia o despacho até o dono removê-lo. Aguarde o fim dos planos pesados já em execução antes de atualizar uma fila antiga.
- `report` resume os recibos e as esperas em JSON. Lê somente o histórico de `queue.json`, sem iniciar processos da fila, consultar perfis ou regravar arquivos.
- `install-schedule` mostra o XML. `install-schedule --apply` registra um tick oculto a cada cinco minutos na sessão do usuário atual. A ação fixa o modo e o caminho da allowlist informada pela opção ou pelo ambiente na instalação. A instalação compara executável, argumentos e diretório de trabalho com o XML retornado pelo agendador, inclusive para uma tarefa já instalada. Uma ação antiga ou divergente exige remoção explícita pelo operador antes de reinstalar. `status --schedule` consulta o marcador de propriedade via XML e `remove-schedule` usa esse marcador para identificar a tarefa.

Use um diretório local privado fora do Git para `queue.json`, `events.jsonl` e os artefatos de execução. Mantenha a fila no mesmo computador. Use planos e checkpoints de confiança, mantenha o checkout disponível para o agendador e rode o tick fora de um worker Alethe.

O `add` confere a estrutura dos workers, IDs únicos inclusive sem distinção de maiúsculas e `mode` (`write` ou `read-only`). Um modo inválido, como `workspace-write`, identifica o índice do worker e impede o cadastro. O despacho repete essas verificações. A validação completa do Alethe ocorre antes de iniciar o guardião. A fila registra motivos reconhecidos de `PlanError` sem copiar caminhos, argumentos ou mensagens arbitrárias para os eventos.

### Memória no Windows

Na raiz, rode `python -B tools/alethe-queue/queue.py memoria` para obter um instantâneo JSON. Ele dispensa `--dir`, não abre a fila e não inicia workers. A memória física disponível, a comprometida e o limite de compromisso estão em MiB. Os campos de processo usam bytes. `private_bytes` mede o compromisso privado e `private_working_set_bytes` mede apenas as páginas privadas residentes. Páginas compartilhadas ficam fora da soma.

Em `categories`, consulte os totais de cada categoria e `by_name`. Em `by_tree`, cada processo das categorias monitoradas entra uma vez, sob o ancestral monitorado mais alto ainda identificável por PID e horário de criação. As duas visões cobrem os mesmos processos. Aplicativos com executáveis renomeados podem ficar de fora.

`mcp.by_command` informa instâncias e duplicatas além da primeira. A detecção usa nomes de executáveis MCP e filtros de comandos conhecidos. Para incluir outro nome público, repita `--mcp-command nome-do-servidor`. Use apenas o nome do comando ou pacote, sem argumentos. O Windows filtra localmente e retorna apenas PIDs. Um processo iniciador com o mesmo comando de um descendente é descontado. Comandos diferentes que usam o mesmo nome podem ser agrupados. Se o WMI estiver indisponível, `command_filter_available` fica falso, a lista por executável é parcial e o total de duplicatas fica `null`.

O tick e o supervisor existentes fazem a coleta sem serviço adicional. Para comparar a fila ociosa, a carga e a liberação, use o mesmo `attempt_id` nas três fontes privadas.

- `memory.jsonl` na fila recebe uma linha por tick, inclusive ocioso. `attempts` agrupa as árvores de Jobs em execução no início do tick. Só entram UUIDs válidos de `runs/<attempt_id>/run` para planos e `runs/<attempt_id>` para gates desta fila.
- `events.jsonl` traz `memory` nas transições. O despacho registra a reserva antes de criar o processo. O resultado registra a árvore vazia após confirmação de saída.
- `runs/<attempt_id>/memory.jsonl` mostra a entrada no Job, a carga após um segundo e a cada minuto enquanto o processo aguarda, inclusive em gates síncronos. Compare `before_cleanup` com `after_cleanup`. Incluem processos, handles, memória, hosts de console sem janela visível e contagens de endpoints TCP e UDP, sem endereços. A leitura do sistema pode demorar a refletir a liberação. Confira também o tick seguinte.

Uma leitura indisponível ou instável fica `null`. Os dados são diagnósticos. Somente o handle original do Job da tentativa permite encerrar os processos que sobraram nele. A fila preserva a reserva se não conseguir provar a drenagem. O instantâneo, as relações de parentesco, as janelas e as conexões nunca autorizam encerramento.

Antes de um plano pesado, plano de custo `large` ou gate marcado `heavy`, o tick compara a memória disponível com `ALETHE_QUEUE_MIN_AVAILABLE_MIB` (padrão 2048). A estimativa inclui as reservas dos planos já despachados no tick. Para ajustar no PowerShell, defina, por exemplo, `$env:ALETHE_QUEUE_MIN_AVAILABLE_MIB = '3072'` no ambiente do tick. Zero desativa o aviso e o adiamento adicionais. Planos `large` compartilham o lock pesado mesmo sem `--heavy`.

Abaixo do limiar, a fila registra `low_memory` e adia a tarefa por até três ticks elegíveis sem consumir tentativa. No quarto, se a pressão continuar, a tarefa tem prioridade, aguarda a saída das demais e roda sozinha na fila. O plano ainda precisa da memória estimada para seu custo mais 512 MiB de reserva. O gate precisa do mínimo da allowlist. Se faltar memória para esse mínimo obrigatório, a tarefa fica `blocked` com o valor exigido e a fila reavalia a cada tick. As demais verificações de recursos e autorização continuam valendo.

### Espaço livre e retenção

Para cópia, build, download ou render pesado, acrescente ao `add` a operação e o diretório de destino existente, por exemplo `--operation build --disk-path D:/saida --min-disk-mib 4096`. As operações `copy`, `build`, `download` e `render` reservam o slot pesado. Repita `--disk-path` para cada destino, inclusive temporários em outro volume. Informe caminhos absolutos. A fila não infere destinos pelo texto da tarefa.

O `add` recusa arquivos e diretórios inexistentes em `--disk-path`. O mínimo padrão é 256 MiB por volume. Cada tick verifica os destinos na ordem declarada e por último o diretório da fila. O número no motivo de espera segue essa ordem. Sem espaço ou sem medição, a tentativa fica pendente sem consumir o limite. A verificação mede o espaço disponível naquele instante, sem reservar bytes. Planos antigos com apenas `--heavy` verificam o volume da fila. Gates continuam usando `disk_paths` e `min_disk_mib` da allowlist.

Após registrar sucesso e confirmar o Job vazio, a fila só descarta a cópia de entrada `runs/<tentativa>/plan.json` que criou exclusivamente para o despacho. Confere a tentativa, a identidade do arquivo e o SHA-256. Usa a proteção contra redirecionamento do DevFlow e preserva cópias com múltiplos links ou prova incompleta. O plano original, `run/plan.json`, logs, worktrees, arquivos dos workers e tentativas sem sucesso ficam preservados. O recibo de sucesso e o `report` indicam em `freed_bytes` os bytes lógicos removidos. A variação física do espaço livre pode ser diferente.

No Windows, a fila remove o marcador de reserva e a cópia de entrada pelo mesmo handle usado para verificá-los. Em sistemas sem essa operação, preserva os arquivos.

### Ocupação externa e tempos de espera

O despacho recusa dois escritores sem isolamento na mesma worktree dentro de um plano, mesmo em subdiretórios diferentes. Workers customizados podem repetir o diretório de trabalho com `-C {cwd}` ou `--cd=.`. Sem isolamento, também podem indicar o caminho absoluto do próprio `cwd`. A fila recusa redirecionamentos para outro diretório.

Antes de reservar uma escrita sem isolamento, a fila consulta no WMI se algum `codex.exe` menciona a raiz absoluta da worktree ou um subdiretório nos argumentos, inclusive em caminhos que misturam `/` e `\`. A consulta pede só IDs de processo e o PowerShell devolve apenas o indicador de ocupação. Uma correspondência, acesso negado, erro ou espera superior a oito segundos adia o despacho sem consumir tentativa.

É uma verificação pontual. Uma referência ao caminho no texto pode causar adiamento. Diretório herdado, caminhos relativos, aliases, processos invisíveis e processos iniciados após a consulta podem passar despercebidos. A consulta nunca comprova saída nem libera reservas.

O Agendador tem limite de 30 segundos por chamada. Se uma alteração exceder o prazo, confira `status --schedule` antes de repeti-la. Um timeout de lançamento mantém a reserva em `running`. A fila usa o interpretador em execução e o agendamento usa o `pythonw.exe` correspondente. Se o alias `py` travar antes de carregar o script, a fila não pode medir essa espera. Use diretamente o Python base e confira o estado antes de repetir o comando.

### Agendamentos existentes

Para planos, tanto a prévia XML quanto o registro exigem o Python base. Uma tarefa antiga que aponta para o venv continuará falhando até a reinstalação. Com a fila ociosa, use o Python base e a mesma opção `--dir` em cada comando. Confira `status --schedule`, execute `remove-schedule`, confira a ação com `install-schedule` e registre com `install-schedule --apply`. Deixe `ALETHE_QUEUE_GATE_ALLOWLIST` sem valor para planos. O agendamento exclusivo de gates com allowlist continua aceitando venv.

### Invariante e risco da retomada

Depois de confirmar a saída da árvore, a fila preserva falhas e timeouts já publicados, mesmo se o runner tiver caído com outros workers pendentes. Nesses casos, encerra a tarefa e bloqueia os dependentes. Uma divergência de `workerStatus` entre estado e resultado mantém a reserva para revisão.

Nas interrupções que permitem retomada, só os workers pendentes entram no replano. A fila determina a estratégia automática pelo plano completo para preservar a classificação do último leitor. A fila preserva os sucessos comprovados em tentativas anteriores da mesma tarefa. Dependentes aguardam sucesso do conjunto inteiro.

Comparar só IDs pode reaproveitar um resultado depois de mudar o trabalho. Consultar só a última tentativa pode repetir trabalho concluído antes de outra queda ou recusa de franquia. A fila precisa conferir o conteúdo do plano, inclusive os textos de `taskFile`, e preservar a origem de cada sucesso. Evidências contraditórias impedem a retomada automática.

O primeiro despacho incorpora os textos ao plano privado e fixa o SHA-256 do plano completo normalizado. Cada tentativa também tem o SHA-256 da versão enviada ao runner. Após interrupção, `completed_workers` usa rótulos anônimos locais ao recibo. A retomada reúne os IDs originais por `attempt_id` no campo privado `completed_by_attempt` da tarefa em `queue.json`. O comando `status` omite esse campo. O conjunto em `state.json` deve corresponder ao despacho, e cada sucesso precisa de `outcome.json` compatível. Uma queda entre a publicação do resultado e a atualização do estado do worker preserva o sucesso. Mudança no plano ou no texto exige revisão. Não há deduplicação retroativa de planos legados com vários workers sem essa evidência.

Essas verificações cobrem os dados do plano. Não garantem que a worktree, os arquivos produzidos ou a política externa permaneçam iguais. Um worker que produziu efeitos antes de publicar o resultado pode ser retomado. Preserve os checkpoints.

### Recuperação de tentativas

Cada plano tem um guardião destacado que cria um Job Object exclusivo e passa o handle original por herança ao supervisor. Ambos ficam fora desse Job. O supervisor cria o runner suspenso dentro dele. O runner confirma seu próprio PID e horário de criação em `runs/<tentativa>/runner.json` antes de executar os workers. O supervisor registra `job_empty` somente após a saída do runner e a drenagem do Job. O tick exige essa confirmação para concluir ou retomar o plano automaticamente, inclusive após recusa de franquia durante a execução. Na mesma fila, planos que escrevem sem isolamento no mesmo worktree aguardam a liberação do escritor anterior.

O supervisor usa `maxWallSeconds` do plano ou da política ou, na ausência desse limite, a soma dos prazos dos workers. Nos dois casos, acrescenta 15 minutos para a inicialização anterior ao `BudgetTracker` e o encerramento, mais 5 minutos por worker para a preparação e dois snapshots Git de até 120 segundos cada. Esgotado o prazo, o supervisor encerra os processos do Job e verifica a drenagem. O prazo por si só nunca libera a reserva.

Se faltar prova, a reserva continua em `running`. Aguarde a conclusão, rode outro `tick` e consulte `status`. Preserve os arquivos da tentativa, o checkpoint e o lock. Na instalação Windows de origem, use o ID e o token de 32 dígitos hexadecimais mostrados em `reason`.

```text
python tools/alethe-queue/queue.py --dir <fila-privada> recover <ID> --attempt <tentativa>
```

**Sem reiniciar.** O guardião inicia também um processo testemunha fora do Job. Ele herda o handle do Job original e um handle de espera do supervisor exato. Após a saída do supervisor, guardião e testemunha podem encerrar os processos restantes e verificar a drenagem independentemente. Cada um grava sua prova (`guard.json` ou `witness.json`) somente após observar zero processos ativos. Se guardião e supervisor caírem juntos, `recover` aceita a prova da testemunha para a tentativa indicada. A confirmação do supervisor em `runner.json` continua válida. Gates continuam exigindo `cleanup=empty` na tentativa e na reserva. O comando não encerra processos.

O guardião, a testemunha, o supervisor e o runner são iniciados sem janela de console. Isso não impede que um programa externo crie sua própria janela. Não há varredura nem fechamento de consoles existentes.

Cada plano ou gate novo grava `job_name` antes do lançamento. O Job é global entre sessões, exclusivo da tentativa e sem breakaway. Fechar o último handle inicia o encerramento da árvore. O nome pode desaparecer ou ser reutilizado enquanto o encerramento ainda está em curso. A consulta por nome só pode impedir a recuperação, por exemplo se houver processos ativos ou erro de consulta.

**Após reiniciar.** Se o guardião também caiu e faltou prova de drenagem, use **Reiniciar** quando for seguro e repita o comando. O hash `windows_machine` deve corresponder à instalação atual. A hora de boot do kernel precisa ser estritamente posterior a `reserved_at` e aos horários de criação registrados, inclusive `runner_birth`. Para registros novos também é obrigatório o avanço do [contador BootId do Windows](https://learn.microsoft.com/windows-hardware/design/device-experiences/oem-hvci-enablement), gravado em `boot_counter`. Se a fila ainda não identificou a instalação, rode o primeiro `tick` na origem antes de reiniciar.

**Legados sem contador.** Ajustes do relógio podem deslocar a hora de boot do kernel. Por isso, a criação do processo System (PID 4), fixada na inicialização, também precisa ser estritamente posterior a todos os horários da tentativa. Planos com `boot` válido e `runner_birth` podem repetir o GUID e dispensam `runner.json`. Dados inacessíveis ou ambíguos e horários iguais mantêm a reserva.

Para detectar recuo seguido de correção, `recover` também lê o log System com `System32\wevtutil.exe`, sem elevação. A ordem de `EventRecordID` identifica o último boot (Kernel-Boot 27). Desde esse marcador, a soma das diferenças absolutas entre `OldTime` e `NewTime` dos ajustes (Kernel-General 1) deve ser de até 60 segundos. Limpeza de log (Eventlog 104), erro de leitura, XML inesperado ou marcador ausente nos 1.024 eventos filtrados mais recentes mantêm a reserva.

Com a prova, `recover` preserva o resultado final disponível ou registra a interrupção. Se todos os workers publicaram `outcome.json` com sucesso, uma interrupção tardia do runner não provoca novo despacho. O próximo `tick` reavalia as tentativas pendentes. A recuperação não funciona no WSL.

Uma fila antiga pode ter reservado o gate antes de gravar a tentativa. Nesse caso, `status` mostra o comando em `gate_lease.reason` após o primeiro `tick`. Reinicie e use `recover --gate-lease --attempt <token>`. A operação libera apenas a reserva, sem consumir tentativa. Se houver um lock, ele precisa ser o mesmo arquivo que o marcador do token. Um lock de terceiros mantém a reserva intacta.

## Registro de tentativas

O `events.jsonl` e o histórico do `status` ligam o despacho ao resultado pelo `attempt_id`, inclusive quando uma recusa de franquia permite tentar outro perfil sem consumir uma tentativa do limite. `profile` é o rótulo opaco e estável do perfil Codex entregue ao runner. Em planos com outros provedores, esse rótulo identifica apenas o contexto Codex da fila. A lista `workers` traz o provedor, o modelo e o esforço resolvidos no plano gravado pelo Alethe. Valores padrão que o runner delega ao CLI ficam `null`.

`queue.json` guarda o histórico durável. Ao abrir a fila, os comandos operacionais recompõem `events.jsonl` se ele estiver ausente, incompleto ou divergente. O tick recupera o recibo do sucesso antes de despachar dependentes. Um modelo recebido como argumento do CLI só entra no recibo quando tem formato de modelo do Codex. Qualquer outro valor fica `null`.

Cada recibo registra a posição no limite da tarefa (`attempt` e `max_attempts`) e a ordem dos despachos (`dispatch_number`), que avança mesmo em recusas de franquia. `exit_code` é o código do gate ou do runner observado pelo supervisor após a drenagem. `worker_exit_codes` e `workers` compartilham rótulos anônimos como `worker-1`, válidos apenas dentro do recibo. `duration_seconds` vem dos horários do runner ou do tempo medido no tick para gates e falhas de lançamento. Uma interrupção sem horário de término fica sem duração.

`reported_tokens` vem de `budgetUsage.reportedTokens` em `run/state.json`. Sem esse total, a fila soma apenas as medições disponíveis em `metrics.usage` dos workers, segundo a regra de contagem do Alethe. Se a única evidência for leitura de cache, o valor fica `null`, inclusive quando o runner preencher os demais contadores com zero. O valor pode cobrir somente parte do trabalho. Estimativas de prompt ficam de fora.

A amostra de seleção do perfil (`quota_before`) permanece no despacho. No recibo final novo, suas janelas ficam `null`. `quota_after` usa a última observação válida de cada janela (`5h` e `week`) registrada pelos workers do perfil Codex em `outcome.json` ou no estado da execução, entre o início e o fim do plano e com renovação posterior ao término. Os percentuais indicam saldo da conta e podem refletir uso simultâneo. Dados ausentes ficam `null`. Recibos anteriores continuam com a semântica original de leitura do perfil.

Uma janela ativa com franquia insuficiente adia o despacho até a renovação. Uma recusa do runner também impõe espera por perfil entre ticks, mesmo sem leitura local válida. A espera começa em 10 minutos, dobra a cada recusa consecutiva, chega a no máximo 120 minutos e é zerada por uma execução bem-sucedida.

Para planos, o registro usa rótulos, estados e valores numéricos. Para gates, o recibo inclui o identificador e o digest da definição, SHA, indicador de alterações locais, duração, código de saída e caminho relativo do log. Os campos de perfil, franquia e workers ficam em `null`. Os caminhos operacionais e o diagnóstico filtrado ficam nos detalhes privados da tarefa. A abertura da fila retira campos sensíveis dos recibos antigos e atualiza o log local. Cópias anteriores continuam exigindo o mesmo cuidado que os arquivos privados da fila.

## Relatório da fila

```text
python tools/alethe-queue/queue.py --dir <fila-privada> report
```

O resumo conta tarefas, despachos, recibos e resultados, inclusive recusas. `p95_duration_seconds` usa o valor na posição ⌈0,95 × N⌉ das durações em ordem crescente, contando a partir de 1. `duration_samples` e `token_samples` mostram a cobertura. Sem amostras, o p95 ou a soma de tokens fica `null`.

`idle_periods` cobre os intervalos com tarefas pendentes e nenhuma reserva em execução. A contagem muda quando mudam as causas, como `quota`, `dependencies`, `manual` ou `heavy_slot`. Uma espera simultânea conta uma vez em `idle_seconds`. Até haver um motivo registrado, a categoria é `awaiting_dispatch`. Motivos não reconhecidos ficam em `unknown`. Um período aberto tem `end: null` e duração até a consulta. Os horários refletem as transições observadas pela fila, com a reserva mantida até a confirmação de término. O relatório não mede a ociosidade física da máquina.

## Gates locais

O operador mantém a allowlist em um arquivo JSON privado fora da fila. Cada entrada fixa um executável `.exe`, os argumentos, o diretório de trabalho e o timeout. Autorize apenas validações locais e correções predefinidas, reversíveis e seguras para repetir após uma interrupção. Mantenha segredos fora dos argumentos e da saída. O programa filho roda com a conta e o ambiente do operador, com a entrada padrão redirecionada para `NUL` no Windows. Ele nasce suspenso dentro do Job Object e é retomado após o registro de sua identidade. O fechamento do último handle do Job encerra a árvore, inclusive se o tick for terminado à força antes de registrar o filho.

### Arquivos de controle e código candidato

A aprovação cobre a definição do gate e o SHA-256 de cada arquivo regular passado como elemento de `argv` depois do executável. Use `control_files` para incluir arquivos de controle adicionais, como módulos auxiliares ou configurações carregadas pelo script. Ambos aceitam caminhos absolutos ou relativos a `cwd`. Cada entrada explícita deve apontar para um arquivo regular legível. A aprovação também fixa o destino resolvido de cada arquivo e cobre os arquivos de controle da correção associada.

Arquivos de controle pertencem ao operador e definem como o gate é executado. O código candidato é o checkout que o gate testa. Passe o checkout como diretório ou deixe que o script de controle encontre os testes e a fonte a partir de `cwd`. A fila não varre esse diretório para calcular hashes. Para fixar um arquivo do candidato deliberadamente, liste-o em `control_files`. Um arquivo passado diretamente como argumento é tratado como controle. O recibo continua registrando o commit e o indicador de alterações locais do checkout antes do gate.

O tick confere a aprovação no despacho e novamente após preparar o recibo e adquirir o lock, imediatamente antes de registrar o lançamento. Mudanças na definição, nos bytes ou no destino de um arquivo de controle, assim como a remoção de um desses arquivos, bloqueiam a tarefa sem executar o gate. Restaure o conteúdo e a definição aprovados ou faça um novo cadastro após revisar as mudanças. Uma aprovação antiga sem hashes só pode continuar se o gate e sua eventual correção não tiverem arquivos de controle e a definição aplicável corresponder à aprovação antiga. Com arquivos de controle, faça um novo `add-gate --authorized` com outro ID.

### Limite de confiança no Windows

- Há uma janela residual entre ler os arquivos para verificar a aprovação e o processo abrir esses caminhos. A fila não trava nem faz cópias dos arquivos. O executável e as dependências carregadas indiretamente ficam fora da verificação de conteúdo, salvo quando listados em `control_files`. Mantenha os controles, executáveis e dependências em locais sob controle do operador.
- Operador e workers compartilham o mesmo usuário Windows e os direitos da conta. O hash e o Job Object reforçam o fluxo operacional, sem fornecer isolamento de segurança. Um worker sob essa conta pode alterar controles, a fila ou a tarefa agendada. Para rodar código ou workers sem confiança, use outra conta ou um ambiente isolado, com acesso de escrita limitado ao workspace próprio.

```json
{
  "version": 1,
  "heavy_lock": "C:/alethe/heavy.lock",
  "gates": {
    "test-queue": {
      "argv": ["C:/Python314/python.exe", "-B", "-m", "unittest", "discover", "-s", "tools/alethe-queue", "-p", "test_queue.py"],
      "cwd": "C:/alethe/checkout",
      "heavy": false,
      "min_memory_mib": 512,
      "min_disk_mib": 256,
      "max_attempts": 2,
      "timeout_seconds": 120
    }
  }
}
```

```powershell
python tools/alethe-queue/queue.py --dir C:/alethe/fila --gate-allowlist C:/alethe/gates.json add-gate verifique-fila --gate test-queue --authorized
python tools/alethe-queue/queue.py --dir C:/alethe/fila --gate-allowlist C:/alethe/gates.json tick --gates-only
```

O operador também pode fornecer o caminho com `ALETHE_QUEUE_GATE_ALLOWLIST`. Um tick com allowlist despacha exclusivamente gates e correções locais. Use `--depends-on ID` para tarefas que aguardam o resultado.

Todos os gates reservam o lock compartilhado de forma exclusiva, inclusive entradas antigas com `heavy: false`. Enquanto a fila não tiver um `heavy_lock` persistido, gates e planos pesados só podem usar `<fila-privada>/heavy.lock`. Para compartilhar o slot entre filas, declare o mesmo `heavy_lock` nas allowlists. O tick fixa o caminho em `queue.json` antes do despacho quando a allowlist declara `heavy_lock` e todas as entradas são válidas. Uma lista de gates vazia é válida. Omitir `heavy_lock` mantém o padrão sem fixá-lo. Depois de fixado, os planos pesados usam esse caminho e gates com outro caminho ficam bloqueados. Para trocar, edite `heavy_lock` em `queue.json` com a fila ociosa.

O diretório do lock deve existir em um volume local com suporte a hard links. Processos externos que compartilham o slot precisam criar esse arquivo de forma exclusiva e remover somente o próprio lock. A fila adia o gate quando o slot está ocupado, quando falta RAM ou disco ou quando a medição está indisponível. O adiamento preserva a tentativa. Os valores padrão são 512 MiB de RAM e 256 MiB livres por volume. A fila verifica os volumes do checkout, do estado, do lock e das evidências. Liste outros destinos que o gate usa, como caches e temporários, em `disk_paths`, com caminhos absolutos existentes.

Consulte `status` e `events.jsonl` para ver o recibo da execução. O SHA e o indicador de alterações locais são coletados antes do processo iniciar. Declare os caminhos absolutos esperados em `evidence_paths`. O `gate.log` privado reúne stdout e stderr. Em falhas, o diagnóstico registra as últimas 12 linhas completas disponíveis nos últimos 8 KiB. Cada linha aparece somente se corresponder a um literal público declarado em `diagnostic_lines`. As demais aparecem como `[output withheld]`.

Somente código zero dentro do prazo libera dependentes. O tick grava a limpeza pendente antes de liberar o processo suspenso. Antes de publicar o resultado ou devolver o slot, encerra os processos restantes no Job e aguarda até cinco segundos pela confirmação de zero processos ativos. Em erro ou prazo esgotado, o tick retorna 2 e preserva o lock sem publicar resultado. Após uma queda, a retomada automática exige prova de que o processo não iniciou ou de que o Job ficou vazio, além da saída dos processos registrados. Na dúvida, siga a recuperação acima. Um lock órfão só é retirado quando corresponde ao arquivo criado pela própria fila. Cancelamento explícito encerra a tarefa.

Uma entrada pode declarar `correction_gate` com o ID de outra entrada sem correção própria. Em caso de falha ou timeout, a fila cadastra essa correção uma vez para um tick posterior. O limite total `max_attempts` inclui o gate original, as tentativas interrompidas e a correção. A correção tem seu próprio recibo. Uma aprovação do gate original continua exigindo um resultado com código zero desse gate.

Para o Studio, use como `cwd` o checkout testado e fixe em `argv` o interpretador, o caminho absoluto de `studio_gate.py` e o caminho do mesmo checkout. O script roda `verify_alpha.py --part N` para as partes 1 a 10, na ordem, e devolve o código da primeira falha.

Testes locais com runner falso para planos e subprocessos reais para gates: `python -B -m unittest discover -s tools/alethe-queue -p test_queue.py -v`.
