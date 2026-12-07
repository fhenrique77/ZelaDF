-- Habilita RLS em zeladf_private.push_status_event_claims, a única tabela
-- criada sem ele: todas as demais têm RLS ativado. A tabela já revoga
-- todos os privilégios de PUBLIC, anon e authenticated e só é acessada pela
-- função claim_push_status_event (service_role), então o comportamento não
-- muda — o RLS passa a existir como segunda barreira caso um grant seja
-- concedido por engano no futuro.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE zeladf_private.push_status_event_claims ENABLE ROW LEVEL SECURITY;

COMMIT;
