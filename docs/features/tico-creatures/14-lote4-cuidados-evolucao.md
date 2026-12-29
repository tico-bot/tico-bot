# Tico Criaturas 2.0 — Lote 4: Cuidados e evolução

## Cuidados
- !cuidarcriatura <número> [alimentar/banhar/brincar/descansar/curar] consulta necessidades ou aplica cuidado gratuito. Cinco ações diárias por criatura, intervalo de 30 minutos por tipo e recibos persistidos; +4 de vínculo apenas para ação útil do proprietário.
- A deterioração reutiliza atualizarNecessidades de Pets com política específica. Máximo de oito blocos de seis horas por cálculo; necessidades nunca abaixo de 35 por ausência, energia recupera passivamente. Não há morte, perda de XP, nível, vínculo ou evolução por ausência.
- !apelidocriatura <número> <nome> personaliza o apelido. Cinco temperamentos atribuídos deterministicamente por ID, sem rerrolagem paga.

## Tutoria consentida
- !tutorcriatura <número> convidar @membro; convite expira em 24h e só o destinatário pode aceitar pelo código.
- Máximo de dois tutores, autorização restrita ao grupo; tutor usa !cuidarcriatura tutor <código> <ação>, não altera propriedade, apelido, treinamento, forma ou vínculo do dono. !tutorcriatura meus, sair <código> e remoção pelo proprietário.
- Identidade e verificação de membro atuais centralizadas com o mesmo helper de batalha.

## Transformação e treino
- 12 formas evolutivas em 11 espécies regulares, incluindo duas opções para Cendril. Umbravox permanece sem transformação. Artes locais com detalhes de forma e identificação correspondente.
- !evoluircriatura <número> lista requisitos; !evoluircriatura <número> <forma> mostra prévia de redistribuição; confirmação explícita por código de 10 minutos. Vínculo, XP, ID, propriedade e orçamento de 200 atributos-base preservados; sem bônus bruto oculto.
- Treino existente registra foco e +2 de vínculo uma única vez no mesmo recibo persistido de XP. Três técnicas universais desbloqueadas nos níveis 10, 25 e 40 (Escudo Sereno, Onda de Impulso, Respiro Vital), com espaços já existentes.
- Fichas, estatísticas e snapshots reutilizam a mesma função de atributos da forma. Menu reorganizado em cinco áreas e catálogo público sincronizado.

## Validação e limites
20 testes de integração em MongoDB replica set descartável: cuidados concorrentes, ausência, tutoria/ revogação, prévia e evolução concorrente, treino e recibos. Nenhum dado real alterado; economia, migração Pets, PvE/chefões e piloto ficam em lotes seguintes. Nenhum push, deploy ou ativação.
