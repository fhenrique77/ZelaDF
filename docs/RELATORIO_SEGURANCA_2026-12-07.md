# Auditoria de segurança — ZelaDF — 2026-12-07

Resumo público da auditoria não destrutiva solicitada pelo proprietário em 7 de dezembro de 2026. O objetivo é registrar evidências, limitações e acompanhamento das correções, sem publicar dados de usuários, credenciais, payloads de teste ou detalhes operacionais desnecessários de achados ainda abertos.

## Escopo e método

- Revisão do código na base `ec51092`, incluindo frontend, API, migrations, configuração de publicação e documentação de privacidade.
- Verificação no navegador em 07/12/2026 com conta e conteúdo de teste próprios. Segundo o registro da auditoria original, o conteúdo foi excluído, o perfil restaurado e a sessão encerrada.
- Revisão posterior dos PRs, dos resultados do CI e do estado do Supabase por consultas administrativas somente leitura, além de uma implantação específica em staging e um ensaio SQL revertido.
- Os resultados da auditoria original são históricos; não equivalem a uma nova execução dos testes de navegador.

## Achados e acompanhamento

A severidade abaixo reflete a triagem inicial, não uma comprovação de exploração.

| # | Severidade inicial | Área de melhoria | Acompanhamento |
|---|---|---|---|
| 1 | Alta (condicional) | Alinhamento do schema e das políticas entre ambientes | #44 |
| 2 | Alta | Operação de exclusão de conta e atendimento ao titular | #44, #16 |
| 3 | Média | Minimização de dados de localização | #41 fechado sem merge; acompanhamento #48 |
| 4 | Média | Verificação de titularidade no cadastro | #45 |
| 5 | Média | Política de senha e controles contra abuso de autenticação | #40 integrado; #45 aberto |
| 6 | Média | Controles contra abuso de votos e requisições | #47 |
| 7 | Média | Sanitização de metadados de imagens | #46 |
| 8 | Média (condicional) | Privacidade dos arquivos de foto entre ambientes | #44 |
| 9 | Baixa | Uniformidade das respostas de cadastro | #40 integrado; validação de servidor #45 |
| 10 | Baixa | Revisão de headers e origens permitidas | #39 fechado sem merge |
| 11 | Baixa | Defesa em profundidade de eventos de notificação | #42 integrado e validado em staging |
| 12 | Baixa | Validação de propriedade das fotos | #43 fechado sem merge |
| 13 | Baixa | Validação do nome de perfil | #43 fechado sem merge |
| 14 | Baixa | Restrições de identificadores de API e gestão de credenciais | #48 |
| 15 | Baixa | Minimização de identificadores correlacionáveis | #48 |
| 16 | Baixa | Retenção, verificação e observabilidade da exclusão | #48, #16 |
| 17 | Baixa | Escopo geográfico, visibilidade de moderação e recuperação de conta | #48, #45 |

## Resultados da verificação original no navegador

- **Headers:** os principais headers de segurança e o redirecionamento HTTPS foram observados no host testado. Isso não demonstra equivalência entre host web, API e demais ambientes.
- **XSS e injeção SQL:** não houve execução de conteúdo injetado ou evidência de injeção nos casos ensaiados. A revisão encontrou escape de strings e consultas parametrizadas; não constitui garantia de ausência de vulnerabilidades.
- **Autenticação:** o ensaio limitado com credenciais incorretas não observou desafio adicional ou bloqueio perceptível. Isso não demonstra ausência de rate limiting nem resistência a força bruta; os controles de servidor precisam ser verificados na #45.
- **Coordenadas:** os casos de latitude e longitude fora da faixa válida foram rejeitados.
- **Autorização:** edição e exclusão do próprio aviso funcionaram. Não houve teste negativo entre duas contas independentes nessa rodada; não é possível concluir ausência de IDOR a partir desse ensaio.
- **Privacidade:** a identidade pública apresentada é “Cidadão”, mas isso não garante anonimato irreversível. Há riscos de correlação e exposição de informações no conteúdo e nos metadados.
- **Credenciais:** não foi realizada auditoria integral do histórico Git, dos provedores ou da rotação de chaves. A revisão não certifica ausência de segredos históricos ou em infraestrutura.

## Revisão e acompanhamento em 07/12/2026

- PRs #40 e #42 integrados à main, que avançou para `e510e66`. O primeiro melhora a senha mínima e a mensagem de cadastro no cliente; não substitui controles de Auth no servidor.
- PRs #39, #41 e #43 fechados sem merge, respectivamente por risco de compatibilidade das origens, proteção de localização insuficiente na fronteira de dados e incompatibilidade do contrato de propriedade de fotos. Permanecem pendências, não correções publicadas.
- Consultas administrativas confirmaram RLS habilitado nas tabelas de avisos e votos em produção e staging. Habilitar RLS não comprova que todas as políticas, grants e caminhos de acesso estejam corretos.
- A comparação de metadados confirmou divergências de schema e privacidade entre ambientes. A reconciliação e os testes de autorização da #44 seguem pendentes. Não foi executado push geral de migrations nem alteração no banco de produção.
- A migration do #42 foi aplicada em staging e a verificação posterior confirmou RLS ativo e ausência de acesso direto pelos papéis cliente. O registro administrativo da migration recebeu uma versão gerada pelo provedor, distinta da versão do arquivo Git; não representa reconciliação do histórico completo.
- Um protótipo SQL de quota de alterações de voto por conta foi ensaiado em staging com rollback. Os casos de limite, idempotência, contador, isolamento e expiração passaram. Não foi versionado nem implantado permanentemente; a #47 segue aberta, inclusive quanto ao limite geral da API e à concorrência.
- Os jobs web e database do CI do commit `e510e66` e da versão inicial deste PR passaram. A execução original relatou 299 testes frontend aprovados e uma falha; são execuções distintas.
- A publicação web da versão `e510e66` foi solicitada à Vercel. O estado da publicação deve ser consultado no painel do provedor; solicitação de build não equivale à confirmação de produção. O PR documental não altera o código executável nem os contratos da aplicação.

## Limitações e critérios de encerramento

Não foram realizados nesta revisão testes completos de carga, concorrência, isolamento entre contas no navegador, auditoria integral de credenciais ou verificação exaustiva de configuração Auth. A configuração dos provedores, a reconciliação do histórico de migrations e a restauração integral de backup permanecem critérios de validação da promoção de banco de produção, conforme [operação do Supabase](../supabase/README.md) e [backend de produção](BACKEND_PRODUCAO.md).

Os prazos de retenção, o responsável pelo tratamento e o canal operacional devem ser definidos e verificados antes de encerrar as pendências de privacidade, conforme [PRIVACY.md](../PRIVACY.md). Nenhuma retenção fixa de cinco anos foi comprovada.

O encerramento de cada issue exige evidência da correção no ambiente pertinente. Este resumo não certifica segurança integral nem encerra os achados.
