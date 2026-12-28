# Lote 9 · Mídia e quiz

## Auditoria

| Área | Implementação existente e decisão |
|---|---|
| Figurinhas e GIFs | O despacho em tico-router, os handlers figurinha, gif e audio-sticker e os serviços stickers, video-policy, sound-sticker, audio-metadata e sticker-metadata já tratavam formatos, compressão, duração e autoria. As conversões continuam nesses pontos. O novo módulo whatsapp-media trata o download limitado e a capacidade de conversão, que ficavam dispersos. |
| Imagens e efeitos | A remoção de fundo existente continua em imagem.js e background-removal.js. Os fluxos de efeitos, texto, rename e roubarfig conservam seus conversores. |
| Catálogos | O pacote StickerPack é privado por grupo. A biblioteca local de mídia sonora, seus caches e a pesquisa externa atendem outros casos. A busca do grupo usa o modelo StickerPack existente. |
| Engajamento | O quiz já possui bancos temáticos, desafios voluntários, bônus e uma temporada diária por grupo. O agendador existente e o ExtraState mantêm horário e resultado. Sorteios imediatos, minijogos, charadas, missões e atividade semanal são fluxos distintos. Este lote prioriza o quiz diário. |
| Economia | CarteiraGrupo continua sendo a carteira de Prata. As regras de XP, nível, transferências, missões e cobrança continuam nos módulos existentes. A alteração de economia se restringe à apuração do quiz. |
| Integração | O site consome o catálogo gerado. A API de mídia não participa dos fluxos novos. A política central de grupos e a verificação de administrador já existente continuam sendo aplicadas pelo roteador e pelo pacote. |

## Mídia e pacote do grupo

- O módulo whatsapp-media usa o stream do Baileys, limita a soma dos bytes, rejeita tamanho declarado acima do limite e propaga um prazo de 30 segundos para a requisição e o stream. Os caminhos integrados aceitam até 64 MiB, reduzidos para 25 MiB nas imagens de figurinhas e 1 MiB ao salvar no pacote.
- Até três downloads e dois trabalhos de conversão pesada usam as vagas locais por processo. A saturação retorna ao usuário uma mensagem para tentar novamente. FFmpeg e FFprobe continuam sujeitos aos timeouts e à limpeza dos handlers. As etapas de criação em dois arquivos mantêm até 64 sessões temporárias e bloqueiam processamento simultâneo da mesma sessão.
- Use `figlista [termo]` para localizar por nome ou categoria e `figenviar <nome>` para enviar. Administradores podem responder a uma figurinha com `figsalvar <nome> [categoria]` e usar `figremover <nome>`. A categoria é opcional e os registros anteriores continuam válidos. A busca e os exemplos usam o prefixo configurado no grupo.
- Visualização única é recusada nos caminhos já protegidos e no salvamento do pacote. Os provedores externos e seus métodos de acesso não foram ampliados.

## Quiz diário

- `rankjogos` mostra até dez participantes do ciclo do grupo. O ranking e a apuração compartilham a ordenação por pontos decrescentes, criação da carteira e identificador. Para um par PN/LID verificado, a carteira com melhor posição representa o jogador. A deduplicação não soma pontos de carteiras duplicadas.
- O evento preserva ID por grupo e data, vencedores e horário reservado. A transição condicional para concluído autoriza somente uma execução a publicar o resultado. Os registros de data nas carteiras impedem crédito repetido ou regressão para apurações mais antigas. O agendador tenta recuperar a apuração dentro da janela diária.
- O grupo recebe um lembrete prévio e um resultado conforme o acesso existente. Grupos com o bot desativado são ignorados. Se a entrega do resultado falhar depois da conclusão, não há uma nova tentativa de anúncio. As carteiras e o evento continuam gravados.
- Perguntas individuais expiram em memória. Uma resposta em outro chat não pode consumir a pergunta ativa. Reiniciar encerra rodadas individuais em andamento. A apuração diária é persistente. O fechamento e a entrada de novos pontos ainda não formam uma transação de grupo, então pontos registrados durante a apuração podem cair no ciclo que está sendo fechado.

## Verificação local

As suítes do bot usam mensagens e mídias de teste. A verificação da Central de Comandos usa o snapshot oficial no navegador local em 390 e 1440 pixels. O catálogo pode ser conferido com `node src/scripts/export-command-catalog.cjs --check ../../Web/Tico-Bot-Site/apps/website/assets/data/command-catalog.json` a partir do bot.
