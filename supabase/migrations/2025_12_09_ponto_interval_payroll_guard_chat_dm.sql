-- ==============================================================================
-- FLOW RH - MIGRATION 11: INTEGRIDADE DO PONTO (INTERVALO MÍNIMO 10 MIN),
-- EXCLUSÃO DE SUPER ADMIN NA FOLHA DE PAGAMENTO E CONSOLIDAÇÃO DE DMS NO CHAT
-- Arquivo: supabase/migrations/2025_12_09_ponto_interval_payroll_guard_chat_dm.sql
-- ==============================================================================
-- Seguro para execução repetida (idempotente) em bancos Supabase já existentes.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. PONTO ELETRÔNICO: INTERVALO MÍNIMO DE 10 MINUTOS ENTRE BATIDAS PELA CÂMERA
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_time_records_company_user_ts
  ON public.time_records (company_id, user_id, timestamp DESC);

CREATE OR REPLACE FUNCTION public.fn_enforce_time_record_min_interval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_last_ts TIMESTAMPTZ;
  v_diff_seconds NUMERIC;
BEGIN
  -- Ajustes manuais de RH/gestor não sofrem bloqueio de cooldown
  IF NEW.capture_method = 'manual' THEN
    RETURN NEW;
  END IF;

  SELECT tr.timestamp
    INTO v_last_ts
    FROM public.time_records tr
   WHERE tr.company_id = NEW.company_id
     AND tr.user_id = NEW.user_id
     AND tr.id IS DISTINCT FROM NEW.id
     AND tr.timestamp <= NEW.timestamp
   ORDER BY tr.timestamp DESC
   LIMIT 1;

  IF v_last_ts IS NOT NULL THEN
    v_diff_seconds := EXTRACT(EPOCH FROM (NEW.timestamp - v_last_ts));
    IF v_diff_seconds >= 0 AND v_diff_seconds < 600 THEN
      RAISE EXCEPTION 'Intervalo mínimo de 10 minutos entre registros de ponto não atingido (% segundos desde a última batida).',
        ROUND(v_diff_seconds);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_time_record_min_interval ON public.time_records;
CREATE TRIGGER trg_enforce_time_record_min_interval
  BEFORE INSERT ON public.time_records
  FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_time_record_min_interval();

-- ------------------------------------------------------------------------------
-- 2. FOLHA DE PAGAMENTO: PROIBIR HOLERITES PARA USUÁRIOS SUPER ADMIN
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_payslips_company_period_status
  ON public.payslips (company_id, payroll_period_id, status);

CREATE OR REPLACE FUNCTION public.fn_prevent_super_admin_payslip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_role user_role;
BEGIN
  SELECT u.role
    INTO v_user_role
    FROM public.users u
   WHERE u.id = NEW.user_id
   LIMIT 1;

  IF v_user_role = 'super_admin' THEN
    RAISE EXCEPTION 'Usuários Super Admin não são membros da folha de pagamento e não podem possuir holerites emitidos.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_super_admin_payslip ON public.payslips;
CREATE TRIGGER trg_prevent_super_admin_payslip
  BEFORE INSERT OR UPDATE OF user_id ON public.payslips
  FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_super_admin_payslip();

-- Remove eventuais holerites legados vinculados indevidamente a contas super_admin
DELETE FROM public.payslips p
 USING public.users u
 WHERE p.user_id = u.id
   AND u.role = 'super_admin';

-- ------------------------------------------------------------------------------
-- 3. CHAT CORPORATIVO: ÍNDICES E CONSOLIDAÇÃO IDEMPOTENTE DE DMS DUPLICADAS
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_chat_channels_company_type
  ON public.chat_channels (company_id, type);

CREATE INDEX IF NOT EXISTS idx_chat_participants_email_lower
  ON public.chat_participants (lower(user_email));

-- Normaliza e-mails em chat_participants para minúsculas (evita DMs duplicadas por caixa alta/baixa)
UPDATE public.chat_participants
   SET user_email = lower(trim(user_email))
 WHERE user_email <> lower(trim(user_email))
   AND NOT EXISTS (
     SELECT 1
       FROM public.chat_participants dup
      WHERE dup.channel_id = public.chat_participants.channel_id
        AND dup.user_email = lower(trim(public.chat_participants.user_email))
        AND dup.id <> public.chat_participants.id
   );

-- Consolida canais DM duplicados com exatamente o mesmo par de participantes na mesma empresa
DO $$
DECLARE
  v_group RECORD;
  v_primary_id UUID;
  v_dup_id UUID;
BEGIN
  FOR v_group IN
    WITH dm_signatures AS (
      SELECT
        c.id AS channel_id,
        c.company_id,
        c.created_at,
        string_agg(DISTINCT lower(trim(p.user_email)), '|' ORDER BY lower(trim(p.user_email))) AS pair_signature,
        COUNT(DISTINCT lower(trim(p.user_email))) AS member_count
      FROM public.chat_channels c
      JOIN public.chat_participants p ON p.channel_id = c.id
      WHERE c.type = 'dm'
      GROUP BY c.id, c.company_id, c.created_at
    )
    SELECT
      company_id,
      pair_signature,
      array_agg(channel_id ORDER BY created_at ASC, channel_id ASC) AS channel_ids
    FROM dm_signatures
    WHERE member_count = 2
    GROUP BY company_id, pair_signature
    HAVING COUNT(*) > 1
  LOOP
    v_primary_id := v_group.channel_ids[1];
    FOREACH v_dup_id IN ARRAY v_group.channel_ids[2:array_length(v_group.channel_ids, 1)]
    LOOP
      -- Move mensagens do canal duplicado para o canal principal antes de excluir o duplicado
      UPDATE public.chat_messages
         SET channel_id = v_primary_id
       WHERE channel_id = v_dup_id;

      DELETE FROM public.chat_channels
       WHERE id = v_dup_id;
    END LOOP;
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 4. AUDITORIA AUTOMÁTICA FINAL DE RLS (TODAS AS TABELAS DE public)
-- ------------------------------------------------------------------------------
SELECT
  t.tablename AS tabela,
  t.rowsecurity AS rls_ativado,
  COUNT(p.policyname) AS total_politicas,
  COALESCE(BOOL_OR(p.qual = 'true' OR p.with_check = 'true'), false) AS possui_regra_permissiva_true
FROM pg_tables t
LEFT JOIN pg_policies p
  ON p.schemaname = t.schemaname
 AND p.tablename = t.tablename
WHERE t.schemaname = 'public'
GROUP BY t.tablename, t.rowsecurity
ORDER BY t.tablename;
