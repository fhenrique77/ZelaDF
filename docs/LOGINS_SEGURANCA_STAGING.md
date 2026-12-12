# Logins dedicados — staging (12/12/2026)

O PR #63 foi integrado em 3fd02a4; CI do head aa78b91 aprovado. Cron: 3 execuções bem-sucedidas, 0 falhas na consulta; ciclo definitivo observado às 19:45 BRT. Os dois novos logins foram criados somente em staging (operação administrativa prepare_disabled_security_api_logins, histórico 20261212225733), com NOLOGIN, PASSWORD NULL, limite de 4 conexões por papel e sem privilégios administrativos. Herdam exclusivamente o respectivo papel de serviço, sem SET ou ADMIN OPTION nessa associação. O limite 4 é inicial; validar comportamento real do pooler e ajustar por medição, não prometer que ele limita todos os clientes no pooler.

A auditoria de catálogo verificou ausência de acesso direto a tabelas/colunas de aplicação, Auth, Storage e schemas privados relevantes; funções SECURITY DEFINER acessíveis nos schemas auditados: apenas consume para o limiter e attest/has_attestation para o atestador. O ensaio SET LOCAL ROLE verificou consumo, consulta de atestação e negação de acesso cruzado/tabelas; rollback. Não equivale a autenticação real, teste de pooler ou isolamento de todos os objetos de extensões do banco.

## Ativação bloqueada até identificar a conexão real

O conector retornou apenas o host direto do projeto, não o hostname do pooler compartilhado. Não inferir o índice aws-0/aws-1 pela região. Obter o host exato no painel Connect do projeto staging, seção Transaction pooler (porta 6543). O usuário pode informar somente esse hostname não secreto. Não copiar DSN completa, senha, token nem secret para chat.

Provisionar senhas distintas de alta entropia em procedimento administrativo protegido (sem SQL versionado ou logs de credenciais), habilitar LOGIN nos papéis dedicados apenas quando o destino e a configuração estiverem verificados. Usar os nomes de usuário zeladf_api_limiter_login.ahtmepecmdpxasbadusm e zeladf_photo_attester_login.ahtmepecmdpxasbadusm no pooler compartilhado. Configurar TLS verify-full com CA confiável conforme instruções do provedor, e prepare_threshold=None no driver. Não reduzir a validação TLS para contornar erros. Não utilizar postgres/service_role.

No projeto Vercel zeladf-api-staging, configurar API_RATE_LIMIT_DSN e API_RATE_LIMIT_SECRET (segredo HMAC separado, aleatório, mínimo 32 caracteres) e API_PHOTO_ATTEST_DSN como variáveis sensíveis, somente no ambiente de staging desse projeto separado. Não habilitar flags até validar autenticação real e privilégios do login; testar em staging HTTP 429/Retry-After e comportamento 503, capacidade do pooler, latência e Storage. Não tocar nas variáveis de produção. Nenhuma senha criada ou transferida nesta etapa.

Rollback: desligar flags, republicar staging se necessário, desabilitar LOGIN e invalidar senhas dos papéis dedicados por procedimento administrativo; não alterar credenciais gerais do projeto ou roles existentes. Preservar RLS e o Cron. O banco de produção permanece fora do escopo até backup restaurável/reconciliação.

Referência: https://supabase.com/docs/guides/database/connecting-to-postgres
