# Plano de defesa em profundidade (12/12/2026)

Escopo: planos gratuitos existentes; sem proxy Cloudflare, serviços pagos ou alterações no banco de produção sem o portão de backup/restauração e reconciliação descrito em `supabase/README.md`. Um commit por mudança independente, com teste antes da promoção.

| Ordem | Entrega | Critério de conclusão |
| --- | --- | --- |
| 1 | Firewall Vercel | Regras gratuitas ativas, smoke de rotas normais e bloqueios, configuração revisada |
| 2 | Quota de votos | Limite transacional por conta na RPC, idempotência, isolamento, expiração, rollback e pgTAP |
| 3 | Rate limiting FastAPI | Limite compartilhado entre instâncias, 429, IP confiável/conta, sem serviço pago |
| 4 | Validação de requisições | Contratos, limites, métodos e erros coerentes, sem confiar apenas no cliente |
| 5 | Fotos | Sanitização antes da exposição, compatibilidade de Storage e caminhos antigos |
| 6 | Turnstile opcional | Integração desabilitada por padrão, CSP e tokens; ativação depende de conta Cloudflare e configuração Auth |
| 7 | Release | CI, testes em staging, smoke e promoção somente de mudanças validadas |

## Etapa 1 — registro operacional

Confirmado pelo provedor em 12/12/2026: o firewall está ativo nos três projetos Vercel (web, API produção e API staging). Uma segunda regra personalizada de negação para métodos de túnel/trace não utilizados foi aplicada primeiro em staging e depois em produção. As regras anteriores foram preservadas. Métodos utilizados pela aplicação e preflight CORS não foram restringidos. Dois dos três slots de regras Hobby são utilizados por projeto; não foi habilitado rate limiting tarifável nem conjunto gerenciado pago.

Smoke GET após a alteração: home web e readiness de ambas as APIs retornaram 200; a regra anterior de rotas alheias ao produto retornou 403 em web/API de produção, com confirmação de mitigação pela Vercel. Configuração ativa da nova regra retornou válida nos três projetos; testes HTTP com métodos não GET ainda não executados por limitação do cliente de teste disponível. Não equivale a validação de todos os fluxos web/Android.

Rollback: remover apenas a segunda regra no painel Firewall do projeto pertinente, preservando a regra anterior e a proteção padrão. Não há alteração de código ou novo deploy necessário para a configuração de borda.

Referências: [Vercel custom rules](https://vercel.com/docs/vercel-firewall/vercel-waf/custom-rules), [uso e preços](https://vercel.com/docs/vercel-firewall/vercel-waf/usage-and-pricing).

A etapa 2 deve preservar o contrato `set_report_vote`, as travas de exclusão de conta e a contagem canônica. Não encerrar #47 até validar concorrência e proteção geral da API no ambiente pertinente.


## Etapa 2 — quota de votos

Migration e contratos versionados; ensaio SQL com rollback aprovado. Limite inicial de 60 mudanças reais por conta/hora; repetições idempotentes não consomem quota. A restrição também alcança a retirada do voto após esgotamento. Preserva contador canônico e autorização do banco. Não implantada permanentemente; testar concorrência e CI antes da promoção. A tabela privada retém apenas identidade e horário; os eventos expirados são removidos na próxima mudança da conta ou em cascade na exclusão Auth. Planejar limpeza de contas inativas.


## Etapa 3 — rate limiting distribuído

CI da etapa 2 aprovado. Implementação da etapa 3 preparada na mesma branch, em commit independente. PostgreSQL compartilha contadores por IP e conta; limite fixo, HMAC, privilégio restrito, 429 e Retry-After. A flag permanece desligada, credenciais não provisionadas. Ensaio SQL em staging com rollback; CI e concorrência real ainda pendentes. Não usar a chave service_role nem ativar a flag em produção até validar a conexão e os portões do banco.


## Etapa 4 — validação de requisições

CI da etapa 3 aprovado nos workflows web/database e backend do commit 47cf8dd. Nova barreira ASGI no FastAPI lê até 64 KiB, valida comprimento e tipo de corpo, preserva CORS/ID de requisição e bloqueia payload em rotas que não aceitam corpo. Limite de query em bytes, Authorization sem duplicidade/controles e coordenadas numéricas estritas. Contratos e testes de regressão versionados. CI da etapa 4 e smoke hospedado pendentes; sem alteração de banco ou deploy. Upload direto ao Storage não passa pela API; etapa 5 deve contemplar esse caminho.


## Etapa 5 — sanitização de imagens

CI da etapa 4 aprovado (40da107). Endpoint autenticado de recodificação em memória, JPEG limpo, limite 4 MiB/25 MP, role de atestação restrito, proteção de associação/download e integração opcional web/Android. Contrato SQL com rollback em staging aprovado. Flags/gate desligados; migração não implantada. Upload direto ainda pode manter bytes privados sem atestação, mas não deve ser publicável quando gate ligado. Validar Storage real e legado antes de ativar; #46 permanece aberta. Sem uso de service_role na API.


## Etapa 6 — Turnstile opcional

CI da etapa 5 aprovado. Implementação de widget explícito sem dependência nova, token encaminhado ao Supabase Auth, renovação e falhas sem fallback, CSP restrita à origem oficial. Flag desligada. Ver `docs/TURNSTILE_ROLLOUT.md`. Não habilitar Auth antes de validação real e distribuição coordenada web/Android. #45 continua aberta; CAPTCHA não resolve sozinho SMS, recuperação, rate limits e enumeração.


## Etapa 7 — release e validação operacional

PR #58 integrado preservando oito commits, main 245489b com ambos workflows aprovados. Vercel web e APIs READY; três migrations aplicadas somente em staging, contratos pós-instalação aprovados. Concorrência SQL real aprovada em sessões distintas, sem fixtures residuais. Rotina de retenção bounded ensaiada e Cron ativo somente em staging a cada 15 minutos; execução automática de teste confirmada. Próximo passo: credenciais restritas e HTTP real. Detalhes e portões em [OPERACAO_SEGURANCA.md](OPERACAO_SEGURANCA.md). Produção Supabase preservada e flags desligadas; não declarar as proteções de banco operacionais em produção.
