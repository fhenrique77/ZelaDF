# Auditoria de segurança — ZelaDF — 2026-12-20

Resumo público da auditoria não destrutiva solicitada pelo proprietário em 20 de dezembro de 2026, no mesmo formato das de [07/12/2026](RELATORIO_SEGURANCA_2026-12-07.md) e [12/12/2026](RELATORIO_SEGURANCA_2026-12-12.md). Registra evidências, limitações e acompanhamento, sem dados de usuários, credenciais ou detalhes operacionais desnecessários de achados ainda abertos.

**Veredito:** não foram observadas regressões no escopo testado desde 12/12/2026; as proteções de CAPTCHA, sanitização e rate limiting seguem preparadas, sem ativação operacional comprovada em produção. Houve avanços pontuais no banco de produção. Nenhum achado novo de severidade alta foi encontrado; um novo de severidade média condicional à ativação e o restante baixo ou informativo.

## Escopo e método

- Revisão do código na base `544307d` (PRs até o #85 integrados), conferindo o que mudou desde 12/12/2026, o estado dos achados conhecidos e das issues #44–#48, e procurando vulnerabilidades novas em autenticação, banco/RLS/RPC/Storage/fotos, fronteira da API, XSS/injeção, segredos e configuração. O código é a fonte de verdade; presença de código não foi tratada como proteção ativa sem evidência de flag, migration aplicada ou comportamento ao vivo.
- Verificação ao vivo em 20/12/2026, somente com a conta de teste do proprietário, de forma não destrutiva: cabeçalhos de segurança, XSS armazenado com payloads benignos, injeção com strings benignas, cinco senhas incorretas na conta de teste seguidas de login correto, coordenadas inválidas e controles do próprio aviso. Tudo o que foi criado foi excluído ao final e a sessão foi encerrada.
- Nenhum teste de carga, força bruta além do ensaio limitado na conta de teste, acesso a dados de terceiros, acesso a painéis de produção ou alteração remota foi realizado nesta auditoria.

## O que mudou desde 12/12/2026

- **PR #67 integrado — superfície pública da API fechada:** documentação/OpenAPI desligados, cabeçalhos de segurança nas respostas normais da API (lacuna de preflight tratada no #88), CORS somente com origens exatas HTTPS (configuração inválida desliga o CORS, fail-closed) e `/ready` com cache curto em processo em vez de chamar o provedor de autenticação a cada requisição.
- **PR #68 integrado — limites de leitura:** prazo total e teto de chunks na leitura do corpo, orçamento de foto somente após Bearer sintaticamente válido e sanitizador de fotos recusando operar sem rate limiting ligado.
- **PR #69 integrado — menor privilégio no banco:** coluna de operador fora do grant de leitura e quota de tokens de push por conta. Aplicação pontual em produção documentada em [#69](https://github.com/fhenrique77/ZelaDF/pull/69) em 13/12; grants, trigger e índice verificados. Não equivale à reconciliação do baseline (issue #44).
- **PR #66:** RPC de contagem de bloqueios aplicada pontualmente em produção, conforme [registro](https://github.com/fhenrique77/ZelaDF/pull/66). As migrations de quota de voto, limitador e atestação foram aplicadas em staging com flags/gate desligados ([#58](https://github.com/fhenrique77/ZelaDF/pull/58)); promoção integral pendente.
- **PRs #71–#85 (interface) integrados e validados ao vivo:** sem superfície nova de segurança. A única adição de armazenamento local é a última aba usada no diálogo de login, sem dado pessoal e validada na leitura.
- **Correção de leitura sobre um conhecido:** o fail-closed de propriedade de foto, do PR #43 fechado sem merge, está presente no código atual por outra via — guardas no banco exigem autor, pasta e dono coincidentes e URL na origem do projeto. Ressalvas: URLs legadas inalteradas seguem editáveis, a aplicação em produção não está comprovada e, no backend, metadados ausentes ainda têm caminho parcialmente fail-open, atenuado pela exigência de pasta do próprio usuário.

## Turnstile e força bruta — estado atual

**Confirmado no código:** o Turnstile continua apenas preparado e desativado. O widget só renderiza com a flag ligada, o token seria encaminhado ao Supabase Auth (quem verificaria é o provedor, com o segredo somente no painel dele) e não há verificação própria no backend. A implementação é fail-closed quando ligada: sem token, não envia. A CSP já permite o script/frame oficial, mas permitir na CSP não ativa desafio algum.

**Confirmado ao vivo em 20/12:** cinco senhas incorretas na conta de teste, cada uma rejeitada com a mesma mensagem genérica em português, sem Turnstile/CAPTCHA, sem bloqueio, sem aviso de tentativas restantes e sem atraso perceptível; o login correto em seguida entrou imediatamente. Isso demonstra ausência de desafio ou bloqueio nesse ensaio limitado, não ausência de limites do provedor em volumes maiores. A mitigação por CAPTCHA **não foi ativada operacionalmente**; depende de executar o [roteiro de ativação](TURNSTILE_ROLLOUT.md) (conta/widget Cloudflare, segredo no painel do provedor de Auth, staging primeiro e distribuição coordenada web/Android antes de exigir em produção). A issue #45 permanece aberta.

O cadastro por celular também segue sem verificação de posse no código: não há etapa de código por SMS. Se a confirmação por telefone estiver desligada no provedor, a conta nasce sem provar posse do número; se estiver ligada, falta a tela de código para concluir o fluxo. É decisão e configuração do proprietário, dentro da issue #45.

## Achados por severidade

### Alta — conhecida, ainda aberta (preparado, não ativo)

1. **Força bruta sem mitigação operacional** e **cadastro por celular sem verificação de posse** (issue #45), conforme a seção anterior. A correção é ativação e decisão do proprietário, não um PR isolado.

### Média — conhecida (preparado, não ativo)

2. **EXIF/GPS publicável via upload direto** (issue #46). O caminho honesto remove metadados ao re-encodar a foto no cliente, mas o upload direto ao Storage contorna essa etapa: a policy só exige pasta própria e aceite dos termos, o sanitizador no servidor nasce desligado e a produção segue documentada com bucket público. A mitigação completa existe no código (bucket privado, gate de download, atestação vinculada ao objeto); falta ativação, validação em Storage real e inventário do acervo legado.
3. **Rate limiting desligado e com risco de gargalo ao ativar** (issue #47). Quando ligado, abre conexão nova por verificação — duas por requisição autenticada — e é fail-closed: sob concorrência pode virar auto-DoS. A janela fixa permite rajada de até o dobro na virada do minuto. As quotas estão completas no código com travas anti-corrida; falta promoção, login dedicado do limitador e teste de carga/pool antes de ligar.

### Média condicional — nova desta rodada

4. **Flag de foto com modo de falha inconsistente.** Só a string exata de ativação liga a sanitização; um erro de digitação no valor desliga o endpoint, mas a associação de foto cai no caminho legado sem atestação — quem pretendia ligar pode operar sem a proteção em silêncio. O rate limiting, em contraste, já falhava fechado com valor inválido. Agravante: o arquivo de exemplo de ambiente não listava as variáveis de servidor do backend. Acompanhamento: PR #90 (validação fail-closed na inicialização e arquivo de exemplo completado; nenhum dos dois ativa proteção por si só, e valores de flag diferentes dos exatos passarão a recusar a subida até serem corrigidos).

### Baixa — conhecida, ativa por desenho ou decisão registrada

5. **CSP de produção ainda permite a origem de staging** no `connect-src` (pendência do PR #39, fechado sem merge, não recriado nesta rodada). Coerente com as flags desligadas, mas deve sair quando a API de produção for a origem oficial.
6. **Coordenadas exatas públicas** e **identificador do autor no caminho público da foto**, que correlaciona avisos apesar da assinatura pública genérica. Formulário e páginas legais declaram a publicidade; é decisão de produto (PR #41 fechado sem merge).
7. **Oráculos de moderação para visitante:** funções executáveis sem login distinguem aviso visível de oculto/inexistente para quem já conhece o identificador. Não vazam conteúdo nem autoria além do público.
8. **Sem limite geográfico do DF** nas coordenadas, **nome de perfil sem teto** no cliente e no banco (impacto contido, pois o nome público é forçado por trigger), **sessão em armazenamento local** (padrão do provedor, mitigado pela CSP), **cooldown de código só na interface**, **enumeração residual via REST direto** apesar das mensagens genéricas da interface e **política de senha só no cliente** (a real é configuração do provedor).
9. **Push preparado e não ativo, sem opt-in na interface:** quando for ligado, falta o consentimento explícito antes do prompt do sistema.

### Baixa — nova desta rodada

10. **Endpoint de push autenticava depois de construir dependências** e usava a URL do provedor com a chave administrativa sem validação de esquema/host; respostas distintas revelavam se o push estava configurado. Acompanhamento: PR #87 (autenticação primeiro, erro uniforme e validação da URL; push segue não ativado).
11. **Preflight CORS sem os cabeçalhos de segurança da API**, lacuna frente ao PR #67. Acompanhamento: PR #88 (cabeçalhos também no preflight; vale ao vivo após merge e deploy da API; erro gerado pela plataforma antes do aplicativo continua fora de alcance).
12. **SELECT de Storage sem restrição de operação:** em tese, visitante pode listar/informar objetos baixáveis, enumerando pastas. Impacto prático pequeno, pois os caminhos já são públicos via URL da foto; merece teste HTTP de listagem anônima em staging antes de produção.
13. **CI e cadeia de suprimentos:** workflow do backend sem permissões declaradas, actions pinadas por tag maior em vez de SHA e ausência de auditoria automática de dependências. O endurecimento foi preparado localmente (permissões mínimas e pinagem por SHA verificados), mas o envio foi bloqueado porque o token da conexão não tem permissão para alterar arquivos de workflow; nenhum PR foi aberto para esse item nesta rodada.
14. **Informativos:** URLs de API do cliente sem validação de esquema (flags desligadas e CSP limitam na web), cast sem validação de categoria/status (categoria desconhecida derruba a interface, sem XSS), identificador de dispositivo persistente também em voto autenticado, deep link de OAuth bem travado mas aceitando ausência de um parâmetro de fluxo, constraints não validadas para linhas legadas e tabela de estado das migrations desatualizada na documentação (acompanhamento: PR #86, somente documentação).

## PRs de correção abertos a partir desta auditoria

- **PR #86** — tabela de estado das migrations atualizada na documentação do Supabase, com aviso reforçado de que presença no repositório não comprova produção e proibição de empurrar migrations antes da auditoria de baseline. Somente documentação.
- **PR #87** — endpoint de push autenticando antes de inicializar dependências, erro uniforme e validação da URL do provedor. Push segue preparado e não ativado.
- **PR #88** — cabeçalhos de segurança também no preflight CORS. Depende de merge e deploy da API para valer ao vivo.
- **PR #89** — nome do perfil limitado a 80 caracteres no cliente, com feedback em português. Somente cliente, sem migration; nome longo via cliente modificado continua possível.
- **PR #90** — validação fail-closed das flags de segurança na inicialização e arquivo de exemplo de ambiente completado. Aviso: ambientes com valor de flag diferente dos exatos, inclusive vazio, passarão a recusar a subida até a correção; conferir as variáveis antes do deploy.
- **CI endurecido:** preparado localmente, envio bloqueado pela permissão de workflow do token, conforme o achado 13. Nenhum PR aberto para esse item.

Nenhum desses PRs ativa proteção em produção por si só.

## Estado das issues anteriores

- **#44 (estado remoto) — aberta, é a trava-mestra.** O código endurecido está completo, mas a produção segue documentada sem histórico de migrations reconciliado, sem a fila de jobs de exclusão documentada, com bucket público e sem backup restaurável demonstrado. Enquanto não houver backup demonstrado, auditoria de baseline e promoção, não se pode considerar o conjunto reconciliado; as exceções dos PRs #66 e #69 devem ser registradas no baseline.
- **#45 (Auth) — aberta.** Turnstile pronto e fail-closed no código, não ativado; posse do celular não verificada no código; política de senha e limites reais são configuração externa não verificável pelo repositório.
- **#46 (EXIF) — aberta.** Sanitização e atestação prontas e fail-closed quando ligadas; desligadas por padrão, bucket de produção documentado público e acervo legado sem inventário. Fechar exige ativação, validação em Storage real e tratamento do legado.
- **#47 (abuso votos/API) — aberta, implementação completa no código.** Quotas e rate limiting com travas anti-corrida; falta promoção, login do limitador, semântica HTTP adequada no Storage e teste de carga/pool antes de ligar.
- **#48 (baixa severidade) — aberta nos itens conhecidos:** identificador do autor no caminho da foto, sem limite geográfico, oráculos para visitante, nome de perfil sem teto no servidor, chave do Firebase e revogação de credencial antiga sem evidência no repositório. Nenhuma regressão observada no escopo; houve também os avanços pontuais de menor privilégio e contagem de bloqueios documentados acima.

## Resultados da verificação no navegador (20/12/2026)

- **Cabeçalhos fortes:** CSP restritiva já permitindo o domínio oficial do Turnstile em script/frame, HSTS com preload, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` e `Permissions-Policy`. O `connect-src` ainda permite a origem de staging (achado 5).
- **XSS armazenado seguro:** payloads benignos em título e descrição do aviso de teste apareceram como texto literal escapado no feed, no detalhe, em “Meus avisos” e no perfil, sem execução de script. O aviso foi excluído e confirmado ausente.
- **Injeção benigna sem efeito:** as strings clássicas foram salvas e exibidas como texto literal, sem rejeição e sem qualquer sinal de efeito no banco; o aviso único foi criado e excluído normalmente.
- **Força bruta ainda sem mitigação visível:** cinco senhas incorretas sem desafio, bloqueio ou atraso; login correto imediato em seguida (ver seção do Turnstile).
- **Entrada inválida recusada:** coordenadas 999 recusadas com mensagem clara, sem avançar.
- **Limites dos próprios dados:** editar e excluir apareceram somente no aviso da conta de teste. Não havia aviso de terceiro visível para comparação direta, portanto a ausência de controles sobre avisos alheios não foi verificada lado a lado.
- Nenhum Turnstile/CAPTCHA, mensagem de rate limiting, bloqueio ou erro novo apareceu em nenhum passo. Sessão encerrada deslogada e nada restou publicado.

## Verificado e limpo no código

- **XSS:** nenhum sink de HTML bruto ou avaliação de código em produção; texto de usuário sempre escapado pela interface; exibição de foto fail-closed.
- **Injeção/SSRF:** filtros somente com valores validados, SQL parametrizado, URLs upstream somente de configuração validada.
- **Autenticação/autorização:** toda escrita exige identidade validada; sem escrita não autenticada; o cliente não envia autoria, status ou contadores; voto e mudança de status somente por RPC.
- **Banco:** RLS em todas as tabelas das migrations, nenhuma policy de escrita aberta no estado final, grants por coluna corretos, funções `SECURITY DEFINER` com `search_path` vazio e revokes, sem IDOR por parâmetro de RPC e executor de exclusão exclusivo do papel de serviço.
- **Segredos em HEAD:** nenhuma chave privada ou credencial administrativa no cliente; a chave pública do provedor é pública por desenho. O histórico Git completo não foi varrido (limitação declarada, como antes).
- **Erros/logs:** envelope genérico sem detalhe upstream; logs sem token, corpo ou dado pessoal.

## Limitações e próximos passos

Limitações: auditoria estática do clone, sem testes executados no ambiente da auditoria e sem auditoria automática de dependências; nenhum estado remoto verificado (flags reais dos builds publicados, painel do provedor de Auth, grants/policies reais de produção e comportamento HTTP do Storage). Conclusões de “não ativo” valem para os defaults do código e a documentação datada; se alguma flag foi ligada em produção depois disso, este relatório não a detecta. Ao vivo, não foram testados limites acima de cinco tentativas nem controles sobre aviso de terceiro.

Próximos passos por decisão e operação do proprietário, não resolvíveis por PR: executar o roteiro de ativação staging → produção, com backup restaurável demonstrado e reconciliação de baseline (#44) como portão; conta/widget Cloudflare e segredo no provedor de Auth com distribuição web/Android antes de exigir CAPTCHA (#45); decisão sobre verificação de posse do celular; ativação do gate de fotos e inventário do acervo legado (#46); login do limitador e teste de carga/pool antes de ligar o rate limiting (#47); decisões de produto sobre coordenadas exatas e identificador do autor no caminho da foto (#48).
