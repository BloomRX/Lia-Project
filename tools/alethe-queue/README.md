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

O registro de tentativas usa rótulos, estados e valores numéricos sem copiar caminhos, métricas de tokens, prompts ou saída dos workers. Escolha IDs e nomes de modelo que possam aparecer no log. O estado privado da fila mantém os caminhos necessários para executar e retomar as tarefas. Gates locais têm duração e resultado, com campos de perfil, franquia e workers em `null`.

## Gates locais

O operador mantém a allowlist em um arquivo JSON privado fora da fila, em um diretório que os workers não possam alterar. Cada entrada fixa o executável, os argumentos, o diretório de trabalho, o uso do slot pesado e o timeout. Use caminhos absolutos e um executável `.exe` no Windows. Mantenha o executável, os scripts e o checkout sob controle do operador. Autorize somente comandos de validação local e mantenha segredos fora dos argumentos e da saída.

```json
{
  "version": 1,
  "gates": {
    "test-queue": {
      "argv": ["C:/Python314/python.exe", "-B", "-m", "unittest", "discover", "-s", "tools/alethe-queue", "-p", "test_queue.py"],
      "cwd": "J:/Lia/Lia-Project",
      "heavy": false,
      "timeout_seconds": 120
    }
  }
}
```

```powershell
python tools/alethe-queue/queue.py --dir J:/Lia/fila-privada --gate-allowlist J:/Lia/config/gates.json add-gate verifique-fila --gate test-queue --authorized
python tools/alethe-queue/queue.py --dir J:/Lia/fila-privada --gate-allowlist J:/Lia/config/gates.json tick
```

O operador pode fornecer o caminho também com `ALETHE_QUEUE_GATE_ALLOWLIST` no ambiente do tick, inclusive quando ele já é chamado pelo agendador. A tarefa guarda o ID e a impressão digital da entrada aprovada. Alterar a entrada bloqueia seu despacho até restaurar a definição original ou cadastrar um novo ID de tarefa com a nova aprovação. `--depends-on ID` funciona tanto no gate quanto nas tarefas que precisam aguardar seu resultado.

O tick chama o executável diretamente, sem shell, com o ambiente do operador e a entrada padrão fechada. O gate roda no próprio tick, sem perfil, cota ou agente. Planos da fila usam os provedores do Alethe e o tick recusa `provider: custom`. A fila mantém seu lock até o gate terminar. Um gate pesado também ocupa `heavy.lock`. Ferramentas externas que compartilham o slot devem criar esse arquivo de forma exclusiva e remover apenas o próprio lock.

Consulte `status` para ver estado, código de saída e caminho do `gate.log`, que reúne stdout e stderr. Só código zero no prazo libera dependentes. Em timeout ou cancelamento, o Job Object do Windows encerra a árvore do gate. Um tick encerrado à força deixa o gate interrompido para reconciliação no próximo tick e pode deixar `heavy.lock` para revisão do operador. Confira se o lock pertence à execução encerrada e se nenhum processo continua ativo antes de removê-lo. Gates interrompidos, vencidos ou reprovados não são repetidos automaticamente.

Testes locais com runner falso para planos e subprocessos reais para gates: `python -B -m unittest discover -s tools/alethe-queue -p test_queue.py -v`.
