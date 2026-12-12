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

### Agendamento confirmado em staging (12/12/2026)

- CI do PR #63, head `a379f41`, workflow Application checks 49033238365: web e database aprovados, inclusive o teste de retenção.
- Supabase staging `ahtmepecmdpxasbadusm`: extensão pg_cron 1.6.4 instalada por operação administrativa `enable_security_maintenance_cron` (histórico remoto 20261212223534, não promover como migration de aplicação nem repetir db push).
- Job `zeladf-security-counter-retention`, ID 1, ativo, schedule definitivo `*/15 * * * *`, banco postgres, executor administrativo postgres. Executa o SQL versionado em `supabase/maintenance/prune_security_counters.sql` precedido por `SET statement_timeout = '5s'; SET lock_timeout = '1s';`. Sem HTTP, chave ou credencial na definição. As roles anon/authenticated não possuem USAGE no schema cron.
- Ensaio controlado com cadência temporária de 10 s, revertida para 15 min na mesma sessão operacional: primeira execução automática `succeeded` às 19:36:03 BRT, aproximadamente 9 ms. Bucket sintético expirado removido e bucket ativo com 29 hits preservado. Ambos removidos após o ensaio; zero contas, avisos, eventos de voto e buckets restantes. Última consulta: 2 execuções bem-sucedidas e 0 falhas, um único job ativo. O ciclo definitivo de 15 min ainda não foi observado; configuração confirmada.
- Produção confirmada sem pg_cron e sem as novas tabelas de segurança. Nenhum plano pago ou serviço externo contratado.

### Operação e rollback

Consultar `cron.job` e `cron.job_run_details` somente para o job acima. Monitorar duração, tamanho de tabelas, backlog e crescimento do histórico; preparar retenção do próprio histórico do job, sem afetar outros jobs. Cadência de 15 min não é garantia absoluta de retenção sob falha ou volume. A operação pode atrasar se o projeto estiver pausado. Não criar job de keepalive.

Para desativar exclusivamente esse job, executar no projeto de staging identificado:

```sql
SELECT cron.alter_job(
  job_id := (SELECT jobid FROM cron.job WHERE jobname = 'zeladf-security-counter-retention'),
  active := false
);
```

Não desinstalar a extensão indiscriminadamente nem apagar outros jobs. Antes de replicar em produção, cumprir backup/restauração, reconciliação do histórico e validação de privilégios, capacidade e retenção. O executor atual é administrativo; revisar opção de papel de manutenção restrito antes de promoção.

## Portões pendentes

- Backup protegido e restauração isolada de banco/Auth/Storage; reconciliar histórico remoto e baseline antes de qualquer migration de produção. Supabase Free requer exportação manual e backup de arquivos em separado; não exportar credenciais/dados reais em chat/Git. Ver docs/BACKEND_PRODUCAO.md.
- Provisionar logins dedicados e segredos HMAC pelo ambiente administrativo protegido, validar TLS/pooler, fazer HTTP 429 real, concorrência e carga representativa.
- Ensaiar Storage real, associação/download, acervo legado e URLs assinadas. Android e Turnstile dependem de validação específica/conta Cloudflare.
- Advisor retornou três categorias: RLS sem policy (pode ser deny-by-default intencional), execução SECURITY DEFINER por anon e authenticated. Revisão de cada RPC necessária, não remover grants indiscriminadamente.
- #44, #45, #46 e #47 continuam abertas; PRs não relacionados fora do escopo.

Referências: https://supabase.com/docs/guides/cron/install ; https://supabase.com/docs/guides/cron/quickstart ; https://supabase.com/docs/guides/platform/backups


## Logins dedicados preparados

Cron definitivo observado às 19:45 BRT, 3 sucessos/0 falhas. PR #63 integrado. Dois papéis de login desabilitados provisionados em staging, permissões e negações ensaiadas com rollback. Nenhuma senha emitida; falta host exato do transaction pooler e validação TLS. Ver [procedimento](LOGINS_SEGURANCA_STAGING.md). Flags continuam desligadas.
