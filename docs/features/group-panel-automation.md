# Painel de grupos — Lote 8

A página privada `grupos.html` usa a API autenticada de grupos. A seção Automações fica disponível para proprietários e administradores verificados, não para moderadores somente leitura. A API reconfirma cargo, grupo, permissões e plano em cada operação. O painel global Admin permanece separado.

- Abertura e fechamento diário: usa os campos existentes de GrupoConfig, o validador de horário e o agendador atual; o fuso é o do Tico. Os horários são salvos juntos, sem acionar imediatamente o WhatsApp.
- Gatilhos: mesma coleção e cache dos comandos, uma única implementação de criação/edição/remoção, 30 por grupo, concorrência otimista.
- Mensagens programadas: delegadas ao serviço VIP Comunidade da própria instância, com identidade PN/LID da metadata e verificação de titularidade. Na instância principal, apenas concessões vitalícias habilitadas. Sem acesso cruzado a instâncias, sem ampliação de plano. A instância dedicada precisa estar operacional para administrar e entregar suas mensagens.
- Membros: silêncio e liberação usam os helpers do bot; limpar advertências usa a mesma operação do comando. A remoção continua exigindo confirmação do WhatsApp. O silêncio manual segue o comportamento preexistente, em memória; não é uma restrição nativa do WhatsApp.
- Boas-vindas, regras, atividade e os filtros existentes continuam centralizados e disponíveis nas suas seções. As ações ficam no histórico de auditoria deste grupo.
