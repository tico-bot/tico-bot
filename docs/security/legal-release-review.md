# Revisão final de privacidade e publicação — 28/12/2026

## Estado da entrega

**Código e interface em revisão local. Nenhum documento vigente.** Projeto pessoal, sem formalização empresarial segundo o responsável pelo projeto. Canal público informado: ticobot63@gmail.com. Felipe Santos declarou ser o responsável pelo projeto; identificação civil e dados exigíveis ainda precisam ser validados. Não presumir que a natureza pessoal exclui regras de privacidade ou consumidor quando há oferta remunerada. Não inserir CPF ou endereço residencial em repositório público sem avaliação jurídica e autorização explícita.

## Validação técnica

- Central Jurídica com seis documentos públicos quando aprovados; minutas sinalizadas e sem indexação.
- Cadastro e pedidos web: aceite exclusivamente de release ativa, duas escolhas separadas (termos/diretrizes e ciência das políticas), confirmação comercial adicional no pedido. Nenhuma escolha pré-marcada ou consentimento genérico.
- Impressão digital SHA-256 de todo o conjunto documental: calculada dos arquivos canônicos e cópias estáticas de arquivo; cliente e servidor precisam concordar com versão e hash. Aceites vinculados à identidade autenticada, data do servidor e documento aceito. Nenhum aceite inferido ou retroativo.
- Arquivos locais 0.1, 0.2 e 0.3 não será incluído na distribuição pública. Build Vercel e publicação GitHub Pages bloqueiam uma minuta; testes continuam disponíveis em build local.
- Usuário pode baixar resumo do pedido e, se houver recibo versionado, as cópias arquivadas. Resumo não é comprovante de pagamento e não exibe chave Pix, convite ou identificadores internos.
- Direitos de privacidade sem plano pago; exportação resumida e protocolos, inclusive no bot privado. Exclusão integral não automática.
- Formatação do telefone mantém a preferência padrão existente. PPP impede habilitar telefone por menores declarados, mas autodeclaração não é aferição confiável. Nenhuma promessa de que as proteções de menores já estão completas.

## Pendências obrigatórias de decisão/validação

| Frente | Ponto pendente | Responsável |
| --- | --- | --- |
| Identificação | Confirmar responsável legal, capacidade/representação e dados oficiais aplicáveis; confirmar forma segura de prestar informações de contato e identificação. | Responsável + orientação jurídica |
| Atendimento | Configurar identidade do único admin proprietário no `TICO_SUPPORT_OWNER_JID` usando vínculos centrais verificados. Testar protocolo de privacidade e resposta de ponta a ponta. Confirmar monitoramento de ticobot63@gmail.com. | Responsável + dev |
| Consumidor | Definir prazo real de conferência Pix, ativação, cancelamento, estorno e atendimento. O Decreto 7.962/2013 exige identificação clara, confirmação e conservação do contrato; resposta a demandas de consumo em até cinco dias. O CDC prevê arrependimento nos casos do art. 49. Não alterar preço ou automatizar confirmação do Pix. | Responsável + orientação jurídica |
| Direitos de dados | LGPD art. 19: prever resposta simplificada imediata ou declaração completa em até 15 dias, conforme hipótese e regulação. Verificar acesso sem custo, correção e exclusão proporcional; não confundir recibo de exclusão de credenciais com apagamento geral. | Responsável + dev |
| Retenção | Validar tabela de conservação abaixo, limites para recibos, pagamento, moderação, suporte e backups. Determinar aplicabilidade do Marco Civil e obrigações de registros sem confundi-las com o log do bot. | Orientação jurídica + dev |
| Provedores | Confirmar operadores ativos, finalidades, contratos, países de armazenamento, mecanismos de transferência, analytics/cookies reais em produção. | Responsável + dev |
| Menores e jogos | Avaliar PPP, perfis/telefones, perguntas anônimas, jogos de sorte, caixa de recompensas e supervisão. Não tratar autodeclaração como prova nem coletar RG/CPF sem justificativa. O guia ANPD de dezembro de 2026 anuncia adaptação até 17/03/2027, quando aplicável; demais obrigações já devem ser avaliadas. | Responsável + orientação jurídica + dev |
| Incidentes | Definir responsável e procedimento de contenção, análise, comunicação de incidente quando aplicável, registros e canais de denúncia. | Responsável + dev |

### Inventário inicial de prazos (configuração auditada, não política jurídica definitiva)

| Dados | Critério técnico atual | Próximo passo |
| --- | --- | --- |
| OTP | Validade de 10 minutos | Verificar expiração física e invalidar código usado. |
| JWT | Sessão comum 24h, administrativa 1h | Não confundir validade de token com descarte de dados. |
| Stories/notas | Visibilidade 24h | Testar remoção posterior de mídia/referências. |
| Visitas | Janela de 10 dias | Verificar limpeza e exclusão pelo titular. |
| Registros de jogos temporários | TTL 7 dias em modelos específicos | Diferenciar dados temporários e históricos. |
| Logs operacionais | TTL 30 dias em modelo do bot | Separar eventual registro de acesso legalmente exigido. |
| Transmissões | TTL 90 dias em modelo correspondente | Revisar finalidade e dados contidos. |
| Cadastro, recibos, moderação, suporte, cobranças, backups | Sem prazo geral definitivo confirmado | Definir prazo/justificativa por categoria; reter apenas o necessário, excluir/anonimizar após finalidade e controlar restauração. |

## Processo de release

1. Preencher dados e corrigir as seis minutas com orientação jurídica, mecanismos reais e escopo aprovado. Versão nova; nunca reutilizar uma versão publicada para texto diferente.
2. Identificar bloco `data-legal-provider` de todas as páginas como verificado somente após confirmação, atualizar metadados de status e data. Gerar arquivo local com `npm run legal:archive`; incorporar `documentSetHash` ao contrato portátil e sincronizar nos três repositórios. Inserir o hash no cadastro/checkout/assinaturas/perfil e revisar os textos das caixas. Preservar versões anteriores; o build verifica o conjunto ativo.
3. Executar os testes do site, API, bot e media API, verificar que o build público só passa com arquivo e hash válidos. Validar rollback e disponibilidade da API central; não registrar aceite contra um documento de outra versão.
4. Obter autorização expressa de publicação e coordenar deploy das APIs/site. Verificar endpoint de manifesto, URLs, emissão de protocolo, download do pedido e dados de sessão em ambiente isolado. Nenhuma movimentação financeira real.
5. Acompanhar CI e deploy; qualquer migração destrutiva de dados exige autorização separada. Não reativar fluxos de risco antes de avaliar requisitos aplicáveis.

## Referências oficiais verificadas

- LGPD (arts. 4, 9, 14, 18–19, 37, 46 e 48): https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm
- Direitos dos titulares: https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados/direito-dos-titulares
- Comércio eletrônico, Decreto 7.962/2013: https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2013/decreto/d7962.htm
- Código de Defesa do Consumidor, art. 49: https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm
- Marco Civil da Internet: https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2014/lei/l12965.htm
- ECA Digital: https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15211.htm
- Guia e cronograma ANPD: https://www.gov.br/anpd/pt-br/assuntos/noticias/anpd-publica-guia-sobre-mecanismos-de-afericao-de-idade-e-estende-prazo-para-plataformas-se-adaptarem-a-implantacao-dessas-solucoes
- Cookies e armazenamento: https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia_orientativo_cookies_e_protecao_de_dados_pessoais
- Incidentes: https://www.gov.br/anpd/pt-br/anpd/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis

Este checklist é documentação técnica e de preparação, não parecer jurídico nem declaração de conformidade.

## Atualização posterior à revisão

Em 28/12/2026 o responsável autorizou a ativação da versão 1.0 e a publicação do site. Os textos foram ajustados para descrever controles efetivamente existentes, sem presumir aferição etária universal ou prazos de descarte não implementados. As demais recomendações jurídicas e operacionais continuam registradas acima. O responsável solicitou manter o bot principal desligado no Render; não alterar seu estado até nova autorização.
