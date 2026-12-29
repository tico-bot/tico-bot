# Lote 7 — Mercado, trocas e doações de criaturas

## Auditoria e arquitetura
O Codex implementou o núcleo do comércio. A retomada pelo Zé Felipe auditou os arquivos e completou a validação, preservando todos os lotes anteriores.

- CreatureTrade persiste ofertas SALE, GIFT e SWAP, código único, recibo da mensagem, vencimento, estado e snapshots.
- comercio.js reutiliza o contexto de identidade verificada, CarteiraGrupo, resolverCarteiraCompra, transferirGold (sessão externa estrita), executarTransacao, filtros e formatadores centrais.
- propriedade.js compartilha um bloqueio transacional na própria Creature, por ownerKey/groupId/creatureId/commerceReservation, com revisão de propriedade. Treino, combate, expedição e reserva do ledger devem respeitar esse bloqueio.
- O anúncio retém a criatura até liquidação, cancelamento ou vencimento. Expiração preguiçosa também libera a criatura ao iniciar outra atividade, sem exigir visita ao mercado.
- A liquidação de venda ou troca verifica os snapshots de ambas as criaturas contra progressionRevision; dados alterados exigem cancelamento e nova oferta. As duas transferências, débito, crédito, desvinculação de equipe e registro persistente são atômicos.
- Transferência mantém creatureId, XP, nível, espécie, evolução, técnicas, atributos, vínculo e histórico; revoga tutores/convites e a prévia de evolução anterior, remove a referência da equipe e do companheiro. Não equipa automaticamente o novo proprietário.
- A venda movimenta apenas Prata já existente, sem emissão, Pix ou compra em dinheiro. Doações e trocas não movimentam saldo. Mongo standalone não permite comércio e operações que dependam de reserva transacional.

## Comandos e limites
- /mercadocriaturas [busca] [min=] [max=] [nivel=] [raridade=] [pagina=]
- /anunciarcriatura <número> <preço>
- /comprarcriatura <código>
- /meusanuncioscriatura
- /ofertacriatura <código>
- /cancelaranunciocriatura <código>
- /doarcriatura <número> @membro
- /aceitardoacaocriatura <código> e /recusardoacaocriatura <código>
- /proportrocacriatura <seu número> <número desejado> @membro
- /aceitartrocacriatura <código> e /recusartrocacriatura <código>

Até cinco ofertas abertas por jogador/grupo; preço inteiro de 1 a 1.000.000 Prata; anúncios de venda duram 48 horas, convites 24 horas. Valores iniciais para balanceamento posterior. A navegação está em /menucriaturas comercio. O comando /trocarcriatura de batalha permanece inalterado.

## Segurança e rollout
- TICO_CREATURES_COMMERCE_ENABLED e TICO_CREATURES_COMMERCE_GROUPS, além da configuração ticoCriaturasAtivo e botAtivo. Desativado por padrão.
- Destinatário verificado no grupo; não permite auto-negócio, aliases conflitantes ou carteira ambígua. Consentimento explícito nas trocas e doações.
- Bloqueia criaturas com treino, expedição, batalha, recompensa pendente ou reserva incompatível.
- Replays e concorrência não duplicam saldos, transferHistory ou propriedade. Transações são obrigatórias.
- Nenhum dado real, configuração de produção, push ou deploy foi alterado. A migração de Pets continua reservada ao Lote 9.

## Validação
Testes focados e suite geral do bot, integração MongoDB replica set isolado e cenário standalone separado, incluindo disputa por compra, rollback, consentimento, PN/LID, expiração, alteração de snapshot, histórico, equipes, tutoria e recompensa pendente. Catálogo do site regenerado e validação do site/API.

Próximo: Lote 8 — ligas, temporadas e progressão social, após aprovação de Felipe.

A integração standalone foi adicionada ao runner com sua variável dedicada TICO_CREATURES_STANDALONE_TEST_URI. Sem essa variável, a suíte unitária não conecta a nenhuma instância de integração. Foram conferidas instâncias de teste do Codex (replica set 27181, standalone 27182), bancos de teste novos e vazios, remoção dos bancos descartáveis e encerramento apenas dessas duas instâncias; logs temporários preservados.

Resultado final: 3.188 testes do bot, 43 de integração no replica set, 1 no standalone e 513 do site/API; todos aprovados. Testes focados finais: 254. Catálogo sincronizado, integridade e diff verificados, sem publicação.
