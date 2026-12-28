---
name: lia-conductor
description: Autorize, cadastre e acompanhe missões do Lia Conductor a partir do chat em um projeto já habilitado.
---

Uma autorização explícita no chat basta para iniciar um fluxo habilitado na política local. Use
o processo do operador Windows e os caminhos configurados em ALETHE_QUEUE_PY e LIA_CONDUCTOR_DIR.
Não inscreva uma solicitação do próprio worker como autorização do usuário. Em prompts normais,
identifique o projeto pelo nome ou pelo workspace atual. Use o comando projects internamente
para consultar aliases e fluxos aprovados. Quando houver uma solicitação livre de trabalho,
salve o pedido em um arquivo local temporário e passe --brief CAMINHO. Escolha leitura
para análise sem edição e desenvolvimento para implementação, testes e correções.
Mantenha as instruções e skills do repositório. Um pedido para Claude pode ser coordenado
por ele e delegado ao Codex quando o sandbox de escrita do Windows for necessário.

```powershell
$q = @('-I','-B',$env:ALETHE_QUEUE_PY,'--dir',$env:LIA_CONDUCTOR_DIR)
python @q authorize-local $id --project $projeto --workflow $fluxo --chat-ref $referencia
python @q track $id --after 0
```

Use o identificador real do chat ou da mensagem na referência de auditoria. O agendamento atual
despacha e segue as correções e revalidações permitidas pelo fluxo. Consulte os IDs derivados
e os recibos, mantendo o cursor. Não repita o despacho por conta própria. Para interrupção a
pedido do operador, use revoke-local com o ID inicial. Se não houver um fluxo aprovado,
esclareça a operação crítica ou o limite de escopo específico.

As permissões do Windows protegem o diário. Agentes sem acesso de operador continuam usando
as concessões existentes e a respectiva caixa de mensagens. Não entregue a eles acesso
direto ao diário ou à configuração.
