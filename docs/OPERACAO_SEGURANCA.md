# Validação operacional de segurança — 12/12/2026

## Estado da release

Main `245489bcf245e356e85b50b340d10085196d44ce` (PR #58): Application checks 49032336721 e Backend checks 49032336621 aprovados. O frontend e as duas APIs foram publicados na Vercel. Supabase staging recebeu as migrations de quota, rate limiting e atestação; produção preservada. Rate limiting, gate de fotos e Turnstile não ativados. Não confundir código publicado com proteção operacional.

## Concorrência em staging

Fixtures exclusivamente sintéticas, ambiente vazio antes do ensaio. Duas chamadas independentes pela Management API, cada qual com sessão PostgreSQL distinta e retenção da transação por 0,7 s para exercitar a trava:

- Quota de votos: 59 eventos prévios de uma conta; dois avisos distintos, dois votos simultâneos. Um aceito e um PT429; estado final 60 eventos, um voto e soma de confirmações 1. Sessões 30608/30610.
- Rate limiting: bucket de escrita com 29 hits; duas chamadas concorrentes na mesma janela de minuto. Uma retornou 0 (permitida), a outra 2 segundos de Retry-After; hits finais 30, mesma janela. Sessões 30622/30623.
- Fixtures removidas, contagens residuais zeradas. Não equivale a teste de carga, pooler TLS, conexão com login dedicado ou cliente HTTP hospedado.

## Retenção e limpeza

Arquivo `supabase/maintenance/prune_security_counters.sql`: remove eventos de voto estritamente anteriores a 65 minutos e buckets cuja janela começou antes dos três minutos anteriores à janela atual. Margem adicional preserva quota em vigor; lotes independentes limitados a 1000, SKIP LOCKED evita esperar por linhas ocupadas. Nenhuma escrita em Auth, reports, votes ou Storage. Executar administrativamente com statement_timeout de 5s e lock_timeout de 1s. O teste `supabase/maintenance/test_prune_security_counters.sql` exige banco isolado sem contas ou contadores (seed de demonstração permitido) e usa rollback. O job database do CI executa esse teste explicitamente em PostgreSQL local descartável; não acessa ambiente remoto. Ensaio real em staging aprovou 1001 eventos vencidos, dois próximos à janela, três buckets; primeiro lote removeu 1000 eventos, segundo o restante vencido, preservando os válidos. Execução operacional sem fixtures retornou 0/0.

Próximo passo após revisão/CI: instalar pg_cron somente no staging (disponível 1.6.4, não instalado), agendar a consulta revisada a cada 15 min pelo painel Cron com timeouts de sessão, conferir histórico da primeira execução. Sem serviço externo nem mudança de plano. Limitar histórico do job, monitorar duração, tamanho da tabela e eventual backlog; revisar índice global em created_at se necessário. Cadência inicial proposta, não garantia absoluta de retenção sob falhas/volume; não instalar em produção antes dos portões. Para rollback, desativar/remover exclusivamente o job de limpeza, nunca apagar outros jobs ou desinstalar a extensão indiscriminadamente. Até configurar Cron, executar manualmente quando necessário. Não configurar job de keepalive para staging.

## Portões pendentes

- Backup protegido e restauração isolada de banco/Auth/Storage; reconciliar histórico remoto e baseline antes de qualquer migration de produção. Supabase Free requer exportação manual e backup de arquivos em separado; não exportar credenciais/dados reais em chat/Git. Ver docs/BACKEND_PRODUCAO.md.
- Provisionar logins dedicados e segredos HMAC pelo ambiente administrativo protegido, validar TLS/pooler, fazer HTTP 429 real, concorrência e carga representativa.
- Ensaiar Storage real, associação/download, acervo legado e URLs assinadas. Android e Turnstile dependem de validação específica/conta Cloudflare.
- Advisor retornou três categorias: RLS sem policy (pode ser deny-by-default intencional), execução SECURITY DEFINER por anon e authenticated. Revisão de cada RPC necessária, não remover grants indiscriminadamente.
- #44, #45, #46 e #47 continuam abertas; PRs não relacionados fora do escopo.

Referências: https://supabase.com/docs/guides/cron/install ; https://supabase.com/docs/guides/cron/quickstart ; https://supabase.com/docs/guides/platform/backups
