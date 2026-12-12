# Fila do Alethe no Windows

Use Python com `pythonw.exe` na mesma instalação. Na raiz do repositório, use `python tools/alethe-queue/queue.py --dir <fila-privada>` seguido de um comando:

- `add A --plan <plano.json> --codex-home <perfil-dedicado> --checkpoint <checkpoint.md> --authorized`. Cadastre as dependências primeiro e repita `--depends-on ID` conforme necessário. Use `--heavy` para tarefas pesadas. Sem `--authorized`, a tarefa fica na fila.
- `tick` reconcilia os resultados do Alethe e despacha tarefas elegíveis. Só interrupções são retomadas automaticamente, até duas tentativas no total por padrão (`--max-attempts`). Na retomada, o plano recebe os caminhos do checkpoint e da última tentativa.
- `status` exibe a fila. `block ID` e `unblock ID` controlam tarefas pendentes. A fila reserva um slot por perfil e um slot pesado compartilhado entre todos os perfis do mesmo `--dir`. Um `heavy.lock` externo nesse diretório adia tarefas pesadas até o dono removê-lo. Atingir 90% em uma janela ativa de 5 h ou semanal também adia o despacho.
- `install-schedule` mostra o XML. `install-schedule --apply` registra um tick oculto a cada cinco minutos na sessão do usuário atual. `status --schedule` consulta o registro via XML e `remove-schedule` remove a tarefa identificada pelo marcador desta fila.

Use um diretório local privado fora do Git para `queue.json`, `events.jsonl` e os artefatos de execução. Use planos e checkpoints de confiança, mantenha o checkout disponível para o agendador e rode o tick fora de um worker Alethe.

Testes locais com runner falso: `python -B -m unittest discover -s tools/alethe-queue -p test_queue.py -v`.
