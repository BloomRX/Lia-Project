---
name: lia-conductor
description: Prepare, cadastre e acompanhe missões assinadas do Lia Conductor em sessões Codex e Claude no Windows. Use para consultar estado, recibos e bloqueios da fila compartilhada.
---

Reutilize o brief e a faixa de lia-agent-orchestration. Selecione somente as referências necessárias do Hub. Não abra outro scheduler nem invoque workers. Use o caminho do pacote aprovado em ALETHE_QUEUE_PY e a fila indicada pelo operador em LIA_CONDUCTOR_DIR. Sem esses valores, informe a dependência. Não adivinhe a fila.

No PowerShell, use Python base. Prepare no diretório privado da sessão, fora da fila. Substitua variáveis pelos dados aprovados.

```powershell
$q = @('-I','-B',$env:ALETHE_QUEUE_PY,'--dir',$env:LIA_CONDUCTOR_DIR)
python @q prepare $id pedido.json --project $projeto --tier $faixa --brief brief.md --requester $autor --approver $aprovador
```

Repita --context CHAVE e --depends-on ID quando necessário. Guarde o ID e o SHA-256. Prepare só cria o pedido. Cada titular assina os mesmos bytes conforme CONDUCTOR.md. Nunca acesse chaves privadas, assine por alguém ou use add --authorized. Sem permissão de operação ou sem os dois arquivos pedido.json.requester e pedido.json.approver, entregue ao operador e aguarde. Com autorização, use:

```powershell
python @q submit pedido.json
python @q track $id --after 0
```

Retome com o cursor devolvido. Após timeout reenvie somente os mesmos bytes. Consulte receipts ID apenas para evidência necessária. Informe estado, motivo, tentativa, próximo passo e cursor. Não desbloqueie, renove, cancele ou revise débitos por conta própria.
