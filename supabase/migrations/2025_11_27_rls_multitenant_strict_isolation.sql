-- ==============================================================================
-- FLOW RH - MIGRATION 09: ISOLAMENTO ESTRITO MULTI-TENANT VIA ROW LEVEL SECURITY
-- Arquivo: supabase/migrations/2025_11_27_rls_multitenant_strict_isolation.sql
-- ==============================================================================
-- Garante que TODAS as tabelas do schema public tenham RLS ativado e políticas
-- explícitas de SELECT, INSERT, UPDATE e DELETE restritas por company_id
-- (tenant do usuário autenticado), removendo qualquer política permissiva
-- antiga (como USING (true)) e impedindo escalação de privilégio ou troca
-- indevida de empresa.
--
-- Seguro para execução repetida (idempotente) diretamente no SQL Editor do Supabase.
-- ==============================================================================

-- Garante compatibilidade caso a Migration 08 ainda não tenha sido executada
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

-- ------------------------------------------------------------------------------
-- 1. FUNÇÕES HELPER DE SEGURANÇA (SECURITY DEFINER + SEARCH_PATH TRAVADO)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_auth_company_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT u.company_id
      FROM public.users u
      JOIN public.companies c ON c.id = u.company_id
     WHERE u.id = auth.uid()
       AND u.active = true
       AND (c.active = true OR u.role = 'super_admin')
     LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_auth_role()
RETURNS user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT u.role
      FROM public.users u
     WHERE u.id = auth.uid()
       AND u.active = true
     LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_auth_email()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT lower(u.email)
      FROM public.users u
     WHERE u.id = auth.uid()
       AND u.active = true
     LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(public.get_auth_role() = 'super_admin', false);
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_manager()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(public.get_auth_role() IN ('hr_manager', 'super_admin'), false);
$$;

CREATE OR REPLACE FUNCTION public.is_supervisor_or_above()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(public.get_auth_role() IN ('supervisor', 'hr_manager', 'super_admin'), false);
$$;

-- Helper para verificar pertencimento do canal de chat ao company_id do usuário
CREATE OR REPLACE FUNCTION public.is_channel_in_auth_company(p_channel_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.chat_channels ch
         WHERE ch.id = p_channel_id
           AND (
               ch.company_id = public.get_auth_company_id()
               OR public.is_super_admin()
           )
    );
$$;

-- Helper para verificar se um user_id (texto da pasta no Storage) pertence ao mesmo company_id
CREATE OR REPLACE FUNCTION public.is_user_in_auth_company(p_user_id_text TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.is_super_admin()
        OR EXISTS (
            SELECT 1
              FROM public.users u
             WHERE u.id::text = p_user_id_text
               AND u.company_id = public.get_auth_company_id()
        );
$$;

-- ------------------------------------------------------------------------------
-- 2. ATIVAÇÃO DE RLS E LIMPEZA DE POLÍTICAS ANTIGAS EM TODAS AS TABELAS
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    v_table TEXT;
    v_pol RECORD;
    v_tables TEXT[] := ARRAY[
        'companies',
        'users',
        'invitations',
        'support_audit_logs',
        'onboarding_tasks',
        'onboarding_documents',
        'posts',
        'post_likes',
        'post_comments',
        'time_records',
        'ponto_ajustes',
        'ponto_audit_logs',
        'bank_logs',
        'goals',
        'trainings',
        'user_trainings',
        'competencies',
        'leadership_feedbacks',
        'chat_channels',
        'chat_participants',
        'chat_messages',
        'vacation_periods',
        'vacation_requests',
        'license_requests',
        'vacation_balances',
        'payroll_periods',
        'payslips',
        'payroll_earning_rules',
        'payroll_esocial_mapping',
        'payroll_company_settings',
        'payroll_bank_remittance_logs',
        'audit_logs',
        'user_consents',
        'lgpd_requests'
    ];
BEGIN
    FOREACH v_table IN ARRAY v_tables LOOP
        IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);

            -- Remove políticas anteriores para evitar acúmulo de regras permissivas (OR)
            FOR v_pol IN
                SELECT policyname
                  FROM pg_policies
                 WHERE schemaname = 'public'
                   AND tablename = v_table
            LOOP
                EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_table);
            END LOOP;
        END IF;
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 3. POLÍTICAS ESTRITAS DE ISOLAMENTO POR company_id + RBAC
-- ------------------------------------------------------------------------------

-- === 3.1 COMPANIES ===
CREATE POLICY "rls_companies_select" ON public.companies
    FOR SELECT
    USING (id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_companies_super_admin_write" ON public.companies
    FOR ALL
    USING (public.is_super_admin())
    WITH CHECK (public.is_super_admin());

-- === 3.2 USERS (Isolamento por company_id + bloqueio de auto-escalação) ===
CREATE POLICY "rls_users_select" ON public.users
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_users_update_self" ON public.users
    FOR UPDATE
    USING (id = auth.uid() AND company_id = public.get_auth_company_id())
    WITH CHECK (
        id = auth.uid()
        AND company_id = public.get_auth_company_id()
        AND role = public.get_auth_role()
        AND active = true
    );

CREATE POLICY "rls_users_manage_tenant" ON public.users
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND public.is_admin_or_manager()
            AND role <> 'super_admin'
        )
    );

-- === 3.3 INVITATIONS ===
CREATE POLICY "rls_invitations_tenant_manage" ON public.invitations
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (
                (public.is_admin_or_manager() AND role <> 'super_admin')
                OR (public.get_auth_role() = 'supervisor' AND role IN ('collaborator', 'supervisor'))
            )
        )
    );

-- === 3.4 SUPPORT AUDIT LOGS (Somente Super Admin, append-only) ===
DO $$ BEGIN
    IF to_regclass('public.support_audit_logs') IS NOT NULL THEN
        CREATE POLICY "rls_support_audit_logs_select" ON public.support_audit_logs
            FOR SELECT
            USING (public.is_super_admin());

        CREATE POLICY "rls_support_audit_logs_insert" ON public.support_audit_logs
            FOR INSERT
            WITH CHECK (public.is_super_admin() AND admin_id = auth.uid());
    END IF;
END $$;

-- === 3.5 ONBOARDING (TASKS & DOCUMENTS) ===
CREATE POLICY "rls_onboarding_tasks_tenant" ON public.onboarding_tasks
    FOR ALL
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    );

CREATE POLICY "rls_onboarding_documents_tenant" ON public.onboarding_documents
    FOR ALL
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    );

-- === 3.6 MURAL (POSTS, LIKES & COMMENTS) ===
CREATE POLICY "rls_posts_select" ON public.posts
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_posts_insert" ON public.posts
    FOR INSERT
    WITH CHECK (
        (company_id = public.get_auth_company_id() AND user_id = auth.uid())
        OR public.is_super_admin()
    );

CREATE POLICY "rls_posts_update" ON public.posts
    FOR UPDATE
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR company_id = public.get_auth_company_id()
    );

CREATE POLICY "rls_posts_delete" ON public.posts
    FOR DELETE
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    );

CREATE POLICY "rls_post_likes_select" ON public.post_likes
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_post_likes_write" ON public.post_likes
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND user_id = auth.uid())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND user_id = auth.uid())
    );

CREATE POLICY "rls_post_comments_select" ON public.post_comments
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_post_comments_insert" ON public.post_comments
    FOR INSERT
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND user_id = auth.uid())
    );

CREATE POLICY "rls_post_comments_modify" ON public.post_comments
    FOR UPDATE
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR company_id = public.get_auth_company_id()
    );

CREATE POLICY "rls_post_comments_delete" ON public.post_comments
    FOR DELETE
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    );

-- === 3.7 PONTO ELETRÔNICO, AJUSTES, AUDITORIA & BANCO DE HORAS ===
CREATE POLICY "rls_time_records_select" ON public.time_records
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_time_records_insert" ON public.time_records
    FOR INSERT
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND user_id = auth.uid()
            AND face_photo IS NOT NULL
            AND length(trim(face_photo)) >= 1500
        )
        OR (
            company_id = public.get_auth_company_id()
            AND public.is_supervisor_or_above()
        )
    );

CREATE POLICY "rls_time_records_update" ON public.time_records
    FOR UPDATE
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    );

CREATE POLICY "rls_time_records_delete" ON public.time_records
    FOR DELETE
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    );

CREATE POLICY "rls_ponto_ajustes_tenant" ON public.ponto_ajustes
    FOR ALL
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_ponto_audit_logs_select" ON public.ponto_audit_logs
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (target_user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_ponto_audit_logs_insert" ON public.ponto_audit_logs
    FOR INSERT
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    );

CREATE POLICY "rls_bank_logs_select" ON public.bank_logs
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_bank_logs_manage" ON public.bank_logs
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

-- === 3.8 PDI, TREINAMENTOS, COMPETÊNCIAS & FEEDBACKS ===
CREATE POLICY "rls_goals_tenant" ON public.goals
    FOR ALL
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_trainings_select" ON public.trainings
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_trainings_manage" ON public.trainings
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_user_trainings_tenant" ON public.user_trainings
    FOR ALL
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    );

CREATE POLICY "rls_competencies_tenant" ON public.competencies
    FOR ALL
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_leadership_feedbacks_select" ON public.leadership_feedbacks
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_leadership_feedbacks_manage" ON public.leadership_feedbacks
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above())
    );

-- === 3.9 CHAT CORPORATIVO (CORREÇÃO CRÍTICA: SEM USING (true) — ISOLADO POR company_id) ===
CREATE POLICY "rls_chat_channels_tenant" ON public.chat_channels
    FOR ALL
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin())
    WITH CHECK (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_chat_participants_tenant" ON public.chat_participants
    FOR ALL
    USING (public.is_channel_in_auth_company(channel_id))
    WITH CHECK (public.is_channel_in_auth_company(channel_id));

CREATE POLICY "rls_chat_messages_select" ON public.chat_messages
    FOR SELECT
    USING (
        public.is_channel_in_auth_company(channel_id)
        AND (
            public.is_super_admin()
            OR EXISTS (
                SELECT 1
                  FROM public.chat_participants cp
                 WHERE cp.channel_id = chat_messages.channel_id
                   AND lower(cp.user_email) = public.get_auth_email()
            )
            OR EXISTS (
                SELECT 1
                  FROM public.chat_channels ch
                 WHERE ch.id = chat_messages.channel_id
                   AND ch.company_id = public.get_auth_company_id()
                   AND ch.type = 'group'
            )
        )
    );

CREATE POLICY "rls_chat_messages_insert" ON public.chat_messages
    FOR INSERT
    WITH CHECK (
        public.is_channel_in_auth_company(channel_id)
        AND (
            public.is_super_admin()
            OR lower(sender_email) = public.get_auth_email()
        )
    );

-- === 3.10 FÉRIAS & LICENÇAS ===
CREATE POLICY "rls_vacation_periods_select" ON public.vacation_periods
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_vacation_periods_manage" ON public.vacation_periods
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_vacation_requests_select" ON public.vacation_requests
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_vacation_requests_insert" ON public.vacation_requests
    FOR INSERT
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND user_id = auth.uid())
    );

CREATE POLICY "rls_vacation_requests_update" ON public.vacation_requests
    FOR UPDATE
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR company_id = public.get_auth_company_id()
    );

CREATE POLICY "rls_license_requests_select" ON public.license_requests
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_license_requests_insert" ON public.license_requests
    FOR INSERT
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND user_id = auth.uid())
    );

CREATE POLICY "rls_license_requests_update" ON public.license_requests
    FOR UPDATE
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_vacation_balances_select" ON public.vacation_balances
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_supervisor_or_above())
        )
    );

CREATE POLICY "rls_vacation_balances_manage" ON public.vacation_balances
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

-- === 3.11 FOLHA DE PAGAMENTO & HOLERITES ===
CREATE POLICY "rls_payroll_periods_select" ON public.payroll_periods
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_payroll_periods_manage" ON public.payroll_periods
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_payslips_select" ON public.payslips
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    );

CREATE POLICY "rls_payslips_manage" ON public.payslips
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_payroll_rules_select" ON public.payroll_earning_rules
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_payroll_rules_manage" ON public.payroll_earning_rules
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_payroll_esocial_select" ON public.payroll_esocial_mapping
    FOR SELECT
    USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_payroll_esocial_manage" ON public.payroll_esocial_mapping
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_payroll_settings_select" ON public.payroll_company_settings
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_payroll_settings_manage" ON public.payroll_company_settings
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

CREATE POLICY "rls_payroll_remittance_manage" ON public.payroll_bank_remittance_logs
    FOR ALL
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    )
    WITH CHECK (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    );

-- === 3.12 AUDITORIA IMUTÁVEL & LGPD ===
CREATE POLICY "rls_audit_logs_select" ON public.audit_logs
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
        OR (
            company_id = public.get_auth_company_id()
            AND user_id = auth.uid()
            AND action LIKE 'LGPD%'
        )
    );

CREATE POLICY "rls_user_consents_self" ON public.user_consents
    FOR ALL
    USING (
        user_id = auth.uid()
        AND EXISTS (
            SELECT 1
              FROM public.users u
             WHERE u.id = user_consents.user_id
               AND u.company_id = public.get_auth_company_id()
        )
    )
    WITH CHECK (
        user_id = auth.uid()
        AND EXISTS (
            SELECT 1
              FROM public.users u
             WHERE u.id = user_consents.user_id
               AND u.company_id = public.get_auth_company_id()
        )
    );

CREATE POLICY "rls_user_consents_hr_select" ON public.user_consents
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            public.is_admin_or_manager()
            AND EXISTS (
                SELECT 1
                  FROM public.users u
                 WHERE u.id = user_consents.user_id
                   AND u.company_id = public.get_auth_company_id()
            )
        )
    );

CREATE POLICY "rls_lgpd_requests_tenant" ON public.lgpd_requests
    FOR ALL
    USING (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    )
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND (user_id = auth.uid() OR public.is_admin_or_manager())
        )
    );

-- ------------------------------------------------------------------------------
-- 3.13 SUPABASE STORAGE (ISOLAMENTO MULTI-TENANT EM BUCKETS PRIVADOS)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Storage_ponto_fotos_read" ON storage.objects;
CREATE POLICY "Storage_ponto_fotos_read" ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'ponto-fotos'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR (public.is_supervisor_or_above() AND public.is_user_in_auth_company((storage.foldername(name))[1]))
        )
    );

DROP POLICY IF EXISTS "Storage_ponto_fotos_insert" ON storage.objects;
CREATE POLICY "Storage_ponto_fotos_insert" ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'ponto-fotos'
        AND auth.role() = 'authenticated'
        AND auth.uid()::text = (storage.foldername(name))[1]
        AND public.get_auth_company_id() IS NOT NULL
    );

DROP POLICY IF EXISTS "Storage_ponto_read" ON storage.objects;
CREATE POLICY "Storage_ponto_read" ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'ponto-ajustes'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR (public.is_supervisor_or_above() AND public.is_user_in_auth_company((storage.foldername(name))[1]))
        )
    );

DROP POLICY IF EXISTS "Storage_ponto_insert" ON storage.objects;
CREATE POLICY "Storage_ponto_insert" ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'ponto-ajustes'
        AND auth.role() = 'authenticated'
        AND auth.uid()::text = (storage.foldername(name))[1]
        AND public.get_auth_company_id() IS NOT NULL
    );

DROP POLICY IF EXISTS "Storage_licencas_read" ON storage.objects;
CREATE POLICY "Storage_licencas_read" ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'licencas-docs'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR (public.is_supervisor_or_above() AND public.is_user_in_auth_company((storage.foldername(name))[1]))
        )
    );

DROP POLICY IF EXISTS "Storage_licencas_insert" ON storage.objects;
CREATE POLICY "Storage_licencas_insert" ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'licencas-docs'
        AND auth.role() = 'authenticated'
        AND auth.uid()::text = (storage.foldername(name))[1]
        AND public.get_auth_company_id() IS NOT NULL
    );

DROP POLICY IF EXISTS "Storage_onboarding_read" ON storage.objects;
CREATE POLICY "Storage_onboarding_read" ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'onboarding-docs'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR (public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1]))
        )
    );

DROP POLICY IF EXISTS "Storage_onboarding_insert" ON storage.objects;
CREATE POLICY "Storage_onboarding_insert" ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'onboarding-docs'
        AND auth.role() = 'authenticated'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR (public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1]))
        )
        AND public.get_auth_company_id() IS NOT NULL
    );

DROP POLICY IF EXISTS "Storage_holerites_read" ON storage.objects;
CREATE POLICY "Storage_holerites_read" ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'holerites-pdf'
        AND (
            auth.uid()::text = (storage.foldername(name))[1]
            OR (public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1]))
        )
    );

DROP POLICY IF EXISTS "Storage_holerites_insert" ON storage.objects;
CREATE POLICY "Storage_holerites_insert" ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'holerites-pdf'
        AND (
            (public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1]))
            OR auth.jwt() ->> 'role' = 'service_role'
        )
    );

-- ------------------------------------------------------------------------------
-- 4. VERIFICAÇÃO FINAL AUTOMÁTICA (AUDITORIA DE RLS APÓS EXECUÇÃO)
-- ------------------------------------------------------------------------------
-- Retorna o status de RLS de todas as tabelas do schema public para conferência:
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
