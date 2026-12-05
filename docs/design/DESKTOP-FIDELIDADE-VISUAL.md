# Lia Desktop · correção de fidelidade visual

A avaliação humana reprovou a aparência de `e0c0fa82`. As evidências funcionais desse SHA continuam no Stitch Design Hub. A correção permanece na branch `codex/desktop-preview-integrada`.

A rodada seguinte refinou cinco superfícies com base nas capturas do proprietário. [Matriz, correções e gates de `bf73ef77`](DESKTOP-REFINAMENTO-PREMIUM.md)

## Referências consultadas

| Superfície | Concept e referência Stitch |
| --- | --- |
| Home | [Concept 01](concepts/01-Home.png) e [D01 R12](https://stitch.google.com/projects/16024010420848713258?node-id=node_13616108745053112376). O enquadramento WIDE com retrato à esquerda e COMPACT com retrato à direita segue a R04 e o concept original. |
| IA & Recursos | [Concept 02](concepts/02-ai-resources.png) e [D02 R12](https://stitch.google.com/projects/16024010420848713258?node-id=node_1385786059892104781). |
| Voz | [Concept 03](concepts/03-voice.png) e [D03 R12](https://stitch.google.com/projects/16024010420848713258?node-id=node_8883705799123400891). |
| Diagnósticos | [D09 R12](https://stitch.google.com/projects/16024010420848713258?node-id=node_17636870615030944859). |

Foram lidos os PNGs originais e os quatro HTMLs exatos. O Stitch não forneceu PNG original para essas quatro telas R12. As referências R12 foram renderizadas a partir dos HTMLs com as dependências de apresentação declaradas no material. A V1.2.0-FROZEN segue como referência. Como o pacote canônico ainda depende da resolução dos conflitos do Hub, as derivações cromáticas ficam no Launcher candidato, sobre papéis semânticos existentes. O retrato e o ícone existentes foram reutilizados, assim como a fonte Plus Jakarta Sans com a licença OFL da R04.

## Correções e divergências

- A barra de título agora integra marca e estado de voz. A Home mantém seu indicador único. Os controles de janela do Windows continuam nativos. Navegação com ícones consistentes, seleção visível e rótulos acessíveis.
- A Home usa retrato imersivo, contraste localizado, título em gradiente e CTA junto à narrativa. O WIDE recupera a posição da personagem no concept original. O COMPACT mantém a ação à esquerda e a personagem à direita.
- IA & Recursos destaca o modelo real, mantém as conexões acessíveis e abre a configuração detalhada sob demanda quando já existe modelo selecionado. O retrato funciona como contraponto da coluna de trabalho.
- Voz recupera o retrato editorial, os ícones e a hierarquia. Síntese e reconhecimento mantêm suas rotas. A prévia de voz permanece no fluxo de voz importada que já a oferece, com funcionamento dependente da configuração real.
- Diagnósticos agrupa as leituras reais em cartões e preserva a ação de atualizar, o contrato e os detalhes de inicialização. Scrollbar e seletores usam o esquema escuro. As indicações demonstrativas de telemetria e as capacidades sem contrato dos concepts ficaram fora da implementação.

## Validação em Windows

O roteiro `node lia/desktop/scripts/check-native-launcher-fidelity.mjs <diretório-novo>` registra a fonte, 16 capturas reais em WIDE 1320×860 e COMPACT 880×660, e seus hashes. Ele configura IA sem credencial em HTTP sintético restrito ao loopback, verifica o título e as dimensões e mascara apenas o rodapé de logs de Diagnósticos na evidência. Para primeiro uso, configuração, conversa pelo Stage e retomada, utilize `check-native-integrated-preview.mjs`.

Abra `lia/Start-LiaIntegratedPreview.bat` com o build da branch candidata para avaliar no perfil dedicado. Aceite visual, microfone físico e saída audível seguem pendentes.
