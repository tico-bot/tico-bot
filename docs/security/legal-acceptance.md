# Aceite versionado de documentos — Lote 5

## Situação atual

A versão **1.0** foi aprovada pelo responsável em 28/12/2026 e está configurada como ativa no código, com arquivo e hash verificáveis. A API principal do bot permanece desligada no Render por decisão expressa de Felipe; a obrigatoriedade de aceite no servidor só será operacional quando a versão atualizada do bot estiver em execução. A aprovação editorial não equivale a uma declaração de conformidade legal integral.

## Contrato único

O módulo `src/config/tico-legal.js` no bot é a referência portátil do contrato. As cópias de compatibilidade do site (`apps/api/src/config/tico-legal.js`) e media API (`src/site-api/config/tico-legal.js`) devem permanecer idênticas. Cada edição exige sincronização e conferência de hash nos três repositórios. O cliente consulta `GET /api/legal/documents`, sem cache, e recusa versões divergentes das que estão exibidas no formulário.

Na versão ativa, o servidor exige aceite explícito de Termos e Diretrizes, ciência de Privacidade, Cookies e Segurança, e concordância adicional com política de assinaturas para pedidos web. Não interpreta ciência da política como consentimento de dados opcionais. Sem versão válida e escolhas booleanas expressas, rejeita a solicitação antes de consumir OTP ou criar cobrança. A data é atribuída pelo servidor.

- Cadastro: recibo anexado atomicamente na mesma atualização que cria as credenciais, preservando histórico. Vinculado ao ID canônico já resolvido pelo fluxo de OTP. Sem IP adicional, senha, OTP ou user-agent no recibo.
- Conta existente: consulta e aceite explícito no perfil, via sessão comum; idempotência por conta/versão; não bloqueia solicitações de direitos, encerramento de cadastro ou suporte.
- Contratação, renovação e transferência web: recibo da versão e documentos gravado atomicamente no pedido, sem alterar valor, regras ou confirmação do Pix. Pedidos existentes podem ser consultados, informados e cancelados sem novo aceite.
- Recibos privados, excluídos das projeções padrão dos modelos; consulta de conta autenticada limitada à própria identidade. Não preencher aceites para usuários existentes por inferência.
- Contratação pelo WhatsApp permanece no fluxo atual; eventual confirmação comercial nesse canal necessita de passo explícito próprio, sem exigir conta web nem cobrar uso privado.

## Checklist de publicação (Lote 6)

1. Finalizar e revisar os seis textos; atribuir versão inédita e data de vigência. Arquivar cópia imutável dos documentos exatamente como aprovados, com hashes e data, antes de liberar.
2. Atualizar simultaneamente a versão/estado do contrato nos três repositórios, os documentos e metadados de versão/estado dos formulários. Retirar sinalização de minuta e noindex somente após aprovação expressa.
3. Validar que o site publicado oferece os documentos exatamente correspondentes à versão retornada pela API; fazer release coordenado para não bloquear usuários por divergência. Sem alteração de versão sem mudar os textos efetivamente apresentados; nunca reutilizar versão publicada para texto diferente.
4. Testar cadastro, reaceite, consulta de direitos, contratação/renovação/transferência e falhas de conexão com fixtures, sem dados reais. Definir retenção dos recibos e seu tratamento em exclusão conforme obrigação legal e defesa de direitos.
5. Publicar apenas após autorização do responsável; manter política de rollback sem reconstruir ou alterar histórico de aceites.
