# Fila do Alethe no Windows

Use Python com `pythonw.exe` na mesma instalação. Na raiz do repositório, use `python tools/alethe-queue/queue.py --dir <fila-privada>` seguido de um comando:

- `add A --plan <plano.json> --codex-home <perfil-dedicado> --checkpoint <checkpoint.md> --authorized`. Cadastre as dependências primeiro e repita `--depends-on ID` conforme necessário. Use `--heavy` para tarefas pesadas. Sem `--authorized`, a tarefa fica na fila.
- `tick` reconcilia os resultados do Alethe e despacha tarefas elegíveis. Só interrupções são retomadas automaticamente, até duas tentativas no total por padrão (`--max-attempts`). Na retomada, o plano recebe os caminhos do checkpoint e da última tentativa.
- `status` exibe a fila. `block ID` e `unblock ID` controlam tarefas pendentes. A fila reserva um slot por perfil e um slot pesado compartilhado entre todos os perfis do mesmo `--dir`. Um `heavy.lock` externo nesse diretório adia tarefas pesadas até o dono removê-lo. Atingir 90% em uma janela ativa de 5 h ou semanal também adia o despacho.
- `install-schedule` mostra o XML. `install-schedule --apply` registra um tick oculto a cada cinco minutos na sessão do usuário atual. `status --schedule` consulta o registro via XML e `remove-schedule` remove a tarefa identificada pelo marcador desta fila.

Use um diretório local privado fora do Git para `queue.json`, `events.jsonl` e os artefatos de execução. Use planos e checkpoints de confiança, mantenha o checkout disponível para o agendador e rode o tick fora de um worker Alethe.

## Registro de tentativas

O `events.jsonl` e o histórico do `status` ligam o despacho ao resultado pelo `attempt_id`, inclusive quando uma recusa de franquia permite tentar outro perfil sem consumir uma tentativa do limite. `profile` é o rótulo opaco e estável do perfil Codex entregue ao runner. Em planos com outros provedores, esse rótulo identifica apenas o contexto Codex da fila. A lista `workers` traz o provedor, o modelo e o esforço resolvidos no plano gravado pelo Alethe. Valores padrão que o runner delega ao CLI ficam `null`.

`quota_before` e `quota_after` trazem `5h` e `week`, com percentual restante e data de renovação das janelas ativas observadas. A leitura posterior usa o mesmo perfil e exige uma observação com data própria após a reserva, disponível na reconciliação. Os percentuais são leituras da conta e podem refletir uso simultâneo fora da fila. Janelas sem leitura válida ficam `null`. `duration_seconds` vem dos horários registrados pelo runner ou do tempo decorrido medido no tick para gates e falhas de lançamento. Sem medida disponível, fica `null`.

Para planos, o registro usa rótulos, estados e valores numéricos e preserva a privacidade dos prompts e da saída dos workers. Para gates, o registro privado inclui SHA, indicador de alterações locais, diretório de trabalho, argumentos, duração, código de saída e caminhos do log e das evidências declaradas. Os campos de perfil, franquia e workers ficam em `null`.

## Gates locais

O operador mantém a allowlist em um arquivo JSON privado fora da fila e protege o arquivo, os executáveis, os scripts e os checkouts contra alterações por workers. Cada entrada fixa um executável `.exe`, os argumentos, o diretório de trabalho e o timeout. Autorize apenas validações locais e correções predefinidas, reversíveis e seguras para repetir após uma interrupção. Mantenha segredos fora dos argumentos e da saída. O programa filho roda com a conta e o ambiente do operador, com entrada padrão fechada. A allowlist é o limite de autorização de comandos, e o Job Object controla a vida dos processos.

```json
{
  "version": 1,
  "heavy_lock": "J:/Lia/_ops/missoes-20261211/heavy.lock",
  "gates": {
    "test-queue": {
      "argv": ["C:/Python314/python.exe", "-B", "-m", "unittest", "discover", "-s", "tools/alethe-queue", "-p", "test_queue.py"],
      "cwd": "J:/Lia/Lia-Project",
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
python tools/alethe-queue/queue.py --dir J:/Lia/fila-privada --gate-allowlist J:/Lia/config/gates.json add-gate verifique-fila --gate test-queue --authorized
python tools/alethe-queue/queue.py --dir J:/Lia/fila-privada --gate-allowlist J:/Lia/config/gates.json tick --gates-only
```

O operador também pode fornecer o caminho com `ALETHE_QUEUE_GATE_ALLOWLIST`. Um tick com allowlist despacha exclusivamente gates e correções locais. O tick confere a impressão digital da definição aprovada ao cadastrar a tarefa. Alterações na definição bloqueiam o despacho até a restauração da política aprovada ou um novo cadastro. Use `--depends-on ID` para tarefas que aguardam o resultado.

Todos os gates reservam o lock compartilhado de forma exclusiva, inclusive entradas antigas com `heavy: false`. O valor padrão de `heavy_lock` fica em `<fila-privada>/heavy.lock`. O diretório do lock deve existir em um volume local com suporte a hard links. Processos externos que compartilham o slot precisam criar esse arquivo de forma exclusiva e remover somente o próprio lock. A fila adia o gate quando o slot está ocupado, quando falta RAM ou disco ou quando a medição está indisponível. O adiamento preserva a tentativa. Os valores padrão são 512 MiB de RAM e 256 MiB livres por volume. A fila verifica os volumes do checkout, do estado, do lock e das evidências. Liste outros destinos que o gate usa, como caches e temporários, em `disk_paths`, com caminhos absolutos existentes.

Consulte `status` e `events.jsonl` para ver o recibo da execução. O SHA e o indicador de alterações locais são coletados antes do processo iniciar. Declare os caminhos absolutos esperados em `evidence_paths`. O `gate.log` privado reúne stdout e stderr. Em falhas, o diagnóstico registra as últimas 12 linhas completas disponíveis nos últimos 8 KiB. Cada linha aparece somente se corresponder a um literal público declarado em `diagnostic_lines`. As demais aparecem como `[output withheld]`.

Somente código zero dentro do prazo libera dependentes. Após uma queda, o tick verifica a existência e a data de criação dos processos registrados. Com a morte comprovada, devolve o gate à fila se houver tentativas restantes. Um lock órfão só é retirado quando corresponde ao arquivo criado pela própria fila. Locks antigos sem prova de propriedade exigem intervenção do operador. Em timeout ou cancelamento, o Job Object do Windows encerra a árvore do gate. Cancelamento explícito encerra a tarefa.

Uma entrada pode declarar `correction_gate` com o ID de outra entrada sem correção própria. Em caso de falha ou timeout, a fila cadastra essa correção uma vez para um tick posterior. O limite total `max_attempts` inclui o gate original, as tentativas interrompidas e a correção. A correção tem seu próprio recibo. Uma aprovação do gate original continua exigindo um resultado com código zero desse gate.

Para o Studio, use como `cwd` o checkout testado e fixe em `argv` o interpretador, o caminho absoluto de `studio_gate.py` e o caminho do mesmo checkout. O script roda `verify_alpha.py --part N` para as partes 1 a 10, na ordem, e devolve o código da primeira falha.

Testes locais com runner falso para planos e subprocessos reais para gates: `python -B -m unittest discover -s tools/alethe-queue -p test_queue.py -v`.
