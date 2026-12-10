-- ==============================================================================
-- FLOW RH - MIGRATION 08: GOVERNANÇA MULTI-TENANT, CONVITES COM LINK ÚNICO,
-- REVOGAÇÃO IMEDIATA DE SESSÕES, AUDITORIA DE MODO SUPORTE E VALIDAÇÃO
-- OBRIGATÓRIA DE FOTO REAL DA CÂMERA NO PONTO ELETRÔNICO
-- Arquivo: supabase/migrations/2025_11_27_tenant_governance_invites_camera_validation.sql
-- ==============================================================================
-- Seguro para execução repetida (idempotente) em bancos Supabase já existentes.
-- Cole e execute diretamente no SQL Editor do Supabase Dashboard ou via CLI.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. GOVERNANÇA POR TENANT EM public.companies
-- ------------------------------------------------------------------------------
ALTER TABLE public.companies
    ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS inactivation_date DATE,
    ADD COLUMN IF NOT EXISTS inactivation_reason TEXT,
    ADD COLUMN IF NOT EXISTS plan_name TEXT NOT NULL DEFAULT 'Enterprise',
    ADD COLUMN IF NOT EXISTS max_seats INT NOT NULL DEFAULT 50,
    ADD COLUMN IF NOT EXISTS restrict_email_domain BOOLEAN NOT NULL DEFAULT false;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'companies_max_seats_positive_check'
    ) THEN
        ALTER TABLE public.companies
            ADD CONSTRAINT companies_max_seats_positive_check CHECK (max_seats > 0);
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. SEGURANÇA DE LOGIN, BLOQUEIO TEMPORÁRIO E REVOGAÇÃO EM public.users
-- ------------------------------------------------------------------------------
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS session_revoked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_company_active
    ON public.users (company_id, active);

-- ------------------------------------------------------------------------------
-- 3. CONVITES COM LINK ÚNICO E EXPIRAÇÃO EM public.invitations
-- ------------------------------------------------------------------------------
ALTER TABLE public.invitations
    ADD COLUMN IF NOT EXISTS department TEXT DEFAULT 'Operações',
    ADD COLUMN IF NOT EXISTS token TEXT,
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '48 hours'),
    ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;

-- Atualiza constraint de status para incluir 'expired'
DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    SELECT c.conname INTO v_constraint_name
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'invitations'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%';

    IF v_constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.invitations DROP CONSTRAINT %I', v_constraint_name);
    END IF;

    ALTER TABLE public.invitations
        ADD CONSTRAINT invitations_status_check
        CHECK (status IN ('pending', 'accepted', 'cancelled', 'expired'));
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_token_unique
    ON public.invitations (token)
    WHERE token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_invitations_company_email
    ON public.invitations (company_id, lower(email));

-- Função segura (RPC) para validar link único de convite sem expor a tabela inteira
CREATE OR REPLACE FUNCTION public.verify_invitation_token(p_token TEXT)
RETURNS TABLE (
    id UUID,
    company_id UUID,
    company_name TEXT,
    company_segment TEXT,
    email TEXT,
    role user_role,
    department TEXT,
    invited_by TEXT,
    expires_at TIMESTAMPTZ,
    status VARCHAR(20)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
        RETURN;
    END IF;

    -- Marca convites vencidos automaticamente
    UPDATE public.invitations inv
       SET status = 'expired',
           token = NULL
     WHERE inv.status = 'pending'
       AND inv.expires_at <= now();

    RETURN QUERY
    SELECT
        i.id,
        i.company_id,
        c.name AS company_name,
        c.segment AS company_segment,
        i.email,
        i.role,
        i.department,
        i.invited_by,
        i.expires_at,
        i.status
    FROM public.invitations i
    JOIN public.companies c ON c.id = i.company_id
    WHERE i.token = trim(p_token)
      AND i.status = 'pending'
      AND i.expires_at > now()
      AND c.active = true
    LIMIT 1;
END;
$$;

-- Função segura (RPC) para consumir o token de convite (uso único)
CREATE OR REPLACE FUNCTION public.consume_invitation_token(p_token TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_updated INT;
BEGIN
    IF p_token IS NULL OR length(trim(p_token)) < 16 THEN
        RETURN false;
    END IF;

    UPDATE public.invitations
       SET status = 'accepted',
           accepted_at = now(),
           token = NULL
     WHERE token = trim(p_token)
       AND status = 'pending'
       AND expires_at > now();

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated > 0;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_invitation_token(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_invitation_token(TEXT) TO authenticated;

-- ------------------------------------------------------------------------------
-- 4. AUDITORIA IMUTÁVEL DO MODO SUPORTE (SUPER ADMIN)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.support_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    admin_name TEXT NOT NULL,
    admin_email TEXT NOT NULL,
    target_company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    target_company_name TEXT NOT NULL,
    action TEXT NOT NULL,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_audit_logs_timestamp
    ON public.support_audit_logs (timestamp DESC);

ALTER TABLE public.support_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "RLS_support_audit_logs_select" ON public.support_audit_logs;
CREATE POLICY "RLS_support_audit_logs_select"
    ON public.support_audit_logs
    FOR SELECT
    USING (public.get_auth_role() = 'super_admin');

DROP POLICY IF EXISTS "RLS_support_audit_logs_insert" ON public.support_audit_logs;
CREATE POLICY "RLS_support_audit_logs_insert"
    ON public.support_audit_logs
    FOR INSERT
    WITH CHECK (
        public.get_auth_role() = 'super_admin'
        AND admin_id = auth.uid()
    );

-- ------------------------------------------------------------------------------
-- 5. VALIDAÇÃO OBRIGATÓRIA DE FOTO REAL DA CÂMERA EM public.time_records
-- ------------------------------------------------------------------------------
ALTER TABLE public.time_records
    ADD COLUMN IF NOT EXISTS capture_method VARCHAR(20) NOT NULL DEFAULT 'camera',
    ADD COLUMN IF NOT EXISTS photo_verified BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS photo_captured_at TIMESTAMPTZ;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'time_records_capture_method_check'
    ) THEN
        ALTER TABLE public.time_records
            ADD CONSTRAINT time_records_capture_method_check
            CHECK (capture_method IN ('camera', 'manual'));
    END IF;
END $$;

-- Trigger no banco que bloqueia qualquer registro de ponto sem imagem real da câmera
CREATE OR REPLACE FUNCTION public.fn_validate_time_record_photo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_role user_role;
    v_photo TEXT;
BEGIN
    -- Em edições (UPDATE), impede adulteração dos campos de verificação de foto
    IF TG_OP = 'UPDATE' THEN
        NEW.capture_method := OLD.capture_method;
        NEW.photo_verified := OLD.photo_verified;
        NEW.face_verified := OLD.face_verified;
        NEW.photo_captured_at := OLD.photo_captured_at;
        NEW.face_photo := OLD.face_photo;
        RETURN NEW;
    END IF;

    -- Inclusão manual administrativa (somente supervisor, gestor de RH ou super admin)
    IF NEW.capture_method = 'manual' THEN
        IF auth.uid() IS NOT NULL THEN
            v_caller_role := public.get_auth_role();
            IF v_caller_role IS NULL OR v_caller_role NOT IN ('supervisor', 'hr_manager', 'super_admin') THEN
                RAISE EXCEPTION 'Apenas gestores autorizados podem registrar ponto manual sem foto da câmera.';
            END IF;
        END IF;

        NEW.face_photo := NULL;
        NEW.photo_verified := false;
        NEW.face_verified := false;
        NEW.photo_captured_at := NULL;
        RETURN NEW;
    END IF;

    -- Batida normal de ponto: exige imagem real em base64 (JPEG/PNG/WebP) ou caminho verificado no bucket ponto-fotos
    v_photo := COALESCE(trim(NEW.face_photo), '');
    IF v_photo = '' THEN
        RAISE EXCEPTION 'Foto obrigatória: o registro de ponto não pode ser salvo com imagem vazia ou nula.';
    END IF;

    IF NOT (
        (
            v_photo ~ '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$'
            AND length(v_photo) >= 1500
        )
        OR v_photo ~ '^ponto-fotos/[a-zA-Z0-9._/-]+\.(jpg|jpeg|png|webp)$'
    ) THEN
        RAISE EXCEPTION 'Imagem inválida: é obrigatório capturar uma foto real pela câmera (links externos ou avatares de perfil não são permitidos).';
    END IF;

    NEW.capture_method := 'camera';
    NEW.face_photo := v_photo;
    NEW.photo_verified := true;
    NEW.face_verified := true;
    NEW.photo_captured_at := COALESCE(NEW.photo_captured_at, now());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_time_record_photo ON public.time_records;
CREATE TRIGGER trg_validate_time_record_photo
    BEFORE INSERT OR UPDATE ON public.time_records
    FOR EACH ROW EXECUTE FUNCTION public.fn_validate_time_record_photo();

-- ------------------------------------------------------------------------------
-- 6. GOVERNANÇA AUTOMÁTICA: DOMÍNIO, LICENÇAS (SEATS) E REVOGAÇÃO DE SESSÕES
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_enforce_tenant_governance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_company RECORD;
    v_email_domain TEXT;
    v_expected_domain TEXT;
    v_active_seats INT;
BEGIN
    SELECT id, active, domain, restrict_email_domain, max_seats
      INTO v_company
      FROM public.companies
     WHERE id = NEW.company_id;

    IF v_company IS NULL THEN
        RAISE EXCEPTION 'Organização (company_id) inválida.';
    END IF;

    -- Restrição de domínio corporativo
    IF v_company.restrict_email_domain = true AND COALESCE(trim(v_company.domain), '') <> '' THEN
        v_email_domain := lower(split_part(trim(NEW.email), '@', 2));
        v_expected_domain := lower(regexp_replace(trim(v_company.domain), '^(https?://)?(www\.)?@?', ''));
        v_expected_domain := split_part(v_expected_domain, '/', 1);

        IF v_email_domain <> v_expected_domain THEN
            RAISE EXCEPTION 'Política da organização exige e-mail corporativo no domínio @%.', v_expected_domain;
        END IF;
    END IF;

    -- Controle de limite de licenças (seats) em public.users
    IF TG_TABLE_NAME = 'users' AND NEW.active = true AND NEW.role <> 'super_admin' THEN
        IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.active = false) THEN
            SELECT count(*)
              INTO v_active_seats
              FROM public.users
             WHERE company_id = NEW.company_id
               AND active = true
               AND role <> 'super_admin'
               AND id <> NEW.id;

            IF v_active_seats >= v_company.max_seats THEN
                RAISE EXCEPTION 'Limite de licenças do plano atingido (% colaboradores ativos).', v_company.max_seats;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_governance_users ON public.users;
CREATE TRIGGER trg_enforce_governance_users
    BEFORE INSERT OR UPDATE OF email, active, company_id ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_tenant_governance();

DROP TRIGGER IF EXISTS trg_enforce_governance_invitations ON public.invitations;
CREATE TRIGGER trg_enforce_governance_invitations
    BEFORE INSERT OR UPDATE OF email, company_id ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_tenant_governance();

-- Revogação imediata de sessões ao inativar empresa ou usuário / alterar perfil RBAC
CREATE OR REPLACE FUNCTION public.fn_revoke_company_sessions_on_inactivation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.active = true AND NEW.active = false THEN
        UPDATE public.users
           SET session_revoked_at = now()
         WHERE company_id = NEW.id
           AND role <> 'super_admin';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_revoke_company_sessions ON public.companies;
CREATE TRIGGER trg_revoke_company_sessions
    AFTER UPDATE OF active ON public.companies
    FOR EACH ROW EXECUTE FUNCTION public.fn_revoke_company_sessions_on_inactivation();

CREATE OR REPLACE FUNCTION public.fn_revoke_user_sessions_on_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (OLD.active = true AND NEW.active = false) OR (OLD.role <> NEW.role) THEN
        NEW.session_revoked_at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_revoke_user_sessions ON public.users;
CREATE TRIGGER trg_revoke_user_sessions
    BEFORE UPDATE OF active, role ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.fn_revoke_user_sessions_on_change();

-- ------------------------------------------------------------------------------
-- 7. ATUALIZAÇÃO DE POLÍTICAS RLS (CONVITES E PONTO ELETRÔNICO)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "RLS_invitations_manage" ON public.invitations;
CREATE POLICY "RLS_invitations_manage"
    ON public.invitations
    FOR ALL
    USING (
        public.get_auth_role() = 'super_admin'
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    )
    WITH CHECK (
        public.get_auth_role() = 'super_admin'
        OR (
            company_id = public.get_auth_company_id()
            AND (
                (public.is_admin_or_manager() AND role <> 'super_admin')
                OR (public.get_auth_role() = 'supervisor' AND role IN ('collaborator', 'supervisor'))
            )
        )
    );

DROP POLICY IF EXISTS "RLS_time_records_insert" ON public.time_records;
CREATE POLICY "RLS_time_records_insert"
    ON public.time_records
    FOR INSERT
    WITH CHECK (
        (
            user_id = auth.uid()
            AND company_id = public.get_auth_company_id()
            AND capture_method = 'camera'
            AND face_photo IS NOT NULL
            AND length(trim(face_photo)) >= 1500
        )
        OR (
            company_id = public.get_auth_company_id()
            AND public.is_supervisor_or_above()
            AND capture_method = 'manual'
        )
        OR (
            public.get_auth_role() = 'super_admin'
        )
    );

-- ------------------------------------------------------------------------------
-- 8. BUCKET PRIVADO PARA FOTOS DE PONTO (OPCIONAL PARA ARQUIVAMENTO)
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'ponto-fotos',
    'ponto-fotos',
    false,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Storage_ponto_fotos_read" ON storage.objects;
CREATE POLICY "Storage_ponto_fotos_read"
    ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'ponto-fotos'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR public.is_supervisor_or_above()
        )
    );

DROP POLICY IF EXISTS "Storage_ponto_fotos_insert" ON storage.objects;
CREATE POLICY "Storage_ponto_fotos_insert"
    ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'ponto-fotos'
        AND auth.role() = 'authenticated'
        AND auth.uid()::text = (storage.foldername(name))[1]
    );

-- ------------------------------------------------------------------------------
-- 9. REALTIME PARA NOVAS TABELAS
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.invitations;
    EXCEPTION WHEN undefined_object OR duplicate_object THEN null;
    END;
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.companies;
    EXCEPTION WHEN undefined_object OR duplicate_object THEN null;
    END;
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.users;
    EXCEPTION WHEN undefined_object OR duplicate_object THEN null;
    END;
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.support_audit_logs;
    EXCEPTION WHEN undefined_object OR duplicate_object THEN null;
    END;
END $$;
