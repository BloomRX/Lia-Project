# Fila do Alethe no Windows

Use Python com `pythonw.exe` na mesma instalação. Na raiz do repositório, use `python tools/alethe-queue/queue.py --dir <fila-privada>` seguido de um comando:

- `add A --plan <plano.json> --codex-home <perfil-dedicado> --checkpoint <checkpoint.md> --authorized`. Cadastre as dependências primeiro e repita `--depends-on ID` conforme necessário. Use `--heavy` para tarefas pesadas. Sem `--authorized`, a tarefa fica na fila.
- `tick` reconcilia os resultados do Alethe e despacha tarefas elegíveis. Para planos, use o `python.exe` da instalação base do Windows. A fila recusa o executável de um venv nesse modo porque o redirecionador pode ter um PID diferente do runner. Só interrupções são retomadas automaticamente, até duas tentativas no total por padrão (`--max-attempts`). Na retomada, o plano recebe os caminhos do checkpoint e da última tentativa.
- `status` exibe a fila. `block ID` e `unblock ID` controlam tarefas pendentes. A fila reserva um slot por perfil. Planos pesados reservam `<fila-privada>/heavy.lock` antes do despacho e o retêm até a saída do runner, inclusive se o tick cair. Um lock externo adia o despacho até o dono removê-lo. Aguarde o fim dos planos pesados já em execução antes de atualizar uma fila antiga.
- `install-schedule` mostra o XML. `install-schedule --apply` registra um tick oculto a cada cinco minutos na sessão do usuário atual. A ação fixa o modo e o caminho da allowlist informada pela opção ou pelo ambiente na instalação. A instalação compara executável, argumentos e diretório de trabalho com o XML retornado pelo agendador, inclusive para uma tarefa já instalada. Uma ação antiga ou divergente exige remoção explícita pelo operador antes de reinstalar. `status --schedule` consulta o marcador de propriedade via XML e `remove-schedule` usa esse marcador para identificar a tarefa.

Use um diretório local privado fora do Git para `queue.json`, `events.jsonl` e os artefatos de execução. Use planos e checkpoints de confiança, mantenha o checkout disponível para o agendador e rode o tick fora de um worker Alethe.

## Registro de tentativas

O `events.jsonl` e o histórico do `status` ligam o despacho ao resultado pelo `attempt_id`, inclusive quando uma recusa de franquia permite tentar outro perfil sem consumir uma tentativa do limite. `profile` é o rótulo opaco e estável do perfil Codex entregue ao runner. Em planos com outros provedores, esse rótulo identifica apenas o contexto Codex da fila. A lista `workers` traz o provedor, o modelo e o esforço resolvidos no plano gravado pelo Alethe. Valores padrão que o runner delega ao CLI ficam `null`.

`queue.json` guarda o histórico durável. Ao abrir a fila, o comando recompõe `events.jsonl` se ele estiver ausente, incompleto ou divergente. O tick recupera o recibo do sucesso antes de despachar dependentes. Um modelo recebido como argumento do CLI só entra no recibo quando tem formato de modelo do Codex; qualquer outro valor fica `null`.

`quota_before` e `quota_after` trazem `5h` e `week`, com percentual restante e data de renovação das janelas ativas observadas. A leitura posterior usa o mesmo perfil e exige uma observação com data própria após a reserva, disponível na reconciliação. Os percentuais são leituras da conta e podem refletir uso simultâneo fora da fila. Janelas sem leitura válida ficam `null`. `duration_seconds` vem dos horários registrados pelo runner ou do tempo decorrido medido no tick para gates e falhas de lançamento. Sem medida disponível, fica `null`.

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

Somente código zero dentro do prazo libera dependentes. Antes de publicar o resultado ou liberar o lock, o tick encerra os processos que restam no Job Object do Windows e confirma que ele está vazio. Se a confirmação falhar, o lock fica reservado para revisão do operador. Após uma queda, o tick verifica a existência e a data de criação dos processos registrados. Com a morte comprovada, devolve o gate à fila se houver tentativas restantes. Um lock órfão só é retirado quando corresponde ao arquivo criado pela própria fila. Locks antigos sem prova de propriedade exigem intervenção do operador. Cancelamento explícito encerra a tarefa.

Uma entrada pode declarar `correction_gate` com o ID de outra entrada sem correção própria. Em caso de falha ou timeout, a fila cadastra essa correção uma vez para um tick posterior. O limite total `max_attempts` inclui o gate original, as tentativas interrompidas e a correção. A correção tem seu próprio recibo. Uma aprovação do gate original continua exigindo um resultado com código zero desse gate.

Para o Studio, use como `cwd` o checkout testado e fixe em `argv` o interpretador, o caminho absoluto de `studio_gate.py` e o caminho do mesmo checkout. O script roda `verify_alpha.py --part N` para as partes 1 a 10, na ordem, e devolve o código da primeira falha.

Testes locais com runner falso para planos e subprocessos reais para gates: `python -B -m unittest discover -s tools/alethe-queue -p test_queue.py -v`.
