# Stage · saldo de contexto de Skills por turno

O Stage é dono do pedido de conversa e aplica o saldo de 8.192 bytes UTF-8 ao texto das referências de Skill selecionadas para um único turno. A CLI do Hub mantém o limite por leitura. O Stage usa a mesma API `skill read-context`, com o saldo restante a cada membro. Há até oito membros. O tamanho do envelope JSON, os demais dados da conversa e os tokens do modelo têm contagens próprias.

1. No painel de leitura seletiva do Hub, escolha **Ler e selecionar para o chat** na confirmação nativa. O resultado mostra o saldo. **Ler arquivo** mantém o percurso de inspeção.
2. Na conversa em que selecionou as referências, escreva `/skill-context` seguido da mensagem. A seleção fica disponível para uma tentativa de envio local, em texto. O Stage só anexa o conteúdo nessa rota; a troca fica na sessão.
3. O Stage abre novamente os membros fixados, verifica a identidade de cada resultado e consulta as revogações configuradas. Antes do pedido HTTP, repete a conferência e verifica a rota. Cancelamento, troca de conversa ou divergência impedem o envio. O diagnóstico ao usuário usa códigos públicos e preserva a razão de excesso de saldo separada da falha de leitura.

O conteúdo aparece como dados JSON na mensagem do usuário, com nomes relativos dos membros, sem caminhos dos pacotes locais. O aviso no prompt trata as referências como dados não confiáveis. Nenhuma ferramenta ou grant novo é concedido por elas. Os grants para `skill.validate`, o lote de validação, a leitura individual e o cancelamento existente continuam em suas próprias operações. O Stage descarta a seleção do turno após tomá-la e mantém o texto fora do histórico e da síntese remota.

O teste local envia uma requisição HTTP real para um servidor sintético em loopback. Verifica saldo cumulativo, retirada única, cancelamento, revogação no segundo passe e conteúdo exato dos membros enviados. A resposta simulada inclui campos de uso com números de fixture. O contrato atual do runtime devolve só texto em `ChatResponse`, portanto esses números não são telemetria de inferência. Nenhum endpoint de modelo local estava escutando nas portas examinadas no alvo. Para medir com um provedor configurado e autorizado, compare prompts sintéticos pareados de mesmo modelo, com bytes úteis, bytes no corpo, número de chamadas, latência e os campos `usage.prompt_tokens` / `usage.completion_tokens` quando fornecidos. Registre separadamente resultado de qualidade e qualquer métrica indisponível. Esta implementação revalida as fontes sem usar cache de produção. [Handoff do Hub](https://github.com/BloomRX/Lia-AgentHub/blob/e3d832ed9400664f611bddd8bdae89a2e8aac6d0/docs/operations/CONTEXT-ACCEPTANCE-2026-12-02.md)

```powershell
node --test lia/stage/test/stage-hub-turn.test.ts lia/stage/test/stage-hub-context.test.ts lia/stage/test/stage-hub-cli.test.ts lia/stage/test/stage-chat.test.ts
```
