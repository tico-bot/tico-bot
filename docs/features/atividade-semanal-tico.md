# Actividade semanal do Tico

## Objectivo

Fiscalizar a actividade de cada participante por grupo e por semana. O sistema é independente do XP e da economia do Tico.

A funcionalidade começa desactivada. Um administrador activa-a em cada grupo com \`/atividade on\`.

## Semana e meta

- Fuso horário: \`America/Sao_Paulo\`.
- Ciclo: domingo às 20h até ao domingo seguinte às 20h.
- Meta padrão: 100 mensagens válidas.
- A contagem é isolada por grupo, participante e semana.
- Mensagens privadas, reacções e eventos internos não contam.
- A deduplicação do router impede contar novamente o mesmo evento WhatsApp.

## Anti-Flood rígido

O Anti-Flood é integrado à fiscalização semanal, automático e sem comandos para alterar limites. A primeira violação confirmada resulta em tentativa imediata de remoção, sem advertência prévia.

| Conduta detectada | Limite fixo |
|---|---:|
| Volume de mensagens | 6 mensagens em 5 segundos |
| Repetição exacta | 3 envios da mesma mensagem em 30 segundos |
| Figurinhas | Mais de 8 em 10 minutos |

O conteúdo de texto é normalizado antes da comparação. Quando o WhatsApp disponibiliza o hash SHA-256 do anexo, ele também é usado para identificar mídia repetida.

A protecção é cirúrgica: a acção aplica-se apenas ao participante identificado como infractor. Administradores, o proprietário do grupo e o próprio Tico são protegidos. O Tico confirma a identidade e as permissões administrativas antes de tentar remover alguém.

Se o Tico não for administrador, se a identidade do participante não puder ser confirmada ou se o WhatsApp não confirmar a remoção, o sistema não anuncia uma expulsão como concluída. A ocorrência fica registada e os administradores recebem um aviso.

Quando a fiscalização semanal está activa, este Anti-Flood substitui o Anti-Flood genérico do router para não haver duas tentativas de punição para o mesmo evento. Quando está desligada, o Anti-Flood genérico continua a funcionar conforme a configuração própria do grupo.

## Comandos

| Comando | Permissão | Acção |
|---|---|---|
| \`/atividade\` | Todos | Mostra a actividade própria, a meta e as violações Anti-Flood |
| \`/atividade ranking\` | Todos | Mostra os dez participantes mais activos da semana |
| \`/atividade verificar\` | Admin | Lista participantes abaixo da meta e em tolerância |
| \`/atividade on\` | Admin | Activa a fiscalização e inicia a tolerância dos membros existentes |
| \`/atividade off\` | Admin | Desactiva a fiscalização sem apagar o histórico |
| \`/atividade meta 100\` | Admin | Define a meta semanal (1–10.000) |
| \`/atividade pendentes\` | Admin | Lista decisões semanais em aberto, com a numeração original |
| \`/remover 1\` | Admin | Aprova a remoção do participante número 1 |
| \`/manter 1\` | Admin | Regista a decisão de manter o participante número 1 no grupo |

Não existem comandos para afinar o Anti-Flood: os limites são fixos para manter uma regra uniforme.

## Tolerância

Ao activar o sistema, a lista actual de participantes é sincronizada e começa o ciclo de tolerância. Participantes que entrarem depois recebem a sua própria data de vigência. A fiscalização não os considera elegíveis antes de terem um ciclo completo.

Administradores e o próprio Tico nunca são removidos pelo Anti-Flood nem pela fiscalização semanal.

## Fiscalização semanal

O agendador verifica o último ciclo encerrado. Para cada participante elegível com menos mensagens válidas do que a meta, o Tico publica uma lista numerada no grupo e menciona os administradores, por exemplo \`1 - Felipe\`, \`2 - Maria\`. Cada pessoa recebe um número persistente durante aquela revisão. Um administrador decide com \`/remover 1\` ou \`/manter 1\`. Os números não mudam quando outras decisões são tomadas. Nenhuma remoção por inactividade é automática.

No modo interativo, o Tico também envia uma lista Native Flow com as opções clicáveis \`Remover 1 - Felipe\` e \`Manter 1 - Felipe\`, identificando a pessoa directamente em cada opção. Cada escolha chama o mesmo fluxo protegido dos comandos de texto. O bot mantém apenas uma revisão semanal aberta por grupo, para impedir que o mesmo número identifique pessoas diferentes em semanas simultâneas.

A decisão fica guardada em \`ExtraState\` e sobrevive a reinícios do bot. Antes de remover, o Tico consulta novamente os participantes e cargos do grupo, protege administradores/proprietário e só anuncia a remoção após confirmação do WhatsApp. Se o Tico não tiver permissão ou a API não confirmar a acção, a decisão permanece pendente para nova tentativa.

Se não existirem registos de actividade para toda a semana, nenhuma remoção semanal é executada: a ausência total de dados pode indicar indisponibilidade do bot, não inactividade dos participantes.

## Persistência e integração

- \`AtividadeSemanal\`: mensagens válidas e violações Anti-Flood por grupo, participante e ciclo.
- \`AtividadeGrupoMembro\`: data de vigência e janela recente de eventos para detecção de flood.
- \`GrupoConfig\`: activação e meta semanal por grupo.
- \`router.js\`: deduplicação e aplicação do Anti-Flood integrado, incluindo quando \`/bot off\` está activo.
- \`bot.js\`: entrada/saída de membros e arranque do agendador.

O ranking mostra os participantes mais activos; a concessão do cargo de administrador continua a exigir decisão humana. A promoção automática não é executada.
