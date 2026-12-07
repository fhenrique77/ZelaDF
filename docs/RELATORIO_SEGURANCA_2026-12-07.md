# Auditoria de segurança — ZelaDF — 2026-12-07

Relatório da auditoria de segurança do ZelaDF, feita a pedido do proprietário do projeto em 2026-12-07. Auditoria não destrutiva: revisão de código e verificação ao vivo com a conta de teste, sem acesso a dados de usuários reais.

## Escopo e método

- **Revisão de código** do repositório `fhenrique77/ZelaDF` (base `main` `ec51092` na data da auditoria): `src/`, `api/`, `backend/`, `supabase/`, `public/*.html` e `vercel.json`, por quatro auditores em paralelo — autenticação/segredos/headers; autorização/IDOR/RLS; XSS/injeção/privacidade; exclusão/LGPD/FastAPI.
- **Verificação ao vivo** no navegador em 2026-12-07, das 13:46 às 13:54 (horário de Brasília), desktop 1920px, com a conta de teste por celular, conteúdo falso, aviso de teste excluído ao final, nome do perfil revertido e logout feito.

## Achados

| # | Severidade | Achado | Status |
|---|-----------|--------|--------|
| 1 | Alta (condicional) | Estado remoto do RLS/produção não verificado: as migrations locais incluem políticas permissivas históricas e uma migration de endurecimento, mas a produção pode ainda rodar as permissivas; executor de exclusão e bucket privado de fotos documentados como ausentes em produção. | Issue #44 |
| 2 | Alta | Exclusão de conta não executável em produção (tabelas/funções do executor ausentes, conforme `docs/BACKEND_PRODUCAO.md`); sem SLA, sem notificação ao operador, sem canal de contato de privacidade. | Issue #44 |
| 3 | Média | Coordenadas com precisão total devolvidas a qualquer cliente, inclusive anônimo, nos dois caminhos de leitura (`report_dto`, `toReport`). | PR #41 |
| 4 | Média | Cadastro por telefone sem verificação por SMS (`signUpWithPhone` chama apenas `auth.signUp`; depende da configuração do painel do Supabase). | Issue #45 |
| 5 | Média | Senha mínima de 6 caracteres, sem CAPTCHA, bloqueio ou rate limit no cliente; o único throttle de OTP é um cooldown de 60 s em `localStorage`. | PR #40 (senha mínima de 8 + erro genérico); CAPTCHA/limites na issue #45 |
| 6 | Média | Sem limite de votos por tempo e sem rate limiting na API FastAPI. | Issue #47 |
| 7 | Média | Remoção de EXIF/GPS só no cliente; upload direto ao Storage contorna a remoção. | Issue #46 |
| 8 | Média (condicional) | Aplicação de fotos privadas depende da migration `20261003000100` estar aplicada remotamente. | Issue #44 |
| 9 | Baixa | Enumeração de conta no cadastro por telefone (o erro traduzido confirma que o número já tem conta). | PR #40 |
| 10 | Baixa | Sem HSTS no host web, sem headers de segurança na API FastAPI, e a CSP de produção permitia a origem de staging. | PR #39 |
| 11 | Baixa | RLS não habilitado em `zeladf_private.push_status_event_claims` (única tabela de 18 sem RLS). | PR #42 |
| 12 | Baixa | `ensure_owned_photo` tratava `owner_id`/`bucket_id` ausentes como "pertence a quem enviou", em vez de falhar fechado. | PR #43 |
| 13 | Baixa | Nome de exibição do perfil sem limite de tamanho. | PR #43 (limite de 80 caracteres) |
| 14 | Baixa | Chave de API Android do Firebase commitada em `google-services.json` (restrições não verificadas) + conta de serviço antiga removida em 2026-09-05 cuja rotação nunca foi confirmada. | Issue #48 |
| 15 | Baixa | Caminho de armazenamento da foto embute o UUID do autor (`<authorId>/<uuid>`), tornando os avisos de um mesmo autor ligáveis apesar do anonimato "Cidadão". | Issue #48 |
| 16 | Baixa | Gaps na operação da exclusão: processo de prova de identidade por trás do UUID de verificação não documentado, recibo de exclusão retido indefinidamente, travamentos silenciosos sem alerta. | Issue #48 |
| 17 | Baixa | Sem bounding box do DF (coordenadas de qualquer lugar do mundo aceitas); funções `community_report_visible` / `report_photo_downloadable` executáveis por anônimo vazam um oráculo de visibilidade de moderação; sem fluxo de recuperação de senha. | Issue #48 (bounding box, oráculo) e #45 (recuperação) |

## Verificação ao vivo (2026-12-07, 13:46–13:54)

- **Headers — passou.** Os cinco headers presentes e bem configurados na página inicial: CSP restritiva, HSTS `max-age=63072000; includeSubDomains; preload`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` e `Referrer-Policy`, além de `Permissions-Policy` e redirecionamento HTTP→HTTPS 308. Observação: a CSP ainda permite a origem de staging, que o PR #39 remove.
- **XSS armazenado — seguro.** Aviso de teste com `<script>alert('xss-test')</script>` no título e `<img src=x onerror=alert('xss-test')>` na descrição foi renderizado como texto literal escapado no feed, no detalhe e em "Meus avisos"; nada executou. O aviso foi excluído depois (contadores de volta a 0/0).
- **Injeção de SQL — sem indício de vulnerabilidade.** O site não tem busca de texto livre (os filtros são botões fixos de tipo/status). No campo "Nome" do perfil, `' OR '1'='1` foi salvo como texto literal; `'; DROP TABLE reports; --` foi rejeitado pelo servidor duas vezes com a mensagem genérica "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.", enquanto um nome benigno salvou normalmente logo depois. Nada vazou, nada destrutivo.
- **Força bruta — falha confirmada.** 5 tentativas seguidas com senha errada na conta de teste mostraram sempre o mesmo erro genérico, sem CAPTCHA, sem bloqueio, sem limitação e sem atraso perceptível; a 6ª tentativa, com a senha correta, entrou normalmente. Coberto pela issue #45.
- **Coordenadas inválidas — passou.** 999/999 recusado com "A latitude informada é inválida." e longitude 999 com "A longitude informada é inválida.".
- **IDOR (só dados próprios) — passou no que foi possível verificar.** Editar/excluir funcionaram apenas no próprio aviso de teste, com confirmação em dois passos para excluir; nenhum aviso de outro usuário foi aberto, editado ou excluído.

## Limpo no código

- Sem XSS armazenado: zero `dangerouslySetInnerHTML`/`innerHTML`/`eval` em `src/`, `api/` e `backend/`; strings de usuário renderizadas com o escape do JSX do React.
- Sem SQL injection: cliente Supabase parametrizado, filtros com allowlist, validação de UUID.
- Sem IDOR para editar/excluir/votar/perfil/bloqueios/exclusão na cadeia atual de migrations (propriedade verificada no servidor via RLS/RPC; grants de coluna excluem `author_id`/`status`/`confirmations`).
- Anonimato "Cidadão" real nos dados retornados (selects públicos excluem campos de autor).
- Nenhum endpoint de escrita sem autenticação na API FastAPI; nenhum segredo real commitado (só valores de teste; `.env` no `.gitignore`); webhook de push usa comparação de segredo em tempo constante; tokens nunca em URLs ou logs.
- Suíte do frontend na base: 299 passed / 1 failed (a falha pré-existente em `tests/androidConfig.test.ts`).

## PRs e issues da auditoria

PRs abertos a partir da base `ec51092` (todos sem merge pelo auditor; revisão e merge pelo proprietário):

- PR #39 — HSTS e headers de segurança no host web e na API; remove a origem de staging da CSP.
- PR #40 — mensagem genérica no cadastro por telefone e senha mínima de 8 caracteres.
- PR #41 — arredondar coordenadas públicas dos avisos para 4 casas decimais.
- PR #42 — habilitar RLS em `zeladf_private.push_status_event_claims`.
- PR #43 — verificação de propriedade da foto falha fechado; nome do perfil limitado a 80 caracteres.

Issues abertas:

- #44 (alta) — verificar estado remoto: RLS endurecido, executor de exclusão e bucket privado de fotos (o proprietário deve rodar `supabase/audit/remote_schema_audit.sql` contra a produção).
- #45 (média) — confirmar configurações do Supabase Auth: verificação de telefone, CAPTCHA/limites e recuperação de senha.
- #46 (média) — remoção de EXIF/GPS só no cliente; upload direto ao Storage preserva o EXIF.
- #47 (média) — sem limite de votos por tempo e sem rate limiting na API FastAPI.
- #48 (baixa) — acompanhamentos: chave Firebase, UUID no caminho da foto, operação da exclusão, bounding box e oráculo de moderação.

Situação dos PRs verificada após a revisão do proprietário: **#40 e #42 foram mergeados** (`main` avançou para `e510e66`); **#39, #41 e #43 foram fechados sem merge**. Ou seja, as correções de senha/erro genérico e de RLS na tabela de push estão na `main`; as de headers, coordenadas e foto continuam fora do código publicado. Nota: os PRs #41 e #43 tocam `backend/server.py` em funções diferentes — mesclar um pode exigir rebase do outro.

## Limitações (declaradas honestamente)

- O estado remoto do Supabase (issue #44) **não** foi verificado ao vivo; é o achado mais grave e depende da auditoria de schema contra a produção.
- Nenhum teste de carga/DoS.
- O teste de força bruta foi limitado a 5 tentativas erradas, só na conta de teste.
- Nenhum teste de acesso direto por URL/ID a aviso de outro usuário (exigiria tentar abrir dados de terceiros).
- Não existe nenhuma afirmação de retenção de "5 anos" no repositório — os documentos de privacidade dizem que a retenção "permanece por definir".
