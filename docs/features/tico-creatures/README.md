# Tico Creatures — Planeamento

Este diretório reúne a especificação de design do RPG Tico Creatures e o registo da implementação técnica por lotes. Os documentos de design continuam sujeitos a validação; o progresso do código não transforma automaticamente propostas em cânone.

## Progresso geral

**Planeamento: 8 de 8 etapas documentadas — 100%.**  
**Implementação local: 8 de 8 lotes técnicos concluídos — Lotes A–H (100%).**

A implementação local cobre catálogo, progressão, modelos, consultas, encontros, captura, treino, XP, equipa, técnicas, batalhas PvP e preparação operacional do piloto. A primeira fatia de integração foi testada numa instância MongoDB 9.0.8 isolada, com criação real de índices e 7/7 cenários aprovados. A instância de serviço do bot não foi usada. Na verificação local de 16/12/2026, exploração, progressão, equipa e batalha estavam desligadas e sem grupos configurados. Não houve ligação à base de produção, piloto, reinício ou publicação.

| Etapa | Documento | Estado |
|---|---|---|
| 0. Acervo Clássico | [00 — Acervo Clássico e assets](00-acervo-classico-e-assets.md) | Inventário verificado: 11 definições ativas, 17 imagens, 6 assets sem definição |
| 1. Fundamentação do universo | [01 — Fundamentação do universo](01-fundamentacao-do-universo.md) | Proposta 0.1; base definida, aguarda validação |
| 2. Catálogo de criaturas | [02 — Catálogo inicial de criaturas](02-catalogo-inicial-de-criaturas.md) | Proposta 0.1; 12 espécies candidatas, aguarda validação |
| 3. Captura e exploração | [03 — Captura e Exploração](03-captura-e-exploracao.md) | Lote D implementado localmente; scheduler e esferas especiais pendentes |
| 4. Coleção e desenvolvimento | [04 — Coleção e Desenvolvimento](04-colecao-e-desenvolvimento.md) | Lotes E–F implementam treino, XP, pontos, equipa, companheiro e gestão inicial de técnicas; transformações pendentes |
| 5. Combate | [05 — Sistema de Combate](05-sistema-de-combate.md) | Lote G implementa localmente PvP persistente; balanceamento e recompensas continuam sujeitos a validação |
| 6. Progressão e recompensas | [06 — Progressão e Recompensas](06-progressao-e-recompensas.md) | Lote E cobre apenas progressão da criatura; XP do Explorador, missões e economia pendentes |
| 7. Arquitetura e interface | [07 — Arquitetura e Interface](07-arquitetura-e-interface.md) | Modelos, módulos, fluxos, permissões e estilo Tico documentados |
| 8. Testes e implantação | [08 — Testes e Implantação](08-testes-e-implantacao.md), [09 — Piloto, Monitorização e Expansão](09-piloto-monitorizacao-e-expansao.md) e [10 — Integração Isolada](10-integracao-isolada.md) | Lotes A–H concluídos; primeira integração MongoDB isolada aprovada; piloto real não iniciado |

## Regras de governança

- Documentos em estado de proposta não são cânone final até serem validados.
- Aprovar regras de design não autoriza automaticamente alterações no código ou na base de dados.
- Os dados e os itens do Tico Pets legado devem ser preservados durante o planeamento e qualquer migração futura.
- Nomes, IDs de espécies, técnicas e contratos técnicos só devem ser congelados quando aprovados.
- Uma alteração numa regra fundamental exige rever os documentos e decisões que dependem dela.
- Valores numéricos de raridade, atributos, probabilidades, dano, XP, recompensas e limites são hipóteses até serem simulados e aprovados.
- O Acervo Clássico e Tico Creatures são catálogos distintos. Imagens sem definição ativa não se tornam personagens capturáveis automaticamente.
- O Tico Pets legado e Tico Creatures devem coexistir com compatibilidade explícita durante a migração.
- As novas operações de captura, crescimento, treino, transformação, equipa, combate e recompensas devem ser idempotentes e seguras contra concorrência.
- Percentagens medem lotes técnicos concluídos localmente; não representam activação, integração de produção ou lançamento.

## Próxima etapa de execução

Os dez lotes técnicos da evolução 2.0 estão concluídos localmente. O motor foi balanceado, a integração replica set e o reinício isolado foram validados e a telemetria agregada foi preparada. O lançamento requer autorização, backup e restauração reais, configuração do acervo verificado e piloto opt-in. Nenhuma funcionalidade foi ativada em produção.

## Evolução 2.0

[Lote 1 — Fundação e estabilidade](11-lote1-fundacao-v2.md): reforço de identidade, ativação, recuperação e validação isolada. Não autoriza piloto ou lançamento.

[Lote 2 — Catálogo e experiência inicial](12-lote2-catalogo-experiencia.md): ilustrações originais, menu e consultas pelo WhatsApp.

[Lote 3 — Exploração e captura](13-lote3-exploracao-captura.md): regiões, encontros, esferas e incubação.

[Lote 4 — Cuidados e evolução](14-lote4-cuidados-evolucao.md): tutoria, bem-estar, formas, treino e técnicas.

[Lote 5 — Batalhas e chefões cooperativos](15-lote5-batalhas-chefoes.md): duelos, PvE, duplas, recuperação e recompensas limitadas.

[Lote 6 — Economia, itens e expedições](16-lote6-economia-itens-expedicoes.md): carteira central, inventário persistente, loja e missões pessoais.

[Lote 7 — Mercado, trocas e doações](17-lote7-mercado-trocas-doacoes.md): transações estritas, consentimento, propriedade e proteção de reservas.

[Lote 8 — Ligas, temporadas e progressão social](18-lote8-ligas-temporadas.md): participantes voluntários, pontuação autoritativa, pódio congelado e títulos cosméticos.

[Lote 9 — Migração e acervo histórico](19-lote9-migracao-pets.md): retirada controlada do sistema antigo, snapshots verificáveis e compatibilidade temporária. A ativação real depende do Lote 10 e da aprovação de lançamento.

[Lote 10 — Validação final e lançamento](20-lote10-validacao-lancamento.md): simulação, ajustes de balanceamento, métricas, migração controlada e plano de lançamento.
