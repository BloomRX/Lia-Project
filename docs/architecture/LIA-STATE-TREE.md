# Lia — State Tree de comportamento contextual

> **Anexo técnico proposto** da [Arquitetura Cognitiva](LIA-COGNITIVE-ARCHITECTURE.md), §3, §4, §6, §8–12, e da [Especificação Geral](../product/ESPECIFICACAO-GERAL-DO-PRODUTO-LIA.md). 16/12/2026. Estado: PROPOSED. Pino auditado: `0e1a3bf0992f174c2760c33f9c70dcc54dd9a638`. Não é implementação nem aprovação visual. Nenhuma engine de terceiros foi adotada.

## 1. Intenção

Lia é uma assistente pessoal com presença e iniciativa, não um brinquedo que precisa de comandos para cada reação. Por padrão a personagem escolhe atividades cotidianas e responde ao contexto; o usuário mantém controle sobre se/como aparece, fala, atividades e permissões. O modo idle + interação direta é suficiente para quem só deseja assistência. Controles manuais e uma experiência mais próxima de Tamagotchi são opcionais, não pré-requisito de uso. Livre/ancorado/Tamagotchi são escolhas de apresentação, independentes do nível de autonomia.

A personagem default é Tsundere, competente antes de provocativa. Utilidade > personalidade > humor: a personalidade modifica estilo, momento, expressão e reação, **não nega arbitrariamente uma tarefa legítima**, não cria emoção humana real nem altera permissões. Outros personagens e personalidades são configuráveis; o padrão original pode ser restaurado. Em trabalho e ajuda, reduzir provocações; em lazer, permitir mais leveza; em call, respeitar silêncio e interrupção. Ociosidade não implica sono: cada perfil escolhe repertório adequado. Não pressionar o usuário a interagir, não aumentar intensidade se ignorado.

O mesmo comportamento semântico serve para presença 2D e 3D. Produção de personagens integrais, roupa, cabelo e clipes pertence ao Forge; Lia controla comportamento e desktop; Avatar executa o visual. Studio coordena a criação e não deve virar editor autônomo de animação. Estado, roupa e personalidade independem do modelo de linguagem.

## 2. Base real e fronteiras a preservar

| Código efetivamente publicado | O que representa | Decisão |
| --- | --- | --- |
| `lia/core/src/persona/default.ts` | Traços, default Tsundere e seis contextos (casual, playful, relaxed, praise, serious, helping); prioridade utility/personality/humor. | Mapear contexto real para os estados existentes sem reinventar a persona; separar identidade ativa e padrão. |
| `lia/core/src/presence/index.ts` e `service.ts` | Geometria/área útil de monitor, preferências, pausa/fixação, ocultação e destino aleatório. Tick de 100 ms move janela em passos de até 3 px; troca monitor atomicamente para evitar lacunas. | Manter proteções, reconciliação de monitores e preferências; substituir seletor aleatório por navegação semântica após paridade. |
| `lia/stage/src/shared/expression-phase.ts`, `stage-presence.ts` | idle/thinking/responded/speaking, ponte de presença/expressão, troca de VRM e suspensão por visibilidade. | Adaptar às intenções semânticas do SDK Avatar, sem outro loop de renderização. |
| `lia/stage/src/main/stage-cognition.ts`/chat | Composição de personalidade e memória, decisão/confirm do relógio local; dispatch atual estreito. | Separar política de assistência real de atividades visuais. Estender por capacidades disponíveis/autorizadas do Hub vigente (Conductor é evolução planejada). |
| `lia/core/src/memory/*` | Memória V2.1 com escopos e recuperação lexical. | Interface de preferências estruturadas/fatos autorizados; uso por referência, sem buscar cada frame. |

O caminho local mais recente e a integração compartilhada Avatar precisam de inventário no Windows. Esta proposta não substitui candidato não acessível nem exige migrar Avatar antes do simulador.

## 3. Escolha arquitetural

**Árvore de estados hierárquica (HFSM/statechart) dirigida por eventos, regiões ortogonais limitadas, seleção de utilidade dentro das folhas elegíveis e arbitragem de recursos.** Assim temos transições auditáveis, variação natural sem LLM, replay determinístico e evitamos a explosão de combinações. Animações aleatórias sozinhas não sabem quando parar; um agente LLM por tick custa caro, atrasa decisões e pode produzir comandos não autorizados. Uma engine de Behavior Tree completa não é necessária como dependência para V1. Avaliar bibliotecas em bancada, mas contratos/reducer puro TypeScript, testes de relógio e adaptadores existentes não dependem de Unreal, rede ou renderer. Não adotar StateTree de uma engine como requisito de runtime.

### 3.1 Pipeline

```mermaid
flowchart TD
  E[Eventos locais e intenções explícitas] --> N[Normalização e validade]
  N --> C[Snapshot de contexto e preferências]
  M[Memória autorizada / preferências estruturadas] --> C
  P[Perfil de personalidade] --> C
  C --> T[State Tree e seleção de atividades]
  T --> A[Árbitro de recursos e políticas]
  A --> V[Presença e Avatar: intenções visuais]
  A --> S[Proposta de conversa ou sugestão]
  S --> L[Cognição IA sob orçamento]
  L --> A
  A --> H[Gate de autorização do host: ação real]
  H --> X[Capacidade Hub / adaptador autorizado]
  V --> R[Eventos de resultado]
  X --> R
  R --> N
```

Fluxo lógico: a seta do Árbitro ao gate real é exclusiva de intenção legítima e autorizada, jamais de uma folha visual. Modelo devolve intenção/draft tipado, não altera a árvore nem chama executáveis ou renderer diretamente. Host valida de novo cada ação real. A árvore não contém comandos de shell, segredos ou paths de usuário.

### 3.2 Regiões independentes

Um snapshot composto guarda um estado por região em vez de enumerar combinações como “trabalho-falando-sentada-feliz-com-óculos”.

| Região | Exemplos de estados | Observação |
| --- | --- | --- |
| Lifecycle/política (máxima autoridade) | stopped, hidden, suspended, idleOnly, active; pause, DND, lock, fullscreen, degraded | Transições por host/configuração; política pode suspender proatividade e render independentemente da conversa explícita. |
| Contexto situacional | unknown, userWorking, leisure/game, call, idle, explicitConversation | Sinais autorizados, validade e confiança; trabalho, jogo e call podem coexistir como flags; resolver expressão/política sem inferir assunto privado. |
| Interação assistiva | available, listening, thinking, speaking, executing, awaitingUser, failed | Trabalho real e conversa não são exclusivamente visuais; ação autorizada pode continuar em background após animação; cancelamento e recibo separados. |
| Atividade física | idle, look, gesture, roam, approachAnchor, climb, settleSit, sit, leaveAnchor, changeLook, recover | Variam por asset, modo e geometria. Uma atividade principal de corpo por vez, com entrada, loop, saída e recuperação. |
| Expressão | normal/serious/relaxed + expressões momentâneas, gaze/blink/lip-sync | Estado persistente de expressão distinto de emoção passageira/visema; mapear persona existente, suavizar mudanças e preservar fala. |
| Aparência | active outfit/hair/accessories, switching, rollback | Troca transacional com asset pré-validado; não altera identidade, estado ou histórico. |

Blackboard tipado: flags de call/game/focus/user-idle, persona/traço/intensidade, capabilities do asset, budget, versões de configuração/geometria, cooldowns e locks efêmeros. Não armazenar imagem, título de janela, conversa ou memória pessoal no blackboard para decidir animações. Contexto desaparece quando fonte expira/revogada. Estado seriado não é informação factual sobre usuário nem permissão. Ao reiniciar, recomputar ambiente; restaurar preferências e aparência confirmadas, não retomar fala, timers de atenção ou ação real antiga sem revalidar autorização/recibo.

## 4. Eventos e percepção

Adaptador do Main/host produz eventos discretos com ID, origem, timestamp monotônico de sessão, TTL, versão e payload limitado. Dispatcher atribui sequência; rejeita versões desconhecidas, duplicações, eventos atrasados e de sessão anterior. Clock monotônico para duração/cooldown; tempo civil apenas para ocasiões/agenda autorizadas e exibição. Evitar polling de IA. Renderer reporta reprodução, não define política.

```json
{
  "schemaVersion": 1,
  "eventId": "evt-0142",
  "sessionId": "sim-session-1",
  "source": "host-pointer",
  "sequence": 142,
  "monotonicMs": 8200,
  "ttlMs": 1000,
  "kind": "pointer.near-enter",
  "payload": { "distanceDip": 80 }
}
```

Exemplo sintético; host normaliza dados antes de aceitar. IDs e campos não constituem grant.

| Família | Eventos | Sinais e limites |
| --- | --- | --- |
| Host/política | session.start/end, lock/unlock, pause/resume, preferences.changed, permissions.revoked, mode.changed, DND.changed, workload.high | Sem acompanhamento enquanto sessão bloqueada/consentimento revogado; modo reduzido sob carga alta. |
| Contexto | focus.category-changed, activity.idle/active, game.active/inactive, call.active/inactive, fullscreen.changed | Categoria local configurável de aplicativo autorizado; não guardar título de janela/conteúdo/teclas/mensagens/voz de terceiros. Call detectada por integração autorizada ou sinal explícito; Discord aberto não prova call. Jogo não autoriza ler/injetar no processo/capturar conteúdo. |
| Interação | user.direct-request, user.pointer-interaction, user.manual-activity-request, user.cancel, voice.start/end, chat.thinking/response, action.result | Conteúdo real pelo canal de conversa/cognição existente; árvore recebe evento sem texto bruto quando basta; interação explícita preempta ociosidade. |
| Geometria | display.add/remove/change, window.geometry-changed, window.hidden/closed, pointer.near-enter/exit | Adaptador opcional só retângulos visíveis/área útil e IDs efêmeros; normalizar DPI/unidades; coalescer sinais frequentes. Não exigir screenshot contínuo. |
| Visual | asset.changed, capabilities.changed, motion.started/marker/completed/failed, visibility.changed, anchor.lost | Provas do adaptador; falha não confirma sucesso; falta de clipe impede ação não suportada. |
| Cognição | suggestion.proposed/accepted/declined, memory.preference-changed, tool.status | Sugestão sujeita a política/prazo; preferência do perfil/Memory API; tool.status exige recibo correlacionado. |

Percepção semântica de tela/áudio somente com consentimento, origem, validade, minimização, indicador de captura, destino e desligamento. Sem sinal confiável, voltar a unknown/normal, sem inventar assunto, atividade ou call. Presença funciona offline com geometria e preferências. Não exigir captura para uso diário.

### 4.1 Histerese e temporização

Valores são parâmetros iniciais de simulação/tuning, **não decisões congeladas nem resultados medidos**.

| Parâmetro | Inicial proposto | Regra |
| --- | --- | --- |
| Mudança de contexto | 2 s de foco estável; saída 3 s | Evita tremulação; lock/DND/call ativa/revogação prevalecem imediatamente na política. |
| Idle ambiental | 180 s sem atividade permitida | Sinal/tempo, não coletar teclas. Ao voltar, reação lúdica opcional sem acusar usuário. |
| Gaze perto do cursor | entrada ≤120 DIP (adaptar à escala/face); saída ≥180 DIP; 250 ms confirmação | Só avatar visível; limitar rotação de olhar/cabeça; suavizar e retornar ao repouso. Não seguir mouse pela tela inteira. |
| Roaming | intervalo inicial mínimo 15 s entre decisões físicas | Variação sem spam; tempo de idle varia com seed; não mover para cada evento. |
| Chamar atenção | após ≥180 s em idle, cooldown ≥600 s; limite inicial 1/10 min | Habilitado, sem call/jogo/DND/foco/pedido ativo; bater na tela é clipe visual, sem clique/manipular janela alheia; não insistir se ignorada. |
| Comentário contextual | uma tentativa por contexto relevante/10 min no perfil moderado, validade curta | Só contexto autorizado novo/relevante e orçamento disponível; se descartado, expira sem retry intrusivo. |
| Cancelamento visual | bloquear nova intenção no próximo processamento; parar blend/efeito no próximo marco seguro com prazo medido | Revogação, lock, ocultação e mute bloqueiam efeitos imediatamente; não aguardar animação se houver risco/privacidade. |
| Carga | ao detectar degradação ou fullscreen/jogo conforme escolha, reduzir clock/render; suspender oculto | Frequência/latência/consumo definidas por benchmark. |

Timers por atividade/região/categoria de atenção, não acumulados por frame. Coalescer alta frequência; animação no runtime Avatar não depende da latência do modelo. Não persistir countdown de atenção. Seed captura escolhas para replay; sessão não precisa repetir sequência.

## 5. Política, utilidade e preempção

### 5.1 Ordem normativa

1. Encerramento, revogação, pausa, acesso seguro, política de janelas/recursos, mute/DND.
2. Pedido explícito do usuário (cancelar, abrir app, falar, controlar configuração), respeitando autorização. Tarefa legítima não é reduzida por traço Tsundere.
3. Conversa/fala ativas; conclusão verificada e retorno necessário de ação já autorizada.
4. Reação local ao contexto relevante, dentro das permissões de proatividade; priorizar sugestão útil, optar por silêncio quando não há ganho.
5. Atividades cotidianas físicas e microexpressões.
6. Idle seguro.

Persona escolhe variação dentro de 4–5 e estilo dentro de todos os níveis, jamais muda 1–3. Mute impede áudio espontâneo e respeita canal explicitamente escolhido; DND não proíbe pedir ajuda. Idle-only mantém resposta, visemas e piscar; pedido manual de atividade não burla compatibilidade/política.

### 5.2 Escolha

Cada folha tem guardas, requisitos de assets/âncoras/recursos, duração/timeout, cancelabilidade, score, cooldown, custo e fallback. Filtrar elegibilidade antes de pontuar. Escolher grupo de maior prioridade e utilidade limitada:

`score = base + afinidadeContextual + afinidadeTraço + novidade - repetição - intrusão - custoRecursos`

Normalizar/limitar variáveis; empates por ordem estável ou PRNG com seed. Escolher dentre folhas elegíveis com score alto, com probabilidade de idle; não maximizar estímulo a cada tick. Penalizar repetição (último ID e cooldown), exigir permanência mínima e suavizar transições. Score não é confiança sobre pessoa nem autorização.

```text
on(event):
  reject stale / unknown / wrong session
  state = reduce(state, event, currentPolicy)
  cancel denied or invalid active effects (release leases exactly once)
  if mustSuspend: emit safe visual fallback; return
  candidates = leavesMatching(state) filtered by policy, capability, mode, geometry, cooldown
  priorityGroup = highest eligible tier respecting preemption and minimum dwell
  chosen = chooseWithBoundedScoreAndSeed(priorityGroup, idleFallback)
  plan = enter / continue / exit with typed effects, deadlines and resource requests
  apply only if policyRevision + assetRevision + geometryRevision still current
  report receipt / failure or wait for correlated event, never optimistically mark complete
```

Decisão pura; host executa efeitos e cancelamento idempotentemente. Resposta de modelo em contexto alterado: revalidar finalidade, TTL, consentimento; descartar obsoleta sem eco tardio.

### 5.3 Recursos e canais

- **Corpo/locomoção:** um dono por vez (walk, climb, sit, troca). Face/lip-sync, piscada e gaze combináveis quando rig permitir; gaze/rotação não roubam boca da fala. Layers/masks/pesos pelo Avatar.
- **Voz:** single-flight com cancelamento/escuta; não falar comentário sobre call/TTS existente. Se interrompida, visemas retornam ao neutro/escuta.
- **Interação:** pedido preempta idle; movimento continua apenas se não interferir e permitido. Sentada pode falar; só levanta quando precisa mover-se. Feedback não depende de caminhar.
- **Aparência:** lease único, preflight, transição, rollback; identidade ativa permanece. Não trocar durante interação importante/call/jogo se política desabilita.
- **Cognição e execução:** uma proposta espontânea pendente por sessão, budget por hora/provider, TTL, cancelamento. Ações reais seguem executor supervisionado/recibos, não renderer. Tokens de rotina local = zero. Árvore não muda contas, franquias, grants ou fila.

Controle de efeitos: requestId, leaseId, owner state, policyRevision, sessionId, timeout, completion reason. Preempção libera locks após confirmação do executor ou isolamento seguro conforme contrato. Nunca marcar job real concluído por mudança de animação. Se cancelamento real não confirmado, mostrar pendência; não reciclar leases Hub/Conductor por decisão visual.

## 6. Biblioteca inicial de comportamentos

| ID semântico | Guardas | Sequência e variação | Saída/fallback |
| --- | --- | --- | --- |
| ambient.idle | ativo/visível, sem demanda maior | respiração, pequenas poses, piscadas, olhar casual; sério/relaxado pelo contexto | neutro seguro |
| ambient.look.near | cursor perto, asset suporta gaze | olhar + cabeça discretamente, retorno suave quando afasta | reset, não perseguir mouse |
| ambient.roam | Livre, movimento permitido, desfixada, rota e clipes seguros | destino, virar, iniciar passo, caminhar, desacelerar, parar; pausas variadas | ancorar em superfície válida; idle sem caminho |
| ambient.window.approach | borda/âncora visível, mesmo espaço | ir à base, verificar geometria antes de subir/sentar | cancelar se janela mudou |
| ambient.window.climb | âncora alcançável, apoio de mãos/pés, clipes/contatos | alcançar borda, contato, subida, assentar pose | abortar para superfície segura; jamais clicar/manipular janela |
| ambient.window.sit | superfície válida e espaço suficiente | aproximação, sentar, loop variável, olhar/falar, levantar | sair pelo percurso seguro; reancorar se janela sumir |
| ambient.attention.knock | idle + proatividade + cooldown + canal visual | olhar, tocar na “tela” da própria personagem, expressão leve | retornar; sem input real, sem insistência |
| ambient.attention.greet | retorno/contexto permitido | reação breve visual; frase local aprovada ou LLM se oportuno | silencioso; uma reação por evento |
| context.focus | userWorking/serious | agitação reduzida, postura concentrada, presença discreta, aceitar pedido imediato | normal ao sair com histerese |
| context.leisure | lazer confirmado | estilo relaxado e companhia | silêncio ou carga reduzida conforme call/jogo |
| context.suggestion | evento relevante autorizado + budget + cooldown + baixa interrupção | proposta mínima, opcional IA com memória relevante, verificar/exibir no canal escolhido | silêncio se sem benefício; revalidar antes de falar |
| interaction.listen/think/speak | turno real | estados do chat, escuta/pensamento, visemas, retorno; expressão independente | cancelar/neutro; texto continua sem voz |
| wardrobe.change | armário/asset compatível, preferências, recurso livre | preparar, transição autoral, commit atômico, reaplicar pose/estado | preservar anterior, reportar falha |

**Repouso não é sono.** Sono pode existir em perfil que o inclua, com guarda explícita. Ociosidade é ausência de atividade observável, não sentimento/intenção. A Lia padrão pode brincar com gestos e atenção de baixa frequência. Não repreender usuário por não interagir. Desligamento individual e idle-only sempre vencem.

### 6.1 Situações e exemplos de transição

- **Trabalho:** app categorizado como trabalho → serious/helping quando pertinente → postura quieta. Cursor perto ativa gaze, pedido preempta passeio. Solicitação para iniciar Studio segue host/Hub; texto pode soar levemente Tsundere e resultado confirmado; não “abre” por animação.
- **Jogo/call:** evento confiável e autorizado → carga/silêncio primeiro → relaxed/playful se permitido → visual discreto. Comentário contextual apenas se pertinente/habilitado; não captar conteúdo de call por default. Discord aberto não significa escutar/falar para participantes.
- **Idle:** após threshold, gesto de atenção opcional. Volta da atividade cancela repetição; se ignorado, retorno silencioso com cooldown. Não aumentar frequência nem sugerir culpa.
- **Cursor cruza avatar:** proximidade ativa gaze limitado; hover com ocultar/pausa suspende conforme preferências. Sair do raio volta a neutro. Nada de capturar teclas/cliques fora da janela própria.
- **Janela movida/minimizada enquanto sentada:** invalidar anchor revision, cancelar loop, deslocar somente a própria presença à superfície segura, clipe de sair/recuperar se suportado. Não alterar janela alvo.
- **Roupa:** ocasião autorizada ou pedido escolhe proposta. Se espontânea, política/compatibilidade prevalecem; reação lúdica pode sugerir alternativa. Pedido explícito de configuração/seleção tem controle final. Não gravar toda atividade visual como memória pessoal.
- **Tamagotchi/manual:** escolha manual comanda atividade/cena aprovada; não precisa IA. No modo assistivo, mesma folha é escolhida por contexto. Não exige segundo Stage/produto.

## 7. Locomoção e ancoragem

### 7.1 Espaço e planejamento

Adapter do desktop representa monitor em área útil DIP/escala, retângulos de janelas elegíveis/visíveis (sem título/conteúdo) e superfícies seguras. Transformar coordenadas e tamanhos entre viewport, desktop e rig por contrato testado; origem negativa, DPI misto, taskbar, janelas sobrepostas/desktops virtuais, desconexão, tela cheia. Se adapter não comprova visibilidade, excluir âncora. Distinguir superfície de andar (linha/polígono de suporte ao pé) e âncora mão/assento; não usar X,Y aleatório para fingir apoio.

Grafo local pequeno, atualizado por geometria válida: endpoints de chão/área útil, segmentos contíguos, bordas e assentos, ligações alcançáveis autorizadas pelos assets. Não pathfind por pixel/frame: recalcular por mudança significativa ou novo destino, custo limitado. Cada no/edge com ID efêmero, monitor, revisão/TTL, tipo walk/step/climb/sit/seam e alcance. Rota por custo (distância, subida, risco de obstrução, preferência/novidade), validar trecho antes do movimento. State Tree pede intenção/objeto; planejador devolve caminho ou unavailable. Host move apenas presença, nunca janela alheia.

### 7.2 Passagem entre monitores

- Contíguos: validar costura na área útil, escala/rota, adaptar DIP e conservar progressão de pose. Testar ida/volta, sem sumir/clipping.
- Gap físico/virtual: não fingir andar no vazio. Preservar posicionamento atômico existente como fallback; transição autoral de saída/entrada estilizada se disponível, sem alegar caminhada contínua. Não duplicar render.
- Desconexão/mudança: invalidar rota/anchor, parar tarefa, recuperar superfície segura; restaurar opção/tamanho sem persistir destino inválido. Respeitar seleção do usuário.
- Em ancorado/Tamagotchi, limitar à superfície interna permitida. Em fullscreen/jogo, respeitar ocultação e prioridade de desempenho.

### 7.3 Assets e contrato Avatar

Forge fornece rig integral, capabilities, poses, clipes por fase, máscaras/layers, marcadores de entrada/contato/saída, velocidade/footprint/pivôs/apoios, direções e dependências de roupa. Avatar adapta intenção 2D/3D, executa deformação, composição, blending e física, emite sinais de reprodução. Não duplicar importer/editor no Stage. Sem clipes reais 2D/VRM, lógica pode ser provada por fixture declarada, não qualidade artística.

```json
{
  "schemaVersion": 1,
  "requestId": "motion-55",
  "sessionId": "sim-session-1",
  "activityId": "ambient.roam",
  "assetRevision": "fixture-v1",
  "geometryRevision": 7,
  "intent": {
    "verb": "walk",
    "phase": "start",
    "direction": "right",
    "speedDipPerSec": 75,
    "anchorId": "surface-2"
  },
  "deadlineMs": 4250
}
```

Contrato ilustrativo, não API atual SDK. Confirmar nomenclatura/coordenação com adaptadores existentes. Avatar retorna started/marker/complete/failed/cancelled e capabilities; host correlaciona IDs/versões, não marca chegada antes de prova de posição. Reconciliar clock de playback, progressão do host e velocidade do clipe; sincronizar deslocamento e contato para evitar pés deslizando. Testar start-turn-walk-stop, apoio, blend, idle, direção em 2D e 3D. No 2D, direções autoradas/comprovadas no rig; espelhar considerando assimetria (cabelo, acessórios, uniforme), não presumir verso/rotação. Em 3D, validar eixos, retarget e unidades.

Sem capability, não iniciar climb/sit/walk falso; usar idle ou reposicionamento seguro distinto de caminhada. Fala permanece. Sem destino válido, não bloquear nem tentar indefinidamente. Diagnósticos sem título/app privado.

### 7.4 Armário modular

Preparar asset inteiro/peças compatíveis com rig/versão e slots; checar licença, bindings, visibilidade/capabilities; troca em staging seguida de commit único mantendo pose e correlação. Cancelar por mudança de perfil/política e retornar anterior sem confirmação de carregamento. Troca espontânea só sob preferência expressa, ocasião permitida sem inferências sensíveis, catálogo disponível. Forge autoria, Avatar playback, Lia seleção/armário. Não produzir assets via modelo no tick, nem criar autoria no Studio. Editar atividade não pode alterar arquivos arbitrários.

## 8. Edição pelo usuário

Oferecer defaults funcionais para Beginner; controles independentes de atividades, nível de iniciativa, quiet mode e frequência; edição avançada opcional. Interface final segue Design Foundation/Stitch; nenhuma composição visual aprovada aqui.

Árvore declarativa versionada validada pelo Main; IDs de estados/efeitos do catálogo, guardas tipadas e números limitados. Import/export de regras não inclui identidade pessoal/memória, paths, credenciais ou grants. Separar 1) política de segurança imutável pela árvore, 2) preset de persona, 3) preferências, 4) overrides do grafo. Preset padrão restaurável e revisão anterior conhecida. Não executar JavaScript, shell, plugin arbitrário, regex sem limite ou rede a partir de arquivo de comportamento. Skill importada não concede autoridade.

```json
{
  "schemaVersion": 1,
  "id": "ambient.attention.knock",
  "priority": "ambient",
  "trigger": "activity.idle",
  "guards": [
    { "field": "preferences.attentionEnabled", "op": "eq", "value": true },
    { "field": "context.interruptionAllowed", "op": "eq", "value": true },
    { "field": "avatar.capabilities.knock", "op": "eq", "value": true }
  ],
  "effect": { "kind": "visual.gesture", "action": "knock" },
  "cooldownMs": 600000,
  "timeoutMs": 5000,
  "fallback": "ambient.idle"
}
```

Exemplo ilustrativo. interruptionAllowed é derivado confiável da política, nunca gravável por regra/LLM. Guard catalogue com campos e operações autorizados (eq/neq/enum, comparações numéricas limitadas); effect catalogue tipado, separado de ferramenta real. Campos desconhecidos, duplicatas, versão incompatível, referências quebradas, parâmetros fora de limite ou ciclos sem evento externo/yield são recusados. Limites iniciais para bancada (128 nós, 512 arestas, profundidade 16, budget de 32 transições por evento; medir e ajustar). Loops idle válidos exigem timer/dwell/timeout e não ocupam CPU em tight loop. Guardas sem efeitos. Ação real nunca editável como efeito visual; Hub/host seguem autorização.

Validação em staging: parse/size, schema, reachability/ciclos, fallback, timeout/cancel, recursos, dry-run determinístico e preview sem executar desktop, voz, rede. Aplicar atomicamente versão em ponto seguro; cancelar/rejeitar efeitos antigos pela revisão. Configuração inválida preserva versão boa, explica erro e permite reset. Importação não ativa captura, permissões, tarefas ou IA. Debug avançado mostra estado, motivo, efeito, cancelamento/throttling sem conteúdo privado. Export/instrumentação de replay sintético local.

## 9. Proatividade, memória e assistência

- Atividades rotineiras usam regras/estado/clip; piscar, respirar, olhar, andar, assentar, gestos, atenção visual e roupa baseada em preferência não exigem LLM. Perfis variam frequência/intensidade dentro das escolhas do usuário.
- Modelo apenas para interpretação de pedido, raciocínio/conversa, sugestão significativa quando permitida. Silêncio se insuficiente; perguntar quando solicitado e ambíguo, sem inventar. Proposta pode usar memória autorizada por propósito (ver [evolução da memória](LIA-MEMORY-EVOLUTION.md)); State Tree só recebe campos/referências estruturadas. Não ajustar traços ou proatividade por inferência sem revisão.
- Fila de sugestão curta, validade, dedup por evento/tipo, descarte quando contexto/DND/call/permissão muda. Primeiro avaliar política deterministicamente. Excedeu orçamento: comportamento local, não trocar conta/provider.
- Abrir app (ex.: Studio): pedido explícito ou política autorizada; host resolve capacidade tipada, verifica disponibilidade, grant, argumentos, destino, timeout e recibo. Conferir processo/janela quando necessário; comunicar falha/resultado sem fingir sucesso e sem confirmações acima da política. Árvore observa status, não vira fila/workflow/Conductor. Memória só referencia resultado confirmado/permitido.
- Outros personagens reutilizam comportamento, não memória/permissão automaticamente. Marca Lia; personagem ativa pode ter nome, voz, aparência e perfil próprios.

## 10. Testes e critérios de aceite

Primeiro simulador puro com clock virtual/seed, snapshots e portas falsas. Assert de intenção/efeito. Não criar serviço autônomo dependente de render, conta ou internet. Depois testar adaptadores/runtime real. Teste sintético não comprova naturalidade.

| ID | Cenário | Prova |
| --- | --- | --- |
| ST-BASE | Regiões/precedência, 24 h virtuais, centenas de eventos, seed repetida | Trace igual para entrada igual; sem loop quente/lock órfão; zero chamadas IA em rotina local; idle sempre acessível. |
| ST-POLICY | Disable individual, idle+pede fala, lock, fullscreen, DND, capture revoke, troca perfil | Efeitos bloqueados/abortados; pedido funciona; import não muda política; nenhuma captura sem consentimento. |
| ST-CONTEXT | Trabalho→lazer→call→trabalho, alternância de foco rápida, falta de fonte | Histerese, expressão, call silenciosa, unknown seguro; não incluir conteúdo/título no trace. |
| ST-ATTENTION | Idle prolongado, cursor perto/longe, usuário ignora/volta | Frequência máxima; sem escalada; gaze sai do raio; não clique real; zero proatividade se desabilitada. |
| ST-ARBITER | Caminhada + fala; troca aparência/pedido; cancel e timeout simultâneos | Lease/exclusão por canal; sem aceite atrasado; saída segura; estado sem execução fictícia. |
| ST-GEOM | Monitor único, contíguos, gap, negativo, 100/125/150% DPI, taskbar, resize/move/minimize/close, desconexão | Área útil e apoio por revisão; não andar no vazio; fallback/recuperação sem perda de preferências; preservar serviço atual até substituto validado. |
| ST-ASSET | Fixtures 2D/VRM, asset sem clipe, hidden/pause, troca/cancelamento | Mesmo resultado semântico/eventos; fallback, disposição e suspensão; teste de contato/arte separado. |
| ST-WARDROBE | Roupa compatível/incompatível, cabelo/óculos, erro carregamento, troca durante fala | Anterior preservada se falhar; identidade/pose estáveis; espontânea off = não trocar. |
| ST-EDITOR | Import inválido, ciclos, campos arbitrários, limites, revisão concorrente, downgrade | Rejeição, dry-run sem efeitos, restauração, atualização versionada; nunca ação real por regra. |
| ST-ASSIST | Pedido de abrir Studio com stub autorizado, negado, timeout, revoga/cancel, recibo atrasado | Uma execução autorizada ou recusa clara; confirmação verificada; personalidade não obstrui assistência; repetir com capacidade real autorizada. |
| ST-MEM | Preferência atualizada, revogada, perfil trocado, sem recall por tick | Só preferências autorizadas configuram comportamento; não cruzar perfis; logs redigidos. |
| ST-PERF | Simulação carregada, Stage real em idle/oculto/jogo/call autorizado | Medir ticks, p95 eventos/cancel, chamadas IA/tokens, CPU/GPU/RAM, FPS e frame pacing; comparar baseline. |

Metas iniciais a revisar antes de congelar: zero chamadas a modelo em replay estritamente local, zero transições que ignorem pausa/revogação, zero follow de cursor além do raio, limite de eventos por intervalo; p95 decisão local ≤5 ms fora de I/O em equipamento de referência; suspender renderer oculto; não regressão relevante de carga idle/jogo. Sem inferir números antes da medição. Naturalidade por inspeção humana de vídeos curtos: repetição variada, sem spam/dança aleatória, contato e retorno. Gestos, ancoragens, fala e troca exigem assets reais/consumidor e avaliação artística.

### 10.1 Fatias propostas

| Fatia | Resultado | Dependência/saída |
| --- | --- | --- |
| ST-01 contrato/replay | Reducer puro, eventos, regiões, política e simulação determinística | Sem PC/arte; preservar preferências Core; ST-BASE/POLICY/CONTEXT/ATTENTION. |
| ST-02 geometria/presença | Adapter sobre serviço existente, navegação limitada e intents | Fake ports antes; Windows/monitores reais depois; não mover janelas alheias. |
| ST-03 apresentação | Integração Avatar 2D/3D, fixture de disponibilidade, playback/cancel | Contrato SDK, paridade player e ST-ASSET; com Forge provar caminhada, apoio, escalada/sit antes de anunciar. |
| ST-04 proatividade/assistência | Contexto autorizado, sugestões orçadas, cognição/Hub e memória | Stub e depois Hub/Conductor vigentes e Studio; ST-ASSIST/MEM; não tocar fila/reserva em correção. |
| ST-05 personificação/armário | Trocas validadas, catálogo de atividades/presets, edição avançada | Forge export/clipes; Avatar prova troca; UI aprovada; ST-WARDROBE/EDITOR. |
| ST-06 homologação | Rotina PC real, jogo/call, acessibilidade, desempenho/arte | Gates locais Windows, privacidade, modo idle, redução de carga, revisão independente. |

Fases não são cronograma. ST-01 pode iniciar com MEM-01. Corpo integral/arte, clipes, Avatar e executor Hub vigente são dependências da prova respectiva, não do reducer. Não escrever todas as atividades/UI antes de fatia demonstrável. Revisão independente de arquitetura, segurança e execução por fatia; local-first.

## 11. Relação com o produto

- [Arquitetura Cognitiva](LIA-COGNITIVE-ARCHITECTURE.md) e [Especificação Geral](../product/ESPECIFICACAO-GERAL-DO-PRODUTO-LIA.md) são fontes de visão; este anexo detalha o comportamento.
- [Evolução da memória](LIA-MEMORY-EVOLUTION.md) define recuperação, consentimento e ciclo de vida; não depende dela para atividades triviais.
- [CURRENT-STATE](../project/CURRENT-STATE.md) e [Evolution Program](../project/LIA-EVOLUTION-PROGRAM-V1.md) sustentam recursos existentes.
- Não aprovar SDK Avatar, Forge, ferramentas, perfis, UI ou licença nesta mudança. Escolhas/thresholds são propostas mensuráveis a revisar. Reconciliar com SHA real do candidato local.
