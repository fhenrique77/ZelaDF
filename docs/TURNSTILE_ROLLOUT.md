# Turnstile — ativação e rollback

Estado: código preparado, desativado. Não exige conta Cloudflare para o build atual. Nenhuma alteração remota em Auth/DNS. Não é WAF.

1. Criar conta e widget gratuito no painel Cloudflare Turnstile. Usar widget separado para staging; autorizar somente hostnames necessários. Não autorizar localhost indiscriminadamente em widget de produção. Verificar a origem real do Capacitor Android e requisitos de WebView antes da ativação global; se incompatível, manter Auth sem CAPTCHA até solução coordenada.
2. No staging web, configurar VITE_TURNSTILE_ENABLED=true e VITE_TURNSTILE_SITE_KEY (pública) e publicar candidato. Configurar secret correspondente **somente** no painel Supabase Auth > Bot and Abuse Protection, provider Turnstile; nunca em VITE_, Git ou logs. Ativar CAPTCHA exclusivamente em staging inicialmente.
3. Ensaiar envio/reenvio de OTP, verificação OTP, cadastro/login celular, autofill, expiração, token reutilizado, falha de rede/CSP e Google PKCE. Confirmar que chamadas diretas de Auth sem token/invalidado são negadas pelo provedor. O cliente encaminha token novo inclusive na verificação OTP; confirmar semântica do endpoint real. Validar browser e Android instalado (host, cookies e challenge) com usuários sintéticos; nenhuma chave de teste em produção.
4. Atualizar privacidade pública e distribuir versões compatíveis web/Android antes de ativar globalmente no Supabase de produção. Clientes antigos sem token podem deixar de autenticar. Não prometer CAPTCHA para OAuth nem substituir os controles de SMS, recuperação, senha, rate limiting e antifraude. Não habilitar WAF/Cloudflare DNS nesta etapa.
5. Rollback: desligar exigência de CAPTCHA no Auth **antes** de desligar flag do cliente; republicar frontend, validar login; não trocar segredo sem coordenação. Não expor ou copiar tokens para logs.

Referências oficiais:
- https://supabase.com/docs/guides/auth/auth-captcha
- https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
- https://developers.cloudflare.com/turnstile/reference/content-security-policy/
- https://developers.cloudflare.com/turnstile/troubleshooting/testing/
- https://developers.cloudflare.com/turnstile/get-started/mobile-implementation/
