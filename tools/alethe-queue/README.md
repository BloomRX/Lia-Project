# Fila do Alethe no Windows

Use Python com `pythonw.exe` na mesma instalação. Na raiz do repositório, use `python tools/alethe-queue/queue.py --dir <fila-privada>` seguido de um comando:

- `add A --plan <plano.json> --codex-home <perfil-dedicado> --checkpoint <checkpoint.md> --authorized`. Cadastre as dependências primeiro e repita `--depends-on ID` conforme necessário. Use `--heavy` para tarefas pesadas. Sem `--authorized`, a tarefa fica na fila.
- `tick` reconcilia os resultados do Alethe e despacha tarefas elegíveis. Para planos, use o `python.exe` da instalação base do Windows. A fila recusa o executável de um venv nesse modo porque o redirecionador pode ter um PID diferente do runner. Só interrupções são retomadas automaticamente, até duas tentativas no total por padrão (`--max-attempts`). Na retomada, o plano recebe os caminhos do checkpoint e da última tentativa.
- `status` exibe a fila. `block ID` e `unblock ID` controlam tarefas pendentes. A fila reserva um slot por perfil. Planos pesados reservam `<fila-privada>/heavy.lock` antes do despacho e o retêm até a saída do runner, inclusive se o tick cair. Um lock externo adia o despacho até o dono removê-lo. Aguarde o fim dos planos pesados já em execução antes de atualizar uma fila antiga.
- `install-schedule` mostra o XML. `install-schedule --apply` registra um tick oculto a cada cinco minutos na sessão do usuário atual. A ação fixa o modo e o caminho da allowlist informada pela opção ou pelo ambiente na instalação. A instalação compara executável, argumentos e diretório de trabalho com o XML retornado pelo agendador, inclusive para uma tarefa já instalada. Uma ação antiga ou divergente exige remoção explícita pelo operador antes de reinstalar. `status --schedule` consulta o marcador de propriedade via XML e `remove-schedule` usa esse marcador para identificar a tarefa.

Use um diretório local privado fora do Git para `queue.json`, `events.jsonl` e os artefatos de execução. Mantenha a fila no mesmo computador. Use planos e checkpoints de confiança, mantenha o checkout disponível para o agendador e rode o tick fora de um worker Alethe.

### Agendamentos existentes

Para planos, tanto a prévia XML quanto o registro exigem o Python base. Uma tarefa antiga que aponta para o venv continuará falhando até a reinstalação. Com a fila ociosa, use o Python base e a mesma opção `--dir` em cada comando. Confira `status --schedule`, execute `remove-schedule`, confira a ação com `install-schedule` e registre com `install-schedule --apply`. Deixe `ALETHE_QUEUE_GATE_ALLOWLIST` sem valor para planos. O agendamento exclusivo de gates com allowlist continua aceitando venv.

### Recuperação de tentativas

Cada plano tem um supervisor destacado que cria o runner suspenso em um Job Object. O runner confirma seu próprio PID e horário de criação em `runs/<tentativa>/runner.json` antes de executar os workers. O supervisor registra `job_empty` somente após a saída do runner e a drenagem do Job. O tick exige essa confirmação para concluir ou retomar o plano, inclusive após recusa de franquia durante a execução. Na mesma fila, planos que escrevem sem isolamento no mesmo worktree aguardam a liberação do escritor anterior.

Se faltar prova, `status` mantém a reserva em `running` e mostra o motivo e o comando em `reason`. Aguarde a conclusão e rode outro `tick`. Se a dúvida persistir, inclusive em registros antigos sem identidade confirmada, faça o seguinte.

1. Rode `tick` para registrar a inicialização atual do Windows e consulte `status`. Preserve as alterações e o checkpoint.
2. Quando for seguro interromper os trabalhos locais, use **Reiniciar** no Windows.
3. Na mesma instalação do Windows, execute `python tools/alethe-queue/queue.py --dir <fila-privada> recover <ID> --attempt <tentativa>` com os valores de `reason`. O comando exige o token de 32 dígitos hexadecimais da tentativa, a mesma instalação e outra inicialização do Windows. Ele preserva o resultado final do plano quando disponível. Se a execução ficou sem resultado, registra a interrupção. O próximo `tick` reavalia o despacho dentro do limite de tentativas.

A fila guarda um hash do identificador da instalação junto ao identificador de inicialização. Para registros anteriores a essa verificação, rode o primeiro `tick` na instalação de origem **antes** de reiniciar. Uma inicialização antiga sem identificação da instalação não serve como prova. O comando `recover` não funciona no WSL.

Uma fila antiga pode ter reservado o gate antes de gravar a tentativa. Nesse caso, `status` mostra o comando em `gate_lease.reason` após o primeiro `tick`. Siga os mesmos passos de reinicialização e use `recover --gate-lease --attempt <token>` no passo 3. A operação libera apenas a reserva, sem consumir tentativa. Se houver um lock, ele precisa ser o mesmo arquivo que o marcador do token. Um lock de terceiros mantém a reserva intacta.

O desaparecimento de um PID, a reutilização de um PID e um arquivo de estado ausente não comprovam a saída dos descendentes. Preserve os locks e os arquivos da tentativa durante a recuperação.

## Registro de tentativas

Na pasta privada da fila, `accounts.json` pode mapear `P1` a `P4` para diretórios dedicados, por exemplo `{"P1":"C:/perfis/um","P2":"C:/perfis/dois"}`. Com o arquivo presente, só candidatos mapeados concorrem. Sem candidato mapeado ou com mapa inválido, a tarefa fica bloqueada com motivo em `status`. O próximo `tick` confere de novo. Sem arquivo, o despacho continua e a coleta do rótulo falha. O perfil padrão nunca é aceito.

Cada resultado em `queue.json` inclui `worker_receipts`, também visível em `events.jsonl` e `status`. Cada recibo liga tarefa, tentativa, execução e worker. Guarda o rótulo do despacho, último `turn_context` da sessão identificada pelo runner, duração, tokens e resultado do worker. O Git registra HEAD e árvore suja no diretório do plano ao despachar e no diretório efetivo ao encerrar o Job. Os campos antigos `profile` e `workers` do evento continuam indicando a chave opaca e os parâmetros do plano.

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

Testes locais com runner falso para planos e subprocessos reais para gates: `python -B -m unittest discover -s tools/alethe-queue -p test_queue.py -v`.
