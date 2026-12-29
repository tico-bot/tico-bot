# Tico — Estatísticas, relatórios e integração final (Lote 8)

## Contagem central: catálogo versus uso
A fonte editorial `tico-command-docs.js` e `public-catalog.js` continua contando nomes, aliases, categorias e ações documentadas (668 nomes, 533 principais, 135 aliases, 611 ações). Não se confunde disponibilidade de comandos com execuções.

`tico-group-statistics.js` consulta o catálogo central para identificar o nome canônico, sem examinar ou persistir argumentos. Aliases e variantes de sintaxe contabilizam uma ação canônica. Nomes desconhecidos e operações não publicadas no contexto do grupo recebem classes anônimas; callbacks internos são interações, não comandos digitados. A coleta é exclusiva aos grupos e começa com esta versão. Não altera a contagem histórica, XP, Prata ou política de acesso.

## Semântica dos indicadores
- **Observado:** mensagem de grupo elegível no roteador principal após sua deduplicação; exclui status, pagamentos, protocolo, mensagens próprias e privadas. Eventos sem horário confiável ou fora da janela recente de 15 minutos não são coletados.
- **Interação no período:** evento encaminhado à contagem já existente (mesmo ponto do contador de mensagens/carteiras). Uma única categoria por evento: texto, comando, figurinha, imagem, vídeo, áudio, documento, interação ou outros. Não significa confirmação de gravação da carteira.
- **Tentativa de comando:** comando com prefixo, independentemente de atingir o contador histórico de mensagens. Resultados exclusivos: encaminhado a handler, bloqueado explicitamente pelo roteador, erro não tratado que escapou do handler, não encaminhado/identificado. Não inferimos êxito da operação a partir de uma resposta nem contamos separadamente a tentativa e o encaminhamento como duas tentativas. Negativas tratadas internamente por handlers não são classificadas como bloqueio do roteador.
- **Acumulado histórico:** consulta a mesma fonte canônica de `/rankativo`, restrita ao grupo e membros atuais. O ranking global do site segue acumulando todos os grupos. O acumulado não é somado ao relatório do período.
- Períodos de 7/14/30 dias-calendário em Brasília, primeiro evento registrado, dias sem coleta explicitamente marcados como sem registro; distribuição horária, categorias, top comandos e membros atuais. Nomes de exibição por identidade PN/LID verificada, sem expor JIDs.

## Persistência e privacidade
`GroupReportBucket` é agregado por grupo, hora UTC e oito shards determinísticos. O hash do ID do evento, recibo e incrementos ficam no mesmo update atômico. Reentregas com o horário original, inclusive após reinício, não contam novamente; limite de 4.096 recibos por shard/hora. O deduplicador original do roteador continua intacto. Não se arquivam mensagens, argumentos, comandos desconhecidos, IDs brutos de eventos ou conversas privadas.

Contadores de membro usam a identidade normalizada, codificada na chave interna (não anonimização); união apenas por vinculação verificada e metadados atuais. Expiração da coleção em 32 dias; membros que saem deixam de figurar, seus contadores individuais são removidos quando o evento de saída chega; retirada do bot elimina os buckets do grupo. Fila de gravação limitada, quatro consumidores, drenagem no encerramento regular. Coleta é de melhor esforço: falha de armazenamento não paralisa o bot e interrupções abruptas podem deixar lacunas. Não se fabricam registros antigos.

## Painel
Relatórios em Meus grupos, acessíveis a administradores e moderadores autorizados atuais. Exportação CSV de dados agregados, sem JIDs, nomes de membros ou texto bruto. Modelo Equilibrado, Movimentado ou Controle reforçado altera somente campos de Anti-Flood e Slow Mode, com prévia de diferenças, confirmação explícita, permissão administrativa/alerta de plano e fingerprint para detectar edição concorrente. Aplicação passa pelo atual serviço de configuração, sem alterar punições, preços, cargos, filtros de conteúdo ou dados de assinaturas.

## Integração
Os oito lotes estão concluídos localmente. Catálogos exportados da fonte central, sem alterar `/rankativo`, ranking global, plano privado gratuito, Pix manual, economia, pets ou serviços ativos. O segundo número da Sentinela permanece uma etapa futura separada. Testes isolados de banco, cobertura do roteador, API, concorrência, configuração e navegador. Nenhuma comunicação real de WhatsApp, push, implantação ou reinício.
