# Tico Criaturas 2.0 — Lote 1: Fundação e estabilidade

## Decisões
- Reutilização de utils/identity.js, utils/tempo.js, logger e modelos existentes.
- As quatro flags de rollout e respectivas allowlists continuam obrigatórias. Adicionalmente, GrupoConfig.ticoCriaturasAtivo deve ser explicitamente true; botAtivo=false ou falha de consulta bloqueia mutações. Nenhuma configuração real foi alterada.
- Contexto de propriedade, leitura de consultas Mongoose e CAS consolidados em contexto.js; sem novas carteiras ou modelos redundantes.
- O modo estrito opt-in da identidade central utiliza apenas vínculos verificados e recusa aliases contraditórios ou indisponibilidade. Para par confirmado sem cadastro, a chave PN é estável para ambas as entradas. Não renomeia nem migra registros históricos.
- O router reutiliza o contexto da mensagem para consultas e comandos; criação de desafio verifica presença do alvo no grupo e bloqueio.
- Capturas não reutilizam recibo de outro proprietário; mensagens sem ID não geram tentativa aleatória. Se a materialização falhar, o recibo é recuperável.
- XP consulta ledger persistido; não aceita recompensa inexistente nem proprietário/grupo/criatura divergentes, ignora alteração do valor no DTO. Datas seguem tempo.js.

## Validação local
- Testes existentes e novos de ativação, identidade, isolamento, concorrência e recuperação.
- Integração MongoDB 9.0.8 com replica set descartável em loopback na porta 27181, nome tico_creatures_it_rs, banco reservado tico_creatures_it_lote1. A suíte recusa destinos externos; o teste de transação força rollback de duas coleções, além de simular interrupções entre crédito/ledger e captura/materialização.
- Ensaio separado: crédito de 35 XP com ledger pendente, encerramento abrupto apenas da instância descartável, reinício e recuperação sem novo crédito; cópia fria do banco para outro diretório, inicialização da cópia restaurada e verificação do ledger e XP.
- Nenhum MongoDB de serviço consultado ou alterado. Nenhuma sessão WhatsApp ligada, nenhuma migração de Pets, push ou deploy.

## Pendências para lotes seguintes
- Arte/catalogo e balanceamento ainda dependem de aprovação. Ações persistidas, scheduler de encontros, evolução, recompensas adicionais e APIs de comércio serão ampliados nos respectivos lotes.
- Política de convergência de antigos registros PN/LID e migração Pets precisa de simulação e aprovação antes da implantação.
- Ensaio isolado não equivale a backup de produção, replica set distribuído ou piloto WhatsApp. Configuração de grupos, rollout e limites de operação requerem aprovação separada.
