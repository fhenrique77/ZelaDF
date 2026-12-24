# Auditoria de segurança — ZelaDF — 2026-12-24

Resumo público da auditoria não destrutiva solicitada pelo proprietário em 24 de dezembro de 2026, no mesmo formato das de [07/12/2026](RELATORIO_SEGURANCA_2026-12-07.md), [12/12/2026](RELATORIO_SEGURANCA_2026-12-12.md) e [20/12/2026](RELATORIO_SEGURANCA_2026-12-20.md). Registra evidências, limitações e acompanhamento, sem dados de usuários, credenciais ou detalhes operacionais desnecessários de achados ainda abertos.

**Veredito:** nenhum achado novo de severidade alta ou média incondicional, nenhuma regressão de segurança dos PRs #92–#97 no escopo auditado e nenhum XSS, SQLi ou IDOR novo. Os achados novos desta rodada são baixos, condicionais à ativação de proteções ainda desligadas ou informativos. As proteções de Turnstile e rate limiting seguem **preparadas, mas não ativadas** em produção; presença de código não é proteção ativa.

## Escopo e método

- Revisão do código auditado na base `2b2642b` (PRs #95 e #97 integrados; PR #96 aberto), conferindo o que mudou desde 20/12/2026, o estado dos achados conhecidos e das issues #16 e #44–#48, e procurando vulnerabilidades novas em autenticação, banco/RLS/RPC/Storage/fotos, fronteira da API, XSS/injeção, segredos e configuração. O código é a fonte de verdade; presença de código não foi tratada como proteção ativa sem evidência de flag, migration aplicada ou comportamento ao vivo.
- Este relatório foi escrito sobre a `main` em `ac7847e`: depois da base da auditoria, o PR #98 foi integrado (correção da regressão ao vivo do #95, descrita adiante) e o PR #96 seguia aberto. Onde o estado mudou entre a auditoria e a escrita, o texto diz isso explicitamente.
- Verificação ao vivo em 24/12/2026, somente com a conta de teste do proprietário, de forma não destrutiva: cabeçalhos de segurança, XSS armazenado e injeção com payloads benignos em aviso de teste, cinco senhas incorretas na conta de teste seguidas de login correto e coordenadas inválidas. O aviso de teste foi excluído ao final e a sessão foi encerrada.
- Nenhum teste de carga, força bruta além do ensaio limitado na conta de teste, acesso a dados de terceiros, acesso a painéis de produção ou alteração remota foi realizado nesta auditoria.

## O que mudou desde 20/12/2026

- **PRs #86–#91 integrados** (rodada de segurança da auditoria de 20/12): tabela de estado das migrations na documentação, endpoint de push autenticando antes de inicializar dependências com erro uniforme e validação da URL do provedor, cabeçalhos de segurança também no preflight CORS, nome do perfil limitado a 80 caracteres no cliente e validação fail-closed das flags de segurança na inicialização — valor de flag diferente dos exatos recusa a subida do backend. Nenhum deles ativa proteção em produção por si só.
- **PRs #92–#94 integrados** (interface): confirmação antes de sair da conta, contador e aviso no limite do nome do perfil e encerramento dos filtros ao sair. Sem superfície nova de segurança.
- **PRs #95 e #97 integrados:** limpar o erro de login ao editar celular ou senha, e assentar a saída da conta numa recarga única, sem estado intermediário. O #97 foi confirmado ao vivo em 24/12. O #95 apresentou regressão ao vivo numa sequência específica de edição após o preenchimento de credenciais; a causa foi rastreada até essa sequência de edição e a correção é o **PR #98, já integrado** depois da base desta auditoria.
- **PR #96 aberto:** voltar ao painel de perfil ao cancelar a saída iniciada a partir dele. Toca os mesmos arquivos do #97 e pode precisar de rebase; aguarda revisão e merge do proprietário, e a validação ao vivo dele só faz sentido após o merge.
- **CI endurecido ainda bloqueado:** o endurecimento do workflow (permissões mínimas e pinagem por SHA) segue preparado localmente, mas o envio continua bloqueado porque a conexão usada não tem permissão para alterar arquivos de workflow. O patch está com o proprietário para aplicação manual ou reenvio após ele conceder a permissão; nenhum PR foi aberto para esse item.

## Verificação ao vivo (24/12/2026)

- **Cabeçalhos fortes, com ressalvas conhecidas:** nota **A+ no MDN Observatory**. A CSP segue restritiva, mas o `connect-src` ainda permite a origem de staging da API e o `style-src` ainda usa `unsafe-inline`. O HTML responde com `Access-Control-Allow-Origin: *` e ainda não há `Cross-Origin-Opener-Policy` (COOP) nem `Cross-Origin-Resource-Policy` (CORP). Parte dessas ressalvas é o achado A7 desta rodada; a origem de staging é decisão registrada do proprietário (ver estado operacional).
- **XSS armazenado e injeção seguros:** payloads benignos de XSS e de SQLi no aviso de teste apareceram como texto literal escapado, sem execução de script e sem qualquer sinal de efeito no banco. O aviso foi excluído ao final.
- **Força bruta ainda sem mitigação visível:** cinco senhas incorretas na conta de teste, sem Turnstile/CAPTCHA, sem bloqueio e sem atraso perceptível; o login correto em seguida entrou imediatamente. Isso demonstra ausência de desafio ou bloqueio nesse ensaio limitado, não ausência de limites do provedor em volumes maiores.
- **Entrada inválida recusada:** coordenadas inválidas foram recusadas com mensagem clara em português, sem avançar.
- **Indisponibilidade transitória do backend:** entre cerca de 14:20 e 14:30 (horário de Brasília) o backend ficou inacessível durante a sessão — feed e login em erro de conexão — e depois se recuperou. A primeira tentativa de validação ao vivo do #95/#97 nesse período foi inconclusiva por esse motivo; com o backend recuperado, o #97 foi confirmado ao vivo e a regressão do #95 foi reproduzida e rastreada até a sequência de edição após o preenchimento de credenciais, corrigida pelo PR #98 já integrado.
- Nada restou publicado e a sessão foi encerrada deslogada.

## Achados desta rodada (A1–A12)

Nenhum achado novo é alto ou médio incondicional. Os itens abaixo são baixos, condicionais à ativação das proteções preparadas ou informativos; os PRs de correção são referidos pelo título, pois podem ainda não ter número quando este relatório é lido.

- **A1 — Limpeza do estado de identidade.** Resíduo de estado ligado à identidade anterior podia sobreviver à troca ou à saída da conta no cliente. Correção preparada em PR próprio, com limpeza completa do estado de identidade nessas transições.
- **A2 — `signOut` silencioso.** A saída da conta podia falhar sem sinalizar o erro ao usuário, deixando a interface em estado ambíguo sobre a sessão. Correção preparada em PR próprio, com tratamento e sinalização da falha.
- **A3 — Contorno da cerca de exclusão no Storage.** A cerca que impede recriar objetos durante a exclusão da conta tinha um caminho de contorno pelo Storage. A correção é uma migration **preparada, não aplicada**: aplicação depende da auditoria de baseline da issue #44, que é o portão das migrations.
- **A4 — URL assinada sobrevivendo à moderação.** Uma URL assinada emitida antes da ocultação de um aviso podia continuar válida depois da moderação. A correção está **preparada, não aplicada**, no mesmo regime do A3: depende do baseline (#44) e da ativação do gate de fotos (#46).
- **A5 — Meta-CSP no Android.** A política de segurança de conteúdo embutida no pacote Android merecia o mesmo endurecimento já aplicado na web. Correção preparada em PR próprio, sem afrouxar a CSP da web.
- **A6 — `connect-src` amplo demais.** Além da origem de staging conhecida, o `connect-src` tinha abrangência maior que a necessária para as origens realmente usadas. Correção preparada em PR próprio, restringindo às origens exatas; a origem de staging em si segue decisão do proprietário.
- **A7 — HSTS, ACAO, COOP e CORP.** Ajustes finos de cabeçalhos: reforço do HSTS, `Access-Control-Allow-Origin: *` no HTML e ausência de COOP/CORP observados ao vivo. Correção preparada em PR próprio; vale ao vivo após merge e deploy.
- **A8 — Par de flags do orçamento de foto.** As flags que ligam o orçamento de foto e a sanitização precisam andar juntas; combinação inconsistente podia deixar um caminho sem a proteção esperada. Correção preparada em PR próprio, no espírito fail-closed do PR #90.
- **A9 — Comprimento do segredo de push.** O segredo que autentica o disparo de push não tinha exigência mínima de comprimento validada na inicialização. Correção preparada em PR próprio; push segue preparado e não ativado, e nenhum valor de segredo consta deste relatório.
- **A10 — Lockfile do Python.** Ausência de lockfile para as dependências Python do backend. É **decisão do proprietário** e ficou **excluído** desta rodada de correções; registrado apenas para acompanhamento.
- **A11 — Guarda nos SQLs históricos.** Os arquivos SQL históricos, que não devem ser reaplicados nem editados silenciosamente, ganham uma guarda explícita contra execução acidental. Correção preparada em PR próprio, somente de proteção documental/operacional, sem alterar schema.
- **A12 — Grupo informativo.** Itens menores e informativos — entre eles o envelope da resposta de saúde (`health`) e observações semelhantes de superfície — que não justificam PR isolado agora e ficam **para o momento da ativação** das proteções, quando serão reavaliados com o comportamento real ligado.

## Estado operacional conhecido (preparado, não ativo)

- **Turnstile e rate limiting preparados, não ativados.** O widget de CAPTCHA só renderiza com a flag ligada e é fail-closed quando ligado, mas em produção ele não está ativo: o ensaio ao vivo de 24/12 confirmou cinco senhas erradas sem desafio, bloqueio ou atraso. **Força bruta segue sem mitigação operacional** até o roteiro de ativação staging → produção ser executado (issue #45). O rate limiting, idem: quotas e travas prontas no código, desligadas por padrão, com teste de carga/pool pendente antes de ligar (issue #47).
- **Cadastro por celular sem verificação de posse.** Não há etapa de código por SMS no código; se a confirmação por telefone estiver desligada no provedor, a conta nasce sem provar posse do número. Decisão e configuração do proprietário, dentro da issue #45.
- **EXIF/GPS publicável via upload direto** (issue #46). O caminho honesto remove metadados ao re-encodar a foto no cliente, mas o upload direto ao Storage contorna essa etapa; a mitigação completa existe no código (bucket privado, gate de download, atestação vinculada ao objeto) e falta ativação, validação em Storage real e inventário do acervo legado.
- **Origem de staging na CSP de produção.** O `connect-src` ainda permite a origem de staging da API. A remoção era o PR #39, fechado sem merge por decisão do proprietário, e não foi recriada; deve sair quando a API de produção for a origem oficial.
- **Coordenadas exatas públicas** e **identificador do autor (UUID) no caminho público da foto**, que correlaciona avisos apesar da assinatura pública genérica. Formulário e páginas legais declaram a publicidade; é decisão de produto registrada.
- **Issues #16 e #44–#48 abertas.** A #16 acompanha controlador e canal de privacidade. A **#44 é a trava-mestra**: sem backup restaurável demonstrado e auditoria de baseline do estado remoto, migrations preparadas (como as dos achados A3 e A4) não devem ser aplicadas. #45 (Auth/Turnstile/celular), #46 (EXIF/fotos), #47 (rate limiting/quotas) e #48 (baixa severidade) seguem como nas auditorias anteriores, sem regressão observada.
- **CI com permissão de workflow bloqueada.** O endurecimento do CI está pronto localmente e o patch está com o proprietário; falta ele aplicar manualmente ou conceder a permissão de workflow à conexão para o reenvio. Nenhum valor de token consta deste relatório.

## PRs de correção abertos a partir desta auditoria

Referidos pelo título, sem número inventado; nenhum deles ativa proteção em produção por si só, e nenhum foi mergeado sem revisão do proprietário.

- **Limpeza do estado de identidade na troca e na saída da conta** (A1).
- **Sinalização de falha no `signOut`** (A2).
- **Migration preparada da cerca de exclusão no Storage** (A3) — não aplicar antes do baseline da issue #44.
- **Correção preparada da URL assinada após moderação** (A4) — mesmo portão do A3.
- **Endurecimento da meta-CSP do Android** (A5).
- **Restrição do `connect-src` às origens exatas** (A6).
- **Ajustes de HSTS, ACAO, COOP e CORP** (A7) — valem ao vivo após merge e deploy.
- **Validação conjunta do par de flags do orçamento de foto** (A8).
- **Comprimento mínimo do segredo de push na inicialização** (A9) — push segue não ativado.
- **Guarda contra execução dos SQLs históricos** (A11).
- **A10 (lockfile Python)** ficou excluído por decisão do proprietário e **A12 (grupo informativo)** ficou para a ativação; nenhum PR foi aberto para esses dois itens.

## Verificado e limpo

- **XSS:** nenhum sink de HTML bruto ou avaliação de código em produção; texto de usuário sempre escapado pela interface, confirmado ao vivo com payloads benignos exibidos como texto literal. Nenhum XSS novo.
- **SQLi/injeção:** filtros somente com valores validados e SQL parametrizado; payloads benignos salvos e exibidos como texto literal, sem efeito. Nenhum SQLi novo.
- **IDOR/autorização:** toda escrita exige identidade validada; o cliente não envia autoria, status ou contadores; voto e mudança de status somente por RPC; sem IDOR por parâmetro de RPC. Nenhum IDOR novo.
- **Banco:** RLS em todas as tabelas das migrations, nenhuma policy de escrita aberta no estado final, funções `SECURITY DEFINER` com `search_path` vazio e revokes, executor de exclusão exclusivo do papel de serviço.
- **Regressões #92–#97:** nenhuma regressão de segurança observada no escopo auditado; a única regressão ao vivo foi a do #95, de comportamento de interface, já corrigida pelo PR #98 integrado.
- **Segredos:** nenhuma chave privada ou credencial administrativa no cliente nem neste relatório; a chave pública do provedor é pública por desenho.

## Limitações e próximos passos

Limitações: auditoria estática do clone somada à verificação ao vivo limitada descrita acima. **O estado remoto do Supabase não foi verificado** — flags reais dos builds publicados, painel do provedor de Auth, grants/policies reais de produção e comportamento HTTP do Storage seguem fora do alcance desta auditoria. **Não houve testes HTTP em staging** nesta rodada. Os testes automatizados **não foram todos executados no ambiente da auditoria**; cada PR de correção traz as validações próprias do seu escopo, e este relatório não afirma execução integral da suíte. Conclusões de “não ativo” valem para os defaults do código, a documentação datada e o comportamento ao vivo observado em 24/12; se alguma flag foi ligada em produção depois disso, este relatório não a detecta. Ao vivo, não foram testados limites acima de cinco tentativas de senha.

Próximos passos por decisão e operação do proprietário, não resolvíveis por PR isolado: executar o roteiro de ativação staging → produção, com backup restaurável demonstrado e reconciliação de baseline (#44) como portão para as migrations preparadas; conta/widget Cloudflare e segredo no provedor de Auth com distribuição web/Android antes de exigir CAPTCHA (#45); decisão sobre verificação de posse do celular; ativação do gate de fotos e inventário do acervo legado (#46); login do limitador e teste de carga/pool antes de ligar o rate limiting (#47); decisões de produto sobre coordenadas exatas, identificador do autor no caminho da foto e origem de staging na CSP (#48); aplicação do patch de CI endurecido; e revisão/merge dos PRs desta rodada e do PR #96, com validação ao vivo após cada merge.
