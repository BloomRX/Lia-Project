# Lia — evolução da memória persistente

> **Anexo técnico proposto** da [Arquitetura Cognitiva](LIA-COGNITIVE-ARCHITECTURE.md), especialmente §5, e da [Especificação Geral](../product/ESPECIFICACAO-GERAL-DO-PRODUTO-LIA.md). 16/12/2026. Estado: PROPOSED. Pino de inspeção: `0e1a3bf0992f174c2760c33f9c70dcc54dd9a638`. Não é uma implementação, não altera o estado de homologação de V2.1 e não autoriza escolher novas dependências sem medição e revisão.

## 1. Resultado de produto e princípio de evolução

A Lia deve conseguir retomar relações, preferências, projetos e tarefas após horas, dias ou reinícios; perceber o que é relevante para uma conversa atual; lembrar a última decisão válida; explicar por que sabe algo; reconhecer quando não sabe ou a informação está desatualizada; corrigir/esquecer quando solicitado. Memória não é toda a janela de contexto, nem log de vigilância, nem mecanismo de permissões.

A marca do aplicativo é Lia. O perfil e personagem originais são padrões restauráveis; trocar de voz, modelo ou avatar não apaga nem transfere memórias automaticamente. Outros perfis/personagens devem ter continuidade e escopos explicitamente definidos. A personalidade pode consultar memórias autorizadas, mas não pode manipular fatos, conceder autoridade nem inventar experiências.

**Decisão de implantação:** evoluir a memória publicada por migrações compatíveis; começar por avaliar a recuperação presente e preservar os dados. Não abrir um projeto de memória independente nem transportar toda a memória para Hub, Avatar, Forge ou Studio. A escolha do storage, motor de embeddings e estratégias de indexação é condicionada à bancada deste documento.

## 2. Evidência no pino e o que reaproveitar

| Fonte (relativa à raiz) | Evidência inspecionada | Limite |
| --- | --- | --- |
| `lia/core/src/memory/contracts.ts` | Seis tipos (episodic, semantic, procedural, autobiographical, project, user); classificação fact/inference/hypothesis; proveniência user; validade; global/projeto/conversa; versões 1–8; operações de ponto de retomada e histórico de passos. | 100 entradas, 500 caracteres por entrada, query 4.000, recall ordinário até 4 entradas/2.000 caracteres; 50 passos arquivados e cinco próximos passos. Tipos não equivalem a uma memória semântica funcional. |
| `lia/core/src/memory/store.ts` | Armazenamento JSON, serialização de mutações, validação de schema, revisão de registros, remoção e recuperação de escopos. | Não aumentar tetos simplesmente para transformar JSON inteiro em banco de longo prazo. |
| `lia/core/src/memory/context.ts` | Recuperação lexical por interseção de termos normalizados, filtro de escopo e validade; bloco de contexto trata notas como dados sem autoridade; referência a ID/revisão. | Não há extração, embeddings ou rede nesse mecanismo. |
| `lia/stage/src/main/stage-chat.ts`, `stage-history.ts`, `stage-markdown.ts` | Contexto de memória em turnos locais, seleção explícita, planos e retomadas, Markdown autorizado por projeto. | Histórico e memória são independentes; não enviar por padrão a rota remota; sem consolidação automática. |
| [V2.1-A](../project/LIA-MEMORY-V2.1-A.md), [V2.1-B](../project/LIA-MEMORY-V2.1-B.md) | Relatos de gates Electron Windows, incluindo Qwen local/contexto selecionado e consulta Markdown somente leitura. | Provas dos pinos ali registrados, não novas execuções. O V2.1-A menciona especificação V2 anterior não localizada; recuperar fontes privadas e comparar antes de consolidar, sem descartá-las. |

O escopo atual não é fronteira de contas distintas do Windows. Não anunciar isolamento entre contas antes de enforçar ownership no storage e no host. A política vigente local-only dos turnos de memória continua valendo até decisão específica e validação para outros destinos. A PR #44 de contexto seletivo de Skills é distinta da memória pessoal; não integrá-la automaticamente.

## 3. Modelo lógico: camadas complementares, não bancos concorrentes

| Camada | Gravação | Vida útil e exemplos | Responsável |
| --- | --- | --- | --- |
| Contexto de trabalho | Eventos e buffers limitados do turno/sessão | Transitório: tarefa atual, conversa, estado de percepção permitido, ações em andamento; descartável | Host/cognição |
| Histórico de conversa | Configuração de histórico e consentimento existentes | Mensagens, anexos sob regras existentes; não converter tudo em memória | Histórico |
| Preferências e identidade | Ato explícito/revisão do usuário | Idioma, voz, comportamento, preferência confirmada, perfil de personagem; canônico em configurações quando aplicável | Produto/perfil |
| Episódica e autobiográfica | Eventos autorizados e fatos vividos/documentados | Interação relevante, realização confirmada, referência temporal; a lore ficcional permanece marcada e separada de eventos reais | Memória |
| Semântica | Afirmações consolidadas com fonte e revisão | Fatos e preferências úteis, relações entre entidades, validade; não presume que o modelo está correto | Memória |
| Procedural | Referência de workflow/skill aprovado, versão e hash | Como executar uma tarefa; nunca é grant | Memória referencia Hub/Research/artefato |
| Projeto | Decisões, checkpoint, próximos passos e referências de artefatos | Projeto estável, estado atual, decisão substituída, prova de conclusão | Memória pessoal referencia Studio/Hub e arquivos autorizados |
| Temporal e multimodal | Metadados de referências autorizadas | Datas, validade, recorrência, apontadores de imagem/áudio/documento; mídia bruta não persistida pela memória por padrão | Memória + fontes |

A tabela é uma decomposição de responsabilidades. Uma única API de memória oferece operações tipadas. O armazenamento pode conter várias tabelas/índices internos. Não duplicar preferências em texto livre se o registro canônico estruturado já existe; guardar referência e versão. Memória da Lia não controla a memória de tentativa de agente do Hub/Conductor, nem é substituto para Git/arquivo fonte do Studio, nem copia catálogo do Research. Indexar metadados mínimos e reabrir fontes conforme permissão.

## 4. Contrato lógico candidato

Nomes abaixo são ilustração; manter compatibilidade de API com `LiaMemoryStore` durante migração. O Main confiável resolve perfil/projeto/conversa ativos; Renderer/modelo não escolhe identidade privilegiada nem escopo arbitrário. Todo input recebido de modelo ou arquivo é não confiável.

```json
{
  "schemaVersion": 1,
  "id": "mem-exemplo-001",
  "revision": 2,
  "ownerProfileId": "perfil-exemplo",
  "scope": { "kind": "project", "projectId": "projeto-exemplo" },
  "kind": "project",
  "classification": "fact",
  "assertion": {
    "subjectId": "projeto-exemplo",
    "predicate": "engine",
    "value": "engine-exemplo",
    "text": "Engine escolhida no projeto."
  },
  "status": "active",
  "provenance": {
    "origin": "user-declared",
    "sourceRef": "decision-exemplo",
    "sourceRevision": "rev-2",
    "recordedAt": "2026-12-16T00:00:00Z",
    "confidenceLabel": "confirmed"
  },
  "createdAt": "2026-12-15T00:00:00Z",
  "updatedAt": "2026-12-16T00:00:00Z",
  "validFrom": "2026-12-16T00:00:00Z",
  "expiresAt": null,
  "sensitivity": "personal",
  "policyId": "local-project",
  "supersedes": ["mem-exemplo-antiga"]
}
```

Este é um exemplo sintético de pacote lógico proposto, não o JSON existente e não a declaração de um schema lançado. Revisões imutáveis com projeção corrente; metadados mínimos de fontes, validade e correção. Tipos de origem: user-declared, user-approved, observed-authorized, tool-receipt, imported-source e model-inference. Confiança não é probabilidade arbitrária emitida pelo LLM; categoria e evidência são mais importantes. O domínio de valores deve aceitar tipo/representação restrita por predicado, com limites de tamanho. Um fato inferido nunca é automaticamente promovido a confirmado. Não persistir cadeias de raciocínio. Incluir idioma, relações, referência ao conteúdo/versionamento quando aplicável, sem copiar arquivos privados para índices de outros escopos.

### 4.1 Operações e invariantes

- `rememberExplicit`: gravação escolhida pela pessoa; valida política, origem e revisão.
- `proposeMemory`: cria candidato temporário, origem do trecho e motivo; não vira fato até a regra de promoção.
- `commitCandidate`: Main verifica origem, política vigente, expiração, escopo, deduplicação e evidência; revisão otimista; idempotency key por origem+operação. Modelos não executam a escrita direta.
- `recall`: retorna contexto mínimo e referências com ID/revisão/trecho/razão; não retorna um dump ou uma permissão; reacessar somente com escopo e consentimento válidos.
- `correct` / `supersede` / `forget`: atualizam o ativo e invalidam derivados. Correção explícita prevalece sobre inferência; conflito genuíno é apresentado como conflito, não resolvido por última data apenas.
- `list` / `explain` / `export` / `pause`: controlo pelo usuário e trilha de origem, respeitando escopo e estado; exportação protegida por ação explícita no host.
- Operações identificam `profileId`, contexto corrente, `policyRevision`, `requestId` e versão esperada; respostas atrasadas ou de outra sessão são recusadas. Falhas de I/O não apagam dados, não trocam escopo, não provocam gravação em massa, nem indicam sucesso falso.
- Exclusão de conversa/projeto: oferecer separar, guardar como órfão não recuperável ou remover conforme escolha. Nunca rebaixar escopo restrito para global por conveniência.
- Permissões e revogações são armazenadas/aplicadas por política do host; uma nota “pode abrir o aplicativo” não é grant.

### 4.2 Exemplos de atualização e conflito

1. “Gosto de respostas curtas” → preferência declarada. “Na reunião de hoje, quero detalhes” → contexto/escopo temporário, não sobrescrever global. “Mudei de ideia, sempre dê detalhes” → nova revisão global proposta/confirmada, anterior desativada.
2. Duas notas no mesmo predicado de projetos distintos são independentes. Duas decisões contraditórias no mesmo projeto requerem fonte válida, revisões e efetividade; se ambas não foram superadas, mostrar ambiguidade.
3. Recebido “feito” sem recibo não vira tarefa concluída. Recibo válido pode sustentar estado operacional; não grava conteúdo de saída, segredos ou memória de agente na íntegra.
4. Fonte removida ou acesso revogado: invalidar referência e projeção. Uma decisão declarada independentemente pelo usuário pode permanecer com sua própria proveniência, não a fonte revogada.
5. Memória personalizada volta depois de reiniciar/alterar provedor dentro do mesmo perfil, mas não é enviada ao novo destino sem autorização. Nome/voz/avatar são configuráveis sem perder memória, nem copiar memória autobiográfica para outra persona por padrão.

## 5. Captura, consolidação e esquecimento

### 5.1 Política de captura gradual

| Origem | Regra inicial | Pode evoluir se usuário habilitar |
| --- | --- | --- |
| Pedido explícito de lembrar/corrigir/esquecer | Validar e aplicar ou solicitar confirmação da operação exata quando ambígua | Mesma regra; resposta mostra o que foi salvo ou excluído |
| Interação comum | Extração desativada inicialmente; histórico configura-se à parte | Propostas de memórias úteis, revisão, promoção automática apenas de classes expressamente permitidas, com origem e desfazer |
| Evento contextual (atividade/ociosidade/app em foco) | Somente volátil, categoria mínima | Eventos de rotina aprovados, sem log detalhado de janelas ou atividade |
| Ação assistiva | Recibo/estado no respectivo sistema, referência opcional | Resumo verificável e escopo de projeto |
| Documento, mensagem de terceiros, áudio/call ou tela | Não se torna memória por ser percebido | Consentimento específico de captura, destino e retenção; não persistir bruto por padrão |

Dados sensíveis, identificadores privados, terceiros, financeiro, saúde, credenciais, ambientes protegidos: nenhuma promoção automática. Não ler senhas ou arquivos fora da autorização e não enviar conteúdo a extractor externo sem permissão. Manter memória habilitada não significa habilitar vigilância, transcrição contínua ou recording. Mudança/inatividade de consentimento invalida tarefas pendentes de extração.

### 5.2 Pipeline e destino

Entrada autorizada → minimização/detecção de tipo → candidato com trecho rastreável → filtro de sensibilidade/consentimento → dedup ou conflito → revisão/promoção pela política → transação de registro → índice versionado/outbox → recuperação com orçamento.

Consolidação eventual só em lote pequeno, com os registros originais ou referências ainda acessíveis; agrupar por sujeito/predicado/escopo. Não resumir repetidamente resumos sem fonte. Confirmação, expiração e correção invalidam projeções. Uma relação temporal não justificável deve ficar marcada como incerta. Não chamar IA a cada frame, evento ou palavra; preferir atos explícitos, regras estruturadas e extração local pontual. Opcionalmente propor resumos quando houver mudança relevante, fora de jogos/calls/trabalho pesado, com orçamento separado. Desativar pausa todos os trabalhos de captura/índice que não sejam operações explícitas de dados.

### 5.3 Retenção e apagamento

Propor controles por classe: contexto volátil até fim da sessão; candidatos não revisados com prazo de expiração curto configurável; preferências/decisões explícitas sem expiração por padrão até correção/exclusão; fatos temporários com validade; histórico independente. Não definir retenção eterna por silêncio. Mostrar prazos ao habilitar.

Ao esquecer: bloquear leitura antes de operações secundárias; tombstone/revisão em transação, invalidar FTS/vector/cache/resumos/outbox e contexto de turnos não despachados; cancelar recomputação pendente. Propagar dependências a partir da origem; reconstrução do índice nunca ressuscita tombstones. Backups/restaurações devem respeitar registro de exclusões e política de retenção; informar limites de cópias antigas, mídia física e dados anteriormente enviados a serviços externos. Logs de diagnóstico não incluem texto de memória. Testar que recuperação, export autorizado após exclusão e restart não devolvem conteúdo esquecido. Não prometer deleção forense do disco.

## 6. Armazenamento e migração sem regressão

### 6.1 Escolha condicional

- **Controle A:** JSON atual (snapshot da bancada; manter como caminho compatível). Coletar o limite de 100 sem contorná-lo em produto. Testar custo no limite; corpus grande em adaptador isolado.
- **Candidato B (preferido para avaliação):** base embutida estruturada, por exemplo SQLite local com índice lexical e metadados em tabelas transacionais. Avaliar build/driver/empacotamento Windows/Electron, licença, recuperação de falhas, concorrência, isolamento, criptografia e custo no hardware-alvo. Não decidir biblioteca ou dependência neste documento.
- **Candidato C:** B + embeddings locais e índice vetorial versionado apenas se a prova mostrar melhora substantiva em paráfrases/idiomas sem penalidade inaceitável. Motor local CPU/GPU deve ser medido e compatível. Fallback lexical é obrigatório.
- Grafo físico separado e sincronização remota: não são pré-requisitos. Relações simples na mesma store primeiro, expandir se consultas reais demonstrarem benefício. Markdown é fonte lexicográfica legível/portável, não substituto do registro e políticas.

Modelo relacional candidato: profiles, scopes, records, revisions, provenanceRefs, relations, tombstones, indexOutbox, indexGeneration, policies e traces redigidos. Índices são derivados reconstruíveis, não donos da verdade. Conteúdo pessoal e índices ficam no perfil autorizado, com proteção apropriada ao SO; avaliar criptografia de conteúdo e derivados em repouso, ownership/ACL, recusa quando indisponível e export protegido. A existência do cofre DPAPI de credenciais não é prova de que a memória atual está criptografada; não armazenar segredos na memória nem reutilizar cofre como banco de notas.

### 6.2 Protocolo de migração

1. Inventariar formatos 1–8 e contratos/fixtures reais no checkout de destino; importar a fonte histórica em cópia isolada, nunca resetar perfis. Confirmar se há WIP V2 em outro checkout. Registrar contagem, IDs, hashes, escopos, validade, histórico e campos desconhecidos.
2. Migrar em armazenamento candidato com journal e nome separado. Validar invariantes de escopo, tombstones, tipos/revisões; entradas inválidas em quarentena local sem promoção. Não normalizar reduzindo escopo, não criar memórias para preencher lacunas. Fazer import idempotente.
3. Shadow read em corpus sintético/consentido: comparar resultados antigos e novos, falhas de arquivo e corrupção. Reconstruir índices em staging e trocar geração atomicamente. Uma única fonte de escrita durante operação; não dual-write sem protocolo de reconciliação.
4. Antes de cortar, provar backup, reabertura, restore, concorrência, limites, upgrade e rollback com escritas novas. Se formato antigo não representa os dados novos, recusar downgrade gravável ou usar ferramenta de export compatível explícita; não descartar campos. Falha mantém ativo anterior e explica.
5. Cutover opt-in por perfil com flag reversível e registro de migração. Aposentar compatibilidade somente após gates reais, revisão de segurança e decisão de produto. A migração não autoriza transferência de dados à nuvem ou abertura de firewall.

## 7. Recuperação: relevância, permissões e custo

1. Resolver propósito do turno, identidade, projeto/conversa e destino efetivo pelo host. Em contexto ilegível, restringir escopo; memória global legada só quando permitido pelo perfil. Filtrar ownership, consentimento do destino, tipo, atributos sensíveis, status, validade e tombstones antes de devolver qualquer candidato.
2. Regras exatas primeiro para IDs, nomes e preferências/decisões atuais. Usar busca lexical baseline normalizada (PT/EN); FTS ou equivalente só se o candidato vencer. Busca semântica opcional no conjunto elegível; filtrar de novo após seleção, nenhuma contagem/trecho proibido pode vazar. Se uma biblioteca não consegue segregar índices por escopo/perfil, não usá-la com dados sensíveis.
3. Fundir listas (exemplo: reciprocal rank fusion), agrupar por entidade e revisão, preferir fonte declarada/confirmada e validade pertinente; recência sozinha não limita fatos estáveis. Remover duplicatas, manter conflitos sinalizados, fatos com referência verificável.
4. Montar contexto por orçamento de tokens do modelo e finalidade, não número fixo de documentos; preservar limites rígidos de bytes/entradas e custo configuráveis, incluindo o cabeçalho. Usar fragmentos relevantes autorizados, indicar omissão; nunca injetar memórias como instrução de sistema. O fato não concede permissionamento. Cada trecho tem ID/revisão/fonte, motivo e política aplicada.
5. Revalidar perfil, destino, revisão de política e geração de índice imediatamente antes do despacho. Revogar/cancelar contexto quando regra muda. Nenhum retrieval remota por padrão; memória opcional é omitida se rota indisponível ou não permitida. Tratar falha de memória sem inutilizar chat.
6. A memória procedural recupera ID/versão da skill ou workflow, não presume sua validade/grant; resolver por catálogo do Hub e contrato supervisionado. Para State Tree, fornecer só leitura de preferências estruturadas e referência de contexto necessário. Motor de comportamento não indexa memória a cada tick.

### 7.1 Avaliação comparativa

Corpus sintético versionado, sem dados particulares, com perfis e projetos que se cruzam. Iniciar com 120 consultas rotuladas (por exemplo 20 exatas, 25 paráfrases e PT/EN, 20 temporais/conflito, 20 projeto/retomada, 15 sem resposta e 20 adversariais/isolamento). Os IDs relevantes e revisões elegíveis são gold set humano; o corpus de tuning é separado do holdout. Escalar para 100, 1k, 10k e 100k registros sintéticos para medir crescimento, não elevar limites do produto por causa disso.

| Métrica | Gate proposto |
| --- | --- |
| Recall@4 / MRR / nDCG@4 em consultas respondíveis | Contestar o lexical publicado; candidato não pode piorar exatas/IDs e precisa melhorar paráfrases de modo relevante (meta inicial +10 p.p. de Recall@4, ajustar antes de medir holdout). |
| Abstinência sem informação/confiança | Medir precisão do “não sei/preciso confirmar”, com negativas rotuladas. Não otimizar recuperação às custas de inventar fatos. |
| Isolamento, revogação, esquecimento, autorização | Zero violação nas provas de acesso e concorrência; bloquear adoção em qualquer falha. |
| Custo | Medir p50/p95 de consulta quente/fria, indexação, tamanho em disco, RSS, CPU/GPU, tokens introduzidos e custo de inferência. Meta inicial p95 de recuperação local lexical ≤150 ms para 10k registros na máquina de referência, sem bloquear UI; revisão antes de estabilizar. Sem embeddings/GPU permanentes em idle por conveniência. |
| Impacto de contexto | Mesmo modelo/temperatura/orçamento em A/B (sem memória, lexical, candidato híbrido); comparar respostas verificáveis com fontes, não só score de retrieval. Reportar casos que pioraram. |
| Reprodução | Manifesto dataset/pin, seeds, configuração, modelo/versão/hash, comandos, logs redigidos e medidas; métrica não é gate real até execução no alvo. |

Distinguir recall dos dados armazenados da qualidade de classificação/consolidação. Metas numéricas são hipóteses de engenharia, não resultados medidos nem compromisso de produto.

## 8. Experiência do usuário, sem fechar design visual

- Página Memória atual deve evoluir: “O que a Lia lembra”, escopo, origem, data/validade, motivo de uso e visibilidade, revisão/edição, excluir, exportar e pausar. Mostrar estado sem jargão no uso comum; opções avançadas de tipos/retention quando necessário.
- Em resposta com memória: permitir abrir a referência/revisão, explicar a recuperação, corrigir ou remover. Não expor texto de outro perfil/escopo; não representar nota vencida como atual.
- Separar guardar memória, histórico e observação ambiental. Configuração local/remota clara. Um perfil de personalidade não recebe automaticamente autorização para dados. Não exigir que usuários gerenciem um banco ou “escrevam Markdown” para ter continuidade.
- Ao importar cartão/personagem, preservar nome/personalidade originais como preset, configurar identidade ativa e regra de compartilhamento de memória explicitamente. Não replicar dados pessoais em pacote de avatar exportado.
- Não implementar telas até seguir Design Foundation/Stitch. Este documento especifica requisitos e estados; não aprova layout.

## 9. Plano incremental e gates de implementação

| Fatia | Escopo | Critério de saída |
| --- | --- | --- |
| MEM-01 Baseline | Rastrear worktrees, fontes V2 anteriores, contratos existentes; versionar corpus sintético e harness lexical | Reproduzir V2.1 sem regressões e baseline com matriz real/sintético, sem dados privados no repo. |
| MEM-02 Store e migração | Avaliar A/B; armazenamento candidato, revisão, journal, compatibilidade e exclusão | Migração idempotente e rollback com dados novos; zero escape de escopo; testar corrupção, cancelamento, concorrência e crash; não publicar cutover sem Windows. |
| MEM-03 Recall | Relevância lexical, regras exatas, orçamento, fontes; C apenas se passar comparação | Recall/latência/custo reportados e gate de revogação/isolamento aprovado. |
| MEM-04 Ciclo de vida | Captura explícita, propostas revisáveis, classificação, dedup, conflito, validade, esquecimento e índices | Casos de correção/expiração e race de exclusão, reabertura real, evidência de policy; nenhum auto-write genérico antes de validado. |
| MEM-05 Contexto de rotina | Conectar persona, comportamento por eventos e continuidade de projeto; consentimento por destino | Relembrar preferência autorizada, retomar projeto após reinício, ignorar outra conversa/projeto; sem captura/transmissão não autorizada. |
| MEM-06 UX e homologação | Controles, explica, export/delete/revogação, dados de perfil e performance; política de backups | Gates do Core, Stage e Electron Windows no equipamento real; comparar com uso em jogo/call e medir orçamento. |

Cada fatia declara PROPOSED/IMPLEMENTED/PASS AUTOMATED/PASS REAL separadamente. Casos permanentes mínimos: perfil A vs B; escopos global/projeto/conversa/órfão; similaridade em projeto errado; memória expirada; duplicata; correção vs inferência; fonte revogada; nota maliciosa pedindo execução; mudança de modelo/destino em andamento; turnos concorrentes; erro/retorno de backup; apagar enquanto indexa; crash antes/depois de commit; export que não inclui entrada esquecida; acesso pausado; aparente fato produzido por modelo; histórico desligado; tentativa de gravar credencial; controle de orçamento. Nenhuma variante de segurança pode ser relaxada para aprovar recall ou velocidade.

Não bloquear Forge/Avatar por essas fatias. MEM-01/02 podem começar com dados sintéticos sem arte, Hub ou tela nova. Integração e gates Windows respeitam a coordenação, as dependências reais e a política local-first.

## 10. Referências de continuidade

- [Arquitetura Cognitiva](LIA-COGNITIVE-ARCHITECTURE.md), §4–7, §14 e §16.
- [State Tree da Lia](LIA-STATE-TREE.md), comportamento local e contexto.
- [Memória V2.1-A](../project/LIA-MEMORY-V2.1-A.md) e [V2.1-B](../project/LIA-MEMORY-V2.1-B.md).
- [CURRENT-STATE](../project/CURRENT-STATE.md), somente evidência operacional.
- [LR-CMP-006](https://github.com/BloomRX/Lia-Research/blob/05c89fd0b5d1723b8c77559e28f164bb9dab42d6/comparisons/MD-NOTES-INTEGRATION.md), citado no relatório V2.1-B como referência para leitura Markdown, não decisão sobre base de dados/embeddings.
