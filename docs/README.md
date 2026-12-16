# docs/ — índice

Índice dos documentos do produto (fora do `airi/` vendado). Cada linha
abaixo tem um papel distinto. Se você procura **onde o projeto está agora**, não
é aqui — é [`project/CURRENT-STATE.md`](project/CURRENT-STATE.md), §0.

Ordem de leitura de uma sessão nova: `CURRENT-STATE.md` §0 → `AGENTS.md` §6 →
o documento da área que você vai tocar.

---

## Estado e processo

| Documento | Papel |
|---|---|
| [`project/CURRENT-STATE.md`](project/CURRENT-STATE.md) | **Fonte de verdade operacional.** §0 é o cabeçalho de estado; o resto é histórico consultável |
| [`project/QUANTO-FALTA.md`](project/QUANTO-FALTA.md) | **O que resta**, separado em "agente faz sozinho" e "exige o Windows do Dev" |
| [`project/DEVFLOW.md`](project/DEVFLOW.md) | O pipeline DevFlow: estágios, marcadores, vereditos, retenção |
| [`qa-benchmark.md`](qa-benchmark.md) | O harness de benchmark Windows (`Tests/LiaBenchmark.bat`) |
| [`airi-modificacoes-registro.md`](airi-modificacoes-registro.md) | O que a Lia modificou no AIRI vendado, e o risco de re-aplicação |
| [`product/RELEASE-WINDOWS-2026-10-20.md`](product/RELEASE-WINDOWS-2026-10-20.md) | Inventário de recursos, gates executados e checklist da finalização Windows |
| [`compatibility/MATRIX.md`](compatibility/MATRIX.md) | Compatibilidade por plataforma, com evidência e limitações |

## Consolidação na main

| Documento | Papel |
|---|---|
| [Guia da prévia própria](../lia/README.md) | Instalação e execução em Windows, builds, empacotamento privado e gates reproduzíveis sem `airi/` |
| [Estado da consolidação](reports/LIA-BRANCH-INTEGRATION-MATRIX.md#prévia-independente-no-windows) | Integração publicada, verificação do backup e evidências da prévia nativa |
| [Pendências para aposentar o legado](project/QUANTO-FALTA.md#corte-da-prévia-própria-para-o-fluxo-padrão) | Condições que ainda separam a prévia do fluxo padrão e da remoção de `airi/` |

## Reconciliação de branches (16/11/2026)

| Documento | Papel |
|---|---|
| [`reports/LIA-GLOBAL-BRANCH-RECONCILIATION-2026-11-16.md`](reports/LIA-GLOBAL-BRANCH-RECONCILIATION-2026-11-16.md) | **Inventário e reconciliação das 12 branches + 4 PRs**, achados, riscos e ordem de execução |
| [`reports/LIA-BRANCH-INTEGRATION-MATRIX.md`](reports/LIA-BRANCH-INTEGRATION-MATRIX.md) | Matriz **por alteração**: classificação, arquivos, dependências, risco, testes e aceite |
| [`reports/LIA-ROUND-20-IMPLEMENTATION-REPORT.md`](reports/LIA-ROUND-20-IMPLEMENTATION-REPORT.md) | Correções da Rodada 20, testes Windows, inventário de áudio e critérios abertos |
| [`reports/LIA-SECURITY-RECONCILIATION.md`](reports/LIA-SECURITY-RECONCILIATION.md) | Segurança: gate de ferramentas, credencial × HTTP, `auth.ts`, STT, OIDC-OFF, SEC-04/05 |
| [`reports/LIA-AUDIO-QA-RECONCILIATION.md`](reports/LIA-AUDIO-QA-RECONCILIATION.md) | Áudio: AV-01…AV-15, nove camadas de prova, evidência por SHA/ambiente, G-AUD |
| [`reports/LIA-UIUX-RECONCILIATION.md`](reports/LIA-UIUX-RECONCILIATION.md) | UI/UX: `250b337a` × `codex/lia-ui-ux-fase-1` × Principal; L-02 bloqueado |
| [`reports/LIA-RESEARCH-TRANSFER-RECONCILIATION.md`](reports/LIA-RESEARCH-TRANSFER-RECONCILIATION.md) | Research: classificação (Canonical / Research reference / Pending transfer / Historical / Superseded) |

## Sessão de trabalho

| Documento | Papel |
|---|---|
| [`1-PARA-Lia-Project/LEIA-ME-SESSAO.md`](1-PARA-Lia-Project/LEIA-ME-SESSAO.md) | Entrada da pasta entregue pelo Dev |
| [`1-PARA-Lia-Project/GUIA-LIA-PROJECT.md`](1-PARA-Lia-Project/GUIA-LIA-PROJECT.md) | Como a sessão deve trabalhar (Parte A) e o que construir (Parte B) |
| [`1-PARA-Lia-Project/GLOSSARIO.md`](1-PARA-Lia-Project/GLOSSARIO.md) | Vocabulário do projeto |
| [`1-PARA-Lia-Project/PADRAO-DA-MARCA.md`](1-PARA-Lia-Project/PADRAO-DA-MARCA.md) | Identidade visual da Lia |
| [`product/HANDOFF-PROMPT.md`](product/HANDOFF-PROMPT.md) | Prompt de handoff copiável + armadilhas históricas |

## Pesquisa de capacidades e modelos

| Documento | Papel |
|---|---|
| [`research/lia-capability-catalog/README.md`](research/lia-capability-catalog/README.md) | **Índice da pesquisa.** Catálogo de modelos, pesos, runtimes e provedores por capacidade (voz, visão, tela, memória, agentes, imagem, vídeo, segurança) — pesquisa, sem implementação |
| [`research/lia-capability-catalog/01-ESTADO-DA-ARQUITETURA.md`](research/lia-capability-catalog/01-ESTADO-DA-ARQUITETURA.md) | O que a Lia já tem, classificado de 1 (funcional) a 5 (não projetado) |
| [`research/lia-capability-catalog/03-ESQUEMA-E-DADOS.md`](research/lia-capability-catalog/03-ESQUEMA-E-DADOS.md) | Schema do catálogo selecionável e estados de ciclo de vida |
| [`research/lia-capability-catalog/04-MATRIZES-E-PRIORIDADES.md`](research/lia-capability-catalog/04-MATRIZES-E-PRIORIDADES.md) | Compatibilidade modelo × runtime × SO × hardware; melhores candidatos |
| [`research/lia-capability-catalog/05-PLANO-DE-TESTES-E-RISCOS.md`](research/lia-capability-catalog/05-PLANO-DE-TESTES-E-RISCOS.md) | Plano de testes, licenças pendentes, lacunas e riscos |

## Skills de agentes

| Documento | Papel |
|---|---|
| [`architecture/AGENT-SKILLS-CATALOG.md`](architecture/AGENT-SKILLS-CATALOG.md) | Auditoria por conteúdo das 28 skills do AIRI, conflitos, decisões de migração e skills independentes da Lia |

## Arquitetura

| Documento | Papel |
|---|---|
| [`architecture/LIA-ARCHITECTURE.md`](architecture/LIA-ARCHITECTURE.md) | Arquitetura alvo da Lia |
| [`architecture/LIA-COGNITIVE-ARCHITECTURE.md`](architecture/LIA-COGNITIVE-ARCHITECTURE.md) | **Visão cognitiva e arquitetura-alvo:** identidade, personalidade, memória, decisão, autonomia, Agent Hub, percepção, desktop, jogos, casa inteligente e ecossistema |
| [`architecture/LIA-MEMORY-EVOLUTION.md`](architecture/LIA-MEMORY-EVOLUTION.md) | **Anexo proposto:** extensão da memória V2.1, proveniência, migração, recall, políticas, avaliação e fatias de implementação |
| [`architecture/LIA-STATE-TREE.md`](architecture/LIA-STATE-TREE.md) | **Anexo proposto:** comportamento contextual local, eventos, autonomia, navegação/Avatar e edição avançada |
| [`architecture/AIRI-COMPARISON.md`](architecture/AIRI-COMPARISON.md) | **AIRI limpo × AIRI da Lia**, medido contra clone em `2c1e223`: 353 criados, 95 modificados, 0 removidos |
| [`architecture/LIA-STAGE-ARCHITECTURE.md`](architecture/LIA-STAGE-ARCHITECTURE.md) | Os três níveis do Stage (próprio / reutilizado / terceiro) e os contratos |
| [`architecture/LIA-MIGRATION-PLAN.md`](architecture/LIA-MIGRATION-PLAN.md) | Ordem da migração para `lia/`, critério de rollback e gate honesto |
| [`architecture/AIRI-UPDATE-REVIEW-2026-10-28.md`](architecture/AIRI-UPDATE-REVIEW-2026-10-28.md) | O que a stable `v0.13.0` traz de útil à Lia, classificado; análise, sem integração |
| [`architecture/AIRI-INDEPENDENCE-2026-10-28.md`](architecture/AIRI-INDEPENDENCE-2026-10-28.md) | O que falta para remover `airi/` com segurança: mapa de dependências, o que quebra, critérios de remoção |
| [`architecture/AIRI-DECOUPLING-PLAN-2026-10-28.md`](architecture/AIRI-DECOUPLING-PLAN-2026-10-28.md) | Plano executável do desacoplamento, dividido em Arena.ai / Codex / bloqueado |
| [`architecture/LIA-INTEGRATION-PLAN.md`](architecture/LIA-INTEGRATION-PLAN.md) | Plano de integração com o AIRI |
| [`architecture/AIRI-ANALYSIS.md`](architecture/AIRI-ANALYSIS.md) | Auditoria da base AIRI (Fase 0) |
| [`architecture/M1-IMPLEMENTATION-PLAN.md`](architecture/M1-IMPLEMENTATION-PLAN.md) | Plano de implementação M1 |
| [`architecture/M1-PHASE2-VALIDATION.md`](architecture/M1-PHASE2-VALIDATION.md) | Validação da Fase 2 |
| [`architecture/M1-PHASE2-QA-FINDINGS.md`](architecture/M1-PHASE2-QA-FINDINGS.md) | Achados de QA da Fase 2 |
| [`architecture/M1-PHASE2-QA-WINDOW-SIZING.md`](architecture/M1-PHASE2-QA-WINDOW-SIZING.md) | Dimensionamento de janela, Fase 2 |
| [`architecture/LIA-HOME-STAGE-VISUAL-INVESTIGATION.md`](architecture/LIA-HOME-STAGE-VISUAL-INVESTIGATION.md) | Investigação visual do Home/Stage |

## Design e UX

| Documento | Papel |
|---|---|
| [`design/LIA-UI-DESIGN-SYSTEM.md`](design/LIA-UI-DESIGN-SYSTEM.md) | Design system |
| [`design/concepts/README.md`](design/concepts/README.md) | Conceitos visuais |
| [`product/UX.md`](product/UX.md) | Princípios de UX |
| [`product/lia-product-ui-spec.md`](product/lia-product-ui-spec.md) | Especificação de UI do produto |
| [`product/lia-ui-implementation-roadmap.md`](product/lia-ui-implementation-roadmap.md) | Roadmap de implementação de UI |

## Produto — especificações vivas

| Documento | Papel |
|---|---|
| [`product/ESPECIFICACAO-GERAL-DO-PRODUTO-LIA.md`](product/ESPECIFICACAO-GERAL-DO-PRODUTO-LIA.md) | **Visão geral do produto:** funcionalidades, estados conhecidos, prioridades e critérios de conclusão |
| [`product/M1-SCOPE.md`](product/M1-SCOPE.md) | Escopo M1 |
| [`product/M1-I18N-DEBT.md`](product/M1-I18N-DEBT.md) | Dívida de i18n |
| [`product/M1-PERSONAL-VOICE-ARCHITECTURE.md`](product/M1-PERSONAL-VOICE-ARCHITECTURE.md) | Arquitetura de voz pessoal |
| [Arquitetura de voz com provedores independentes](reports/LIA-MULTI-PROVIDER-VOICE-ARCHITECTURE.md) | Catálogo de candidatos e contratos de TTS e STT definidos em 14/11 |
| [`product/M1-CUSTOM-VOICE-LICENSING.md`](product/M1-CUSTOM-VOICE-LICENSING.md) | Licenciamento de voz customizada |
| [`product/LIA-SECURITY-PERMISSIONS-WINDOWS-TRUST.md`](product/LIA-SECURITY-PERMISSIONS-WINDOWS-TRUST.md) | Permissões e confiança no Windows |
| [`product/EXTERNAL-BENCHMARKS-NECTAR-ALFRED.md`](product/EXTERNAL-BENCHMARKS-NECTAR-ALFRED.md) | Benchmarks externos de referência |

## Produto — histórico de rodadas

Registro do que foi feito em cada rodada. **Não é estado corrente** — para isso
existe o `CURRENT-STATE.md`. Novos relatórios de rodada entram aqui.

- [`M1-AIRI-WELCOME-GATE-REMOVAL`](product/M1-AIRI-WELCOME-GATE-REMOVAL.md)
- [`M1-ALLTALK-INSTALL-AUDIT`](product/M1-ALLTALK-INSTALL-AUDIT.md)
- [`M1-CUSTOM-VOICE-PHASE3-REPORT`](product/M1-CUSTOM-VOICE-PHASE3-REPORT.md)
- [`M1-CUSTOM-VOICE-PHASE4-REPORT`](product/M1-CUSTOM-VOICE-PHASE4-REPORT.md)
- [`M1-CUSTOM-VOICE-PHASE5-REPORT`](product/M1-CUSTOM-VOICE-PHASE5-REPORT.md)
- [`M1-PERSONAL-VOICE-ALLTALK-XTTS`](product/M1-PERSONAL-VOICE-ALLTALK-XTTS.md)
- [`M1-PHASE3-PLAN`](product/M1-PHASE3-PLAN.md)
- [`M1-PHASE3-DEFECTFIX-DESIGN`](product/M1-PHASE3-DEFECTFIX-DESIGN.md)
- [`M1-PHASE4-PLAN`](product/M1-PHASE4-PLAN.md)
- [`M1-PHASE4E2-VOICE-PLAN`](product/M1-PHASE4E2-VOICE-PLAN.md)
- [`M1-PHASE4E2-VOICE-ROUND2-REPORT`](product/M1-PHASE4E2-VOICE-ROUND2-REPORT.md)
- [`M1-PHASE4E2-VOICE-ROUND3-QA`](product/M1-PHASE4E2-VOICE-ROUND3-QA.md)
- [`M1-PHASE5-ARCHIVE-EXTRACTION-FIX`](product/M1-PHASE5-ARCHIVE-EXTRACTION-FIX.md)
- [`M1-PHASE5-R2-RUN-SETUP-AND-PROGRESS-UI`](product/M1-PHASE5-R2-RUN-SETUP-AND-PROGRESS-UI.md)
- [`M1-PHASE5-R3-MINICONDA-SILENT-INSTALL`](product/M1-PHASE5-R3-MINICONDA-SILENT-INSTALL.md)
- [`M1-PHASE5-R4-MINICONDA-EXIT2-E-PROGRESS-UI`](product/M1-PHASE5-R4-MINICONDA-EXIT2-E-PROGRESS-UI.md)
- [`M1-PHASE5-R5-EXIT2-INTEGRIDADE-E-PATH`](product/M1-PHASE5-R5-EXIT2-INTEGRIDADE-E-PATH.md)
- [`M1-PHASE5-R6-RUNTIME-ROOT-SANITIZADO`](product/M1-PHASE5-R6-RUNTIME-ROOT-SANITIZADO.md)
- [`M1-PHASE5-R7-CONTINUACAO-OFICIAL-E-ROOT-LOCAL`](product/M1-PHASE5-R7-CONTINUACAO-OFICIAL-E-ROOT-LOCAL.md)
- [`M1-PHASE5-R7-UI-HOTFIX-ACAO-PRIMARIA`](product/M1-PHASE5-R7-UI-HOTFIX-ACAO-PRIMARIA.md)
- [`M1-PHASE5-R7-UI-HOTFIX3-CLICK-TRACE`](product/M1-PHASE5-R7-UI-HOTFIX3-CLICK-TRACE.md)
- [`M1-PHASE5-R7-UI-HOTFIX4-ROOT-LOCALAPPDATA`](product/M1-PHASE5-R7-UI-HOTFIX4-ROOT-LOCALAPPDATA.md)
- [`M1-VOICE-ROUND4-REPORT`](product/M1-VOICE-ROUND4-REPORT.md)

Todos em [`product/`](product/).

## AIRI upstream

| Documento | Papel |
|---|---|
| [`estudo-airi.md`](estudo-airi.md) | Estudo completo do AIRI `v0.12.0-beta.5` — **fonte de verdade** sobre o upstream |
| [`upstream/AIRI-INTEGRATION.md`](upstream/AIRI-INTEGRATION.md) | M0-A: bootstrap do AIRI no repositório |
| [`upstream/LIA-IDENTITY-PATCH.md`](upstream/LIA-IDENTITY-PATCH.md) | Patch de identidade Lia sobre o AIRI |

## Licenças

| Documento | Papel |
|---|---|
| [`licenses/THIRD-PARTY-NOTICES.md`](licenses/THIRD-PARTY-NOTICES.md) | Avisos de terceiros |
| [`licenses/ASSET-LICENSES.md`](licenses/ASSET-LICENSES.md) | Licenças de assets |

---

Fora de `docs/`: [`../AGENTS.md`](../AGENTS.md) (master agent prompt, 99 seções),
[`../README.md`](../README.md) (status do projeto), [`../Tests/README.md`](../Tests/README.md)
(harness de QA) e [`../tools/README.md`](../tools/README.md) (ferramentas).
