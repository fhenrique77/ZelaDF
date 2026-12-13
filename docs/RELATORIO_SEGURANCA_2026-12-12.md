# Auditoria de segurança — ZelaDF — 2026-12-12

Resumo público da auditoria não destrutiva solicitada pelo proprietário em 12 de dezembro de 2026, no mesmo formato da de [07/12/2026](RELATORIO_SEGURANCA_2026-12-07.md). Registra evidências, limitações e acompanhamento, sem dados de usuários, credenciais ou detalhes operacionais desnecessários de achados ainda abertos.

## Escopo e método

- Revisão do código na base `683e4fb` (PRs #65 e #66 integrados), em quatro frentes: autenticação/Turnstile, fronteira da API/firewall/rate limiting/quota de votos/headers, banco/RLS/RPC/Storage/fotos, e XSS/injeção/segredos/privacidade/exclusão. O código é a fonte de verdade; estado remoto é citado quando documentado no repositório, com data, ou em registro de implantação administrativa vinculado. Os resultados de navegador abaixo são os relatados na auditoria original, não reexecutados durante a revisão deste PR.
- Verificação no navegador em 12/12/2026 (21:15–21:20) com conta e conteúdo de teste próprios, excluídos ao final: headers, XSS armazenado benigno, injeção benigna, cinco senhas incorretas na conta de teste, máscara de celular, estado vazio de autores bloqueados, coordenadas inválidas e controles do próprio aviso.
- Nenhum teste de carga, força bruta além do ensaio limitado na conta de teste, acesso a dados de terceiros ou alteração remota foi realizado nesta auditoria.

## O que mudou desde 07/12/2026

- **PR #58 (defesa em profundidade) integrado:** quota transacional de votos, rate limiting distribuído da API, fronteira de requisição, sanitizador de fotos com atestação vinculada a identidade/versão do objeto e Turnstile opcional. **Confirmado no código e documentado:** são proteções **preparadas, não ativadas em produção** — flags desligadas, migrations aplicadas somente em staging, logins dedicados sem senha emitida e produção preservada ([operação de segurança](OPERACAO_SEGURANCA.md)). Código publicado não equivale a proteção operacional.
- **PR #63/#64 integrados:** retenção limitada dos contadores com cron ativo somente em staging e papéis dedicados de login preparados em staging, ainda sem host do pooler/TLS validados para ativação.
- **PR #65 integrado e confirmado ao vivo:** máscara brasileira no celular do login sem controlar o campo; o valor enviado continua normalizado e o preenchimento automático do PR #52 foi preservado.
- **PR #66 integrado e confirmado ao vivo:** contagem de autores bloqueados isolada por conta; o estado vazio apareceu no site publicado, e a implantação pontual da RPC em produção foi confirmada administrativamente ([evidência no PR #66](https://github.com/fhenrique77/ZelaDF/pull/66#issuecomment-7662655135)). A RPC retorna somente a contagem da própria conta, sem parâmetro e sem expor identificadores.
- **PRs #59–#62 integrados** (feed vazio, redação legal, rótulo do botão de atualizar, gestão de bloqueios fora do diálogo de exclusão), validados ao vivo em 12/12.

## Turnstile e força bruta — resposta à pergunta central

**Confirmado no código:** o Turnstile existe apenas como código preparado e desativado. O widget só renderiza com `VITE_TURNSTILE_ENABLED=true`, o token é encaminhado ao Supabase Auth (quem verificaria é o provedor, com o segredo somente no painel dele) e não há verificação própria em FastAPI ou função Vercel. A CSP já permite o script/frame oficial, mas permitir na CSP não ativa desafio algum.

**Confirmado ao vivo em 12/12:** cinco senhas incorretas na conta de teste sem Turnstile/CAPTCHA, sem bloqueio e sem atraso perceptível; a senha correta entrou imediatamente na sexta tentativa, também sem desafio. Isso demonstra ausência de desafio ou bloqueio nesse ensaio limitado, não ausência de limites do provedor em volumes maiores. A mitigação por CAPTCHA **não foi ativada operacionalmente**; a mitigação depende de executar o [roteiro de ativação](TURNSTILE_ROLLOUT.md) (conta/widget Cloudflare, staging primeiro, distribuição coordenada web/Android antes de exigir em produção) e de conferir os limites do provedor de Auth. A issue #45 permanece aberta e precisa.

## Achados novos desta rodada e acompanhamento

| # | Severidade | Achado (confirmado no código) | Acompanhamento |
|---|---|---|---|
| 1 | Média | API servia `/docs`, `/redoc` e `/openapi.json` fora das camadas de limite; sem headers de segurança; CORS de env sem validação; `/ready` público amplificável | PR #67 (corrigido em revisão: coalescer chamadas concorrentes e CORS malformado; CI novo pendente) |
| 2 | Baixa | Leitura do corpo sem timeout total/teto de chunks; orçamento de 4 MiB de foto concedido sem verificar sequer a sintaxe Bearer (validade do token continua verificada downstream); sanitizador podia ligar sem rate limiting | PR #68 (integrado; publicação não verificada nesta revisão) |
| 3 | Baixa | Operador lia `changed_by` via PostgREST sem necessidade; `push_tokens` sem revogar `PUBLIC` e sem quota por conta | PR #69 (corrigido em revisão: quota serializada por conta e renovação de token preservada; teste SQL com rollback aprovado, CI novo pendente; aplicar só após auditoria do baseline) |
| 4 | Média, condicional à ativação | Rate limiter abre conexão nova por verificação (duas por requisição autenticada) e é fail-closed: sob concorrência pode virar gargalo/auto-DoS quando ligado | Antes de ativar: pool/chamada única e teste de carga no pooler de staging (#47) |
| 5 | Baixa | Rejeição de validação/filtro de borda pode aparecer como “não foi possível conectar ao servidor” (observado ao vivo; o cliente não distingue bloqueio de borda de falha de rede) | Registrar; sem correção simples sem enfraquecer mensagens genéricas |

## Estado das issues anteriores

- **#44 (estado remoto) — aberta.** O código prova o modelo endurecido e os documentos registram staging aplicado/ensaiado; produção segue documentada sem as migrations de backend/foto, com bucket público, sem backup restaurável demonstrado e sem histórico de migrations reconciliado. Policies/grants remotos desconhecidos continuam possíveis.
- **#45 (Auth) — aberta e precisa.** CAPTCHA preparado e não ativado; cadastro por celular sem etapa de verificação de posse no código; recuperação de senha inexistente; política de senha do servidor não versionada no repositório. Depende de decisões e configuração do proprietário no provedor.
- **#46 (EXIF) — aberta.** Sanitização no servidor e atestação foram projetadas para mitigar forja/replay/troca/publicação direta **quando** flags ligadas, gate imposto, bucket privado e credencial provisionada; ainda precisam dos testes reais de Storage e concorrência. Hoje está desligado e o upload direto bruto continua publicável/servível no estado documentado de produção; acervo legado sem inventário.
- **#47 (votos/API) — aberta, pode ser estreitada.** Implementação e concorrência validadas em staging; falta o checklist de promoção (backup/reconciliação, migrations em produção, login/segredos, HTTP 429 real, teste de header forjado, carga, flag, cron de retenção em produção). Não fechar antes da ativação.
- **#48 (baixa severidade) — aberta, item a item:** restrição da chave cliente Firebase sem evidência no repo; revogação da antiga service account relatada e não confirmada independentemente; UUID do autor no caminho público da foto confirmado; sem bounding box do DF; funções-oráculo de moderação executáveis por visitante com identificador conhecido; operação de exclusão sem notificação, retenção do comprovante e canal para quem perdeu acesso definidos.
- **#16 (privacidade) — aberta, sem mudança.** Controlador, encarregado/canal, bases legais e prazos continuam indefinidos; as páginas públicas dizem isso honestamente e nenhum e-mail operacional é apresentado como canal.

## Pendências mantidas por decisão do proprietário

Os PRs #39 (headers/origem de staging na CSP), #41 (arredondamento de coordenadas) e #43 (propriedade de foto fail-closed e teto de nome) foram fechados sem merge e **não foram recriados**. Confirmado nesta rodada: a CSP de produção ainda permite a origem de staging em `connect-src` (e ainda não permite a API de produção, decisão coordenada pendente); coordenadas exatas continuam públicas nos dois caminhos de leitura, com aviso no formulário; a verificação de propriedade de foto continua fail-open quando campos de metadados estão ausentes e o sanitizador está desligado; o nome de perfil segue sem teto no cliente. São pendências conscientes, não correções publicadas.

## Resultados da verificação no navegador (12/12/2026)

- **Headers:** CSP restritiva (incluindo o domínio oficial de desafios), HSTS com preload, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy e Permissions-Policy observados no host testado. `Access-Control-Allow-Origin: *` também foi observado; não consta da configuração versionada e, para páginas públicas sem credenciais, o risco é baixo, mas a origem do header deve ser confirmada no provedor. Headers do host não demonstram equivalência com a API (tratada no PR #67).
- **XSS e injeção:** conteúdo benigno injetado foi exibido como texto escapado no feed, no detalhe e em “Meus avisos”; entrada benigna de injeção foi salva como texto literal ou rejeitada sem execução. A revisão de código não encontrou sinks de HTML, `eval` ou SQL dinâmico com entrada do usuário. Não é garantia de ausência de vulnerabilidades.
- **Autenticação:** ver a seção do Turnstile acima. Máscara de celular progressiva e preservação do número ao digitar a senha confirmadas.
- **Autorização:** controles de edição/exclusão do próprio aviso corretos; sem teste negativo entre duas contas nesta rodada, não se conclui ausência de IDOR pelo navegador — a revisão de código encontrou a autorização no banco/RPCs, não só na interface.
- **Coordenadas inválidas** foram recusadas com mensagem clara.

## Verificado e limpo no código

- Sem `dangerouslySetInnerHTML`/`innerHTML`/`eval` com dado do usuário; consultas parametrizadas; erros da API genéricos sem vazamento; logs sem token, corpo ou dado pessoal.
- As funções `SECURITY DEFINER` examinadas na auditoria têm `search_path` vazio e revokes conforme seu contrato; tabelas finais examinadas com RLS; cliente não escreve autoria, status, contador nem votos diretamente; quota de votos, quando aplicada, vale também para chamada direta ao banco.
- Nenhum segredo de servidor versionado encontrado na varredura do HEAD (a chave cliente do Firebase é o item da #48); auditoria integral do histórico Git e dos provedores não foi realizada.
- A contagem de autores bloqueados (#66) e a máscara de celular (#65) não introduziram exposição nem enfraquecimento encontrados nesta revisão.

## Limitações e critérios de encerramento

Estado remoto de Supabase, Vercel, Cloudflare e Google não foi verificado por esta auditoria além do que os documentos do repositório registram com data e do comportamento público observado no navegador. Ativar qualquer proteção preparada exige os portões já documentados: backup protegido com restauração isolada, reconciliação do histórico, ensaio em staging do caminho real (HTTP, concorrência, Android) e janela coordenada com os clientes. O encerramento de cada issue exige evidência da correção no ambiente pertinente. Este resumo não certifica segurança integral nem encerra os achados.
