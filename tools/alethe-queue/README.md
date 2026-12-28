# Fila do Alethe no Windows

O [núcleo Lia Conductor](CONDUCTOR.md) acrescenta missões assinadas, perfis, orçamento e notificações ao mesmo motor. Consulte o procedimento de migração antes de habilitar a política.

Use Python com `pythonw.exe` na mesma instalação. Na raiz do repositório, use `python tools/alethe-queue/queue.py --dir <fila-privada>` seguido de um comando:

- `add A --plan <plano.json> --codex-home <perfil-dedicado> --checkpoint <checkpoint.md> --authorized`. Cadastre as dependências primeiro e repita `--depends-on ID` conforme necessário. Use `--heavy` para tarefas pesadas. Sem `--authorized`, a tarefa fica na fila.
- `tick` reconcilia os resultados do Alethe e despacha tarefas elegíveis. Para planos, use o `python.exe` da instalação base do Windows. A fila recusa o executável de um venv nesse modo porque o redirecionador pode ter um PID diferente do runner. Só interrupções são retomadas automaticamente, até duas tentativas no total por padrão (`--max-attempts`). Um codex encerrado pelo sistema (saídas 3221225786 e 1073807364) ou um runner parado por Ctrl+Break também contam como interrupção. Na retomada, inclusive depois de a conta esgotar no meio, o plano recebe os caminhos do checkpoint e da última tentativa.
- Conta esgotada: só o evento de encerramento do provedor (`failureSource: closing_event`) devolve a missão sem cobrar tentativa. Palavras em `stderr`, em `result.md` ou em linhas anteriores não decidem nada, e outros executores que não emitem esse evento continuam com falha comum, cobrada. A devolução tem limite de três por missão (`quota_returns`, guardado em `queue.json`); depois disso a missão fica `blocked`, sem gastar mais conta, com o motivo em `reason`. `unblock ID` libera e zera o contador. Quem voltou por franquia espera atrás das demais missões da fila, na conta reserva também.
- Missão que provadamente nunca rodou (há `guard.json` e não há `runner.json`) e despacho interrompido antes da autorização não cobram tentativa, mas têm limite próprio de cinco devoluções (`dispatch_returns`); ao chegar nele a missão para do mesmo modo, e `unblock ID` a libera. Para o registro da fila, o erro do provedor guarda só a categoria, nunca a mensagem.
- `status` exibe a fila. `block ID` e `unblock ID` controlam tarefas pendentes. A fila reserva um slot por perfil. Planos pesados reservam `<fila-privada>/heavy.lock` antes do despacho e o retêm até a saída do runner, inclusive se o tick cair. Um lock externo adia o despacho até o dono removê-lo. Aguarde o fim dos planos pesados já em execução antes de atualizar uma fila antiga.
- `install-schedule` mostra o XML. `install-schedule --apply` registra um tick oculto a cada cinco minutos na sessão do usuário atual. A ação fixa o modo e o caminho da allowlist informada pela opção ou pelo ambiente na instalação. A instalação compara executável, argumentos e diretório de trabalho com o XML retornado pelo agendador, inclusive para uma tarefa já instalada. Uma ação antiga ou divergente exige remoção explícita pelo operador antes de reinstalar. `status --schedule` consulta o marcador de propriedade via XML e `remove-schedule` usa esse marcador para identificar a tarefa.

Use um diretório local privado fora do Git para `queue.json`, `events.jsonl` e os artefatos de execução. Mantenha a fila no mesmo computador. Use planos e checkpoints de confiança, mantenha o checkout disponível para o agendador e rode o tick fora de um worker Alethe.

### Agendamentos existentes

O laço iniciado pelo aplicativo pode terminar quando ele fecha. Um plano já destacado pode terminar sozinho. É o próximo `tick` que recolhe o resultado e despacha o dependente. Um passe com `--gates-only` também recolhe resultados, mas só lança gates. O XML gerado usa `InteractiveToken` e `IgnoreNew`. Com o aplicativo fechado, o usuário precisa continuar conectado ao Windows. Depois de reiniciar, aguarde o login.

Antes de qualquer mudança, confira as tarefas de planos e de gates no Agendador. Compare a ação, a versão de `queue.py`, o diretório da fila, o Python base com `pythonw.exe`, o ambiente necessário ao executor e a última execução. Uma cópia instalada em outro diretório não recebe alterações deste checkout. O modo de gates aceita venv. O nome que o instalador calcula depende só da fila, portanto os dois modos não podem ser instalados por ele sob o mesmo nome.

Na raiz da versão aprovada, com `$Fila` definido como caminho absoluto privado, a prévia abaixo não registra tarefa. O argumento vazio fixa o modo de planos mesmo com uma lista de gates no ambiente.

```powershell
Get-ScheduledTask -TaskName 'Lia-Alethe-Queue*','Lia-Alethe-Gates*' |
    Select-Object TaskPath, TaskName, State
python -B tools/alethe-queue/queue.py --dir $Fila --gate-allowlist= install-schedule
```

**Somente com autorização e fila ociosa.** Se a tarefa de planos já está correta e ativa, use-a como está. Se está correta e desabilitada, selecione a tarefa exata em `$Planos` e use `Enable-ScheduledTask -InputObject $Planos`. A volta é `Disable-ScheduledTask -InputObject $Planos` apenas se estava desabilitada. Deixe a tarefa de gates intacta. Se a ação divergir ou a consulta falhar, preserve a definição anterior para revisão. Não sobreponha agendamentos nem versões da fila.

Somente se **não houver** agendamento para a fila e a criação for autorizada, acrescente `--apply` à prévia para um passe oculto a cada cinco minutos. Para desfazer apenas essa criação, use `python -B tools/alethe-queue/queue.py --dir $Fila remove-schedule` e confira a ausência pelo Agendador. O marcador de propriedade identifica a fila, por isso registre antes qual tarefa existia. Preserve `queue.json`, tentativas, recibos e checkpoints. Reative o laço original somente depois da retirada do passe de ensaio.

**Ensaio coordenado.** Isole duas missões pequenas autorizadas A e B, com B dependente de A, sem outros trabalhos elegíveis. Pause o laço da sessão. Feche o aplicativo enquanto A roda e permaneça conectado. Sem passe manual, verifique pelo histórico do Agendador e pelos eventos da fila um despacho de A, um recibo final de A e um despacho de B, nessa ordem. Espere outro intervalo e confira que os identificadores não se repetem. Após a volta, confira o estado original das tarefas, a ausência de nova execução pelo agendamento retirado e os mesmos recibos. Não restaure um diário antigo sobre resultados novos.

### Recuperação de tentativas

O passe grava `dispatching` antes de iniciar o guardião. Ainda sob a trava da fila, grava a autorização `pending` junto com o evento de despacho. O supervisor confere a autorização da tentativa sob a mesma trava. Se o passe morrer antes da confirmação e não houver sinal de execução, o seguinte devolve a tentativa sem cobrar uma repetição. Um supervisor atrasado não pode iniciar a tentativa abandonada.

Cada plano tem um guardião destacado que cria um Job Object exclusivo e passa o handle original por herança ao supervisor. Ambos ficam fora desse Job. O supervisor cria o runner suspenso dentro dele. O runner confirma seu próprio PID e horário de criação em `runs/<tentativa>/runner.json` antes de executar os workers. O supervisor registra `job_empty` somente após a saída do runner e a drenagem do Job. Na mesma fila, planos que escrevem sem isolamento no mesmo worktree aguardam a liberação do escritor anterior.

Nos planos com Job identificado e contador de boot, o passe verifica automaticamente o reinício pelas mesmas provas de `recover`. Na mesma inicialização, se faltou confirmação do supervisor em um passe anterior, o próximo pode aproveitar `guard.json` da própria tentativa. Mesmo sem `state.json`, a fila verifica os resultados dos workers registrados no despacho. Só texto em `result.md`, resultados parciais ou dados inconsistentes exigem conferência. Preserve os originais e recupere os registros finais legíveis antes de repetir o passe. O `tick` continua recusando esses casos. O comando `recover` os libera, desde que a prova mostre que nenhum processo do plano está vivo: a tentativa fica `interrupted`, é cobrada, o histórico traz `decision: explicit` e o resultado nunca conta como sucesso. Confira os arquivos antes de decidir, porque o plano será refeito.

O supervisor usa `maxWallSeconds` do plano ou da política ou, na ausência desse limite, a soma dos prazos dos workers. Nos dois casos, acrescenta 15 minutos para a inicialização anterior ao `BudgetTracker` e o encerramento, mais 5 minutos por worker para a preparação e dois snapshots Git de até 120 segundos cada. Esgotado o prazo, o supervisor encerra os processos do Job e verifica a drenagem. O prazo por si só nunca libera a reserva.

Se faltar prova, a reserva continua em `running`. Aguarde a conclusão, rode outro `tick` e consulte `status`. Preserve os arquivos da tentativa, o checkpoint e o lock. Na instalação Windows de origem, use o ID e o token de 32 dígitos hexadecimais mostrados em `reason`.

```text
python tools/alethe-queue/queue.py --dir <fila-privada> recover <ID> --attempt <tentativa>
```

**Sem reiniciar.** Quando o supervisor sai, inclusive se cair ou esgotar os 15 minutos de espera pelo lock da fila, o guardião encerra os processos restantes e consulta o handle original. Só depois de observar zero processos ativos grava `guard.json` na pasta da tentativa e sai. O comando `recover` aceita essa prova ou a confirmação do supervisor em `runner.json`. Gates continuam exigindo `cleanup=empty` na tentativa e na reserva. O comando não encerra processos.

Cada plano ou gate novo grava `job_name` antes do lançamento. O Job é global entre sessões, exclusivo da tentativa e sem breakaway. Fechar o último handle inicia o encerramento da árvore. O nome pode desaparecer ou ser reutilizado enquanto o encerramento ainda está em curso. A consulta por nome só pode impedir a recuperação, por exemplo se houver processos ativos ou erro de consulta.

**Após reiniciar.** Se o guardião também caiu e faltou prova de drenagem, use **Reiniciar** quando for seguro e repita o comando. O hash `windows_machine` deve corresponder à instalação atual. A hora de boot do kernel precisa ser estritamente posterior a `reserved_at` e aos horários de criação registrados, inclusive `runner_birth`. Para registros novos também é obrigatório o avanço do [contador BootId do Windows](https://learn.microsoft.com/windows-hardware/design/device-experiences/oem-hvci-enablement), gravado em `boot_counter`. Se a fila ainda não identificou a instalação, rode o primeiro `tick` na origem antes de reiniciar.

**Legados sem contador.** Ajustes do relógio podem deslocar a hora de boot do kernel. Por isso, a criação do processo System (PID 4), fixada na inicialização, também precisa ser estritamente posterior a todos os horários da tentativa. Planos com `boot` válido e `runner_birth` podem repetir o GUID e dispensam `runner.json`. Dados inacessíveis ou ambíguos e horários iguais mantêm a reserva.

Para detectar recuo seguido de correção, `recover` também lê o log System com `System32\wevtutil.exe`, sem elevação. A ordem de `EventRecordID` identifica o último boot (Kernel-Boot 27). Desde esse marcador, a soma das diferenças absolutas entre `OldTime` e `NewTime` dos ajustes (Kernel-General 1) deve ser de até 60 segundos. Limpeza de log (Eventlog 104), erro de leitura, XML inesperado ou marcador ausente nos 1.024 eventos filtrados mais recentes mantêm a reserva.

Com a prova, `recover` preserva o resultado final disponível ou registra a interrupção. Se todos os workers publicaram `outcome.json` com sucesso, uma interrupção tardia do runner não provoca novo despacho. O próximo `tick` reavalia as tentativas pendentes. A recuperação não funciona no WSL.

Uma fila antiga pode ter reservado o gate antes de gravar a tentativa. Nesse caso, `status` mostra o comando em `gate_lease.reason` após o primeiro `tick`. Reinicie e use `recover --gate-lease --attempt <token>`. A operação libera apenas a reserva, sem consumir tentativa. Se houver um lock, ele precisa ser o mesmo arquivo que o marcador do token. Um lock de terceiros mantém a reserva intacta.

## Registro de tentativas

Na pasta privada da fila, `accounts.json` pode mapear `P1` a `P4` para diretórios dedicados, por exemplo `{"P1":"C:/perfis/um","P2":"C:/perfis/dois"}`. Com o arquivo presente, só candidatos mapeados concorrem. Sem candidato mapeado ou com mapa inválido, a tarefa fica bloqueada com motivo em `status`. O próximo `tick` confere de novo. Sem arquivo, o despacho continua e a coleta do rótulo falha. O perfil padrão nunca é aceito.

Para autorizar explicitamente a conta pessoal do Codex como último recurso, crie `<fila-privada>/reserve.json` apenas com `{"codex_home": "C:/caminho/.codex", "floor_percent": 20}` (piso inteiro de 20 a 90, pasta existente e diferente de todas as contas em `accounts.json`) e cadastre cada tarefa elegível com `add --reserve`. A reserva é o único lugar que aceita `~/.codex`, roda no máximo uma missão por vez, exige `accounts.json` válido e só entra quando nenhuma conta principal pode atender, ao menos uma foi recusada por ocupação, cota ou falta de leitura e a folga semanal utilizável das contas principais (`restante - 5`, apenas onde `restante > custo + 5`) fica abaixo da demanda acumulada (a tarefa e tarefas de plano autorizadas, sem bloqueio manual, registradas antes dela em `queued` ou `interrupted` com tentativas restantes, ou em `running` fora da reserva). Antes do despacho a fila consulta a cota real via `codex app-server` (sem ler `sessions/`), recusa falha, janela ausente ou `restante <= custo + floor_percent` e espera 15 a 60 minutos após uma recusa. Aceita somente workers `codex` com `args[0] == "exec"` sem flags proibidas (`danger-full-access`, `--dangerously-bypass-approvals-and-sandbox`, `--dangerously-bypass-hook-trust`, `--enable`, `--profile`, `-p`), inserindo `--ignore-user-config --ignore-rules --ephemeral --disable hooks --disable plugins --disable apps --disable computer_use --disable browser_use` somente na cópia da tentativa e registrando a conta como `RESERVA`.

Na retomada, o saldo anterior não autoriza uma nova tentativa. A conta permanece ocupada enquanto a saída não estiver confirmada, mesmo se mudar a pasta configurada. A retirada do arquivo impede novos despachos na reserva, inclusive pelo supervisor ainda à espera, e suprime a consulta de saldo no fechamento. Não encerra um processo já em execução nem apaga o resultado. O piso é aplicado após descontar o custo estimado em cada janela.

Cada resultado em `queue.json` inclui `worker_receipts`, também visível em `events.jsonl` e `status`. Cada recibo liga tarefa, tentativa, execução e worker. Guarda o rótulo do despacho, último `turn_context` da sessão identificada pelo runner, duração, tokens e resultado do worker. Os campos antigos `profile` e `workers` do evento continuam indicando a chave opaca e os parâmetros do plano.

Após confirmar sua identidade e antes de executar o plano, o runner registra o HEAD e se há alterações no diretório previsto para cada worker. Ao confirmar que o Job está vazio, o supervisor repete a coleta no diretório efetivo. Ambas as leituras ocorrem fora do lock da fila. Sem registro final da própria tentativa, `git_after` recebe `collection_failed` e a reconciliação não consulta o checkout.

`quota_before` e `quota_after` mostram saldo e renovação de `5h` e `week` do perfil, compartilhados pelo plano. A leitura posterior exige observação após a reserva e pode incluir uso externo. Nos recibos, ausência na fonte vira `not_reported` e falhas de coleta trazem `status` igual a `collection_failed` e motivo curto.

`python tools/alethe-queue/queue.py --dir <fila-privada> report` imprime Markdown usando só o histórico. Soma segundos de worker e tokens informados pelo runner (leituras de cache excluídas na contagem por componentes), com cobertura por modelo/esforço e tarefa. Tentativas antigas sem recibo ficam separadas.

Uma janela ativa com franquia insuficiente adia o despacho até a renovação. Uma recusa do runner também impõe espera por perfil entre ticks, mesmo sem leitura local válida. A espera começa em 10 minutos, dobra a cada recusa consecutiva, chega a no máximo 120 minutos e é zerada por uma execução bem-sucedida.

Para planos, o registro usa rótulos, estados e valores numéricos. Para gates, o recibo inclui o identificador e o digest da definição, SHA, indicador de alterações locais, duração, código de saída e caminho relativo do log. Os campos de perfil, franquia e workers ficam em `null`. Os caminhos operacionais e o diagnóstico filtrado ficam nos detalhes privados da tarefa. A abertura da fila retira campos sensíveis dos recibos antigos e atualiza o log local. Cópias anteriores continuam exigindo o mesmo cuidado que os arquivos privados da fila.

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

### Fechamento e Conductor

O passe não executa os outros passos do laço da sessão, como atualizar painel, consumo e checkpoint. Para tirar o fechamento da sessão, use `add-gate --depends-on` e a lista aprovada para verificações sem janela, varredura dos arquivos permitidos, testes locais, build e verificação de cópia. Identifique cada operação por missão, tentativa e revisão. Uma cópia autorizada precisa conferir se o destino já contém os mesmos dados e recusar sobrescrita divergente. Só promova operações seguras de repetir após uma interrupção. A gravação em Git e a escolha do que integrar continuam sob revisão e autorização explícitas. Janela, captura e aceite visual exigem sessão interativa coordenada.

O caminho mais curto para o Conductor é ler os recibos por tentativa e acompanhar as dependências já cadastradas na fila. Para o resultado, use a pasta da tentativa confirmada em vez do arquivo mais recente. Preserve a distinção entre o sucesso do plano, o dos gates e o aceite humano. Mantenha o despacho no `tick` existente.

Testes locais com planos sintéticos, processos reais do Windows e Agendador simulado em `python -I -B -m unittest discover -s tools/alethe-queue -p test_queue.py -v`. Use `-k recovery_` para o recorte de recuperação.
