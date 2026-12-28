# Moderação de mídias sem IA

O Tico aplica regras configuradas por grupo sobre tipos de mensagem, palavras proibidas, links, flood e outras proteções centrais. Essas regras usam os classificadores estruturais de mensagens do WhatsApp, a identidade verificada do participante e a rotina compartilhada de consequências. Não são classificadores semânticos.

O antigo classificador externo de mídias (ensaios de pornografia e violência gráfica) e os respectivos modelos de revisão pendente não tinham chamadas no roteador, nos handlers ou nos serviços ativos. Foram retirados do código, bem como as dependências de provedores de IA sem uso. Esta alteração não modifica registros existentes no MongoDB.

## Limites

Uma foto ou um vídeo não será reconhecido automaticamente pelo seu significado visual. Para verificar o conteúdo em si, a administração do grupo deve revisar a mensagem e, se necessário, usar as ferramentas de exclusão e advertência existentes conforme as permissões. Os filtros Anti-Imagem, Anti-Vídeo, Anti-Figurinha e os demais continuam aplicando seus modos configurados; eles não distinguem mídia ofensiva de mídia permitida pela aparência.

A alteração não adiciona outra integração de IA nem envia mídias de moderação para análise externa.
