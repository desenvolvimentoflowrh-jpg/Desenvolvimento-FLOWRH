-- ==============================================================================
-- FLOW RH - MIGRATION 10: MÓDULO FLOW IA MULTI-TENANT
-- (PROVEDORES MULTI-MODELO, API KEYS CRIPTOGRAFADAS, SKILLS .MD E CONVERSAS)
-- Arquivo: supabase/migrations/2025_11_29_flow_ai_multitenant.sql
-- ==============================================================================
-- Seguro para execução repetida (idempotente) em bancos Supabase já existentes.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. TABELAS MULTI-TENANT DO FLOW IA
-- ------------------------------------------------------------------------------

-- 1.1 Configuração individual de provedor de IA e API Key criptografada (AES-256-GCM) por empresa
CREATE TABLE IF NOT EXISTS public.flow_ai_company_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'gemini' CHECK (provider IN ('gemini', 'openai', 'anthropic')),
  model_name TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
  api_key_encrypted TEXT,
  api_key_iv TEXT,
  api_key_tag TEXT,
  api_key_hint TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1.2 Agentes / Skills em arquivos Markdown (.md) por empresa com controle granular de acesso
CREATE TABLE IF NOT EXISTS public.flow_ai_skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Análise de RH',
  file_name TEXT NOT NULL DEFAULT 'skill.md',
  markdown_content TEXT NOT NULL,
  trigger_keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_active BOOLEAN NOT NULL DEFAULT true,
  access_scope TEXT NOT NULL DEFAULT 'all_company' CHECK (access_scope IN ('all_company', 'roles', 'specific_users')),
  allowed_roles TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  allowed_user_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_flow_ai_skill_slug UNIQUE (company_id, slug)
);

-- 1.3 Sessões de conversa com encerramento irreversível por política imutável (active / terminated)
CREATE TABLE IF NOT EXISTS public.flow_ai_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'agent')),
  skill_id UUID REFERENCES public.flow_ai_skills(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'Nova análise',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'terminated')),
  termination_reason TEXT,
  terminated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1.4 Histórico de mensagens das conversas do Flow IA
CREATE TABLE IF NOT EXISTS public.flow_ai_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.flow_ai_conversations(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  resolved_skill_id UUID REFERENCES public.flow_ai_skills(id) ON DELETE SET NULL,
  resolved_skill_name TEXT,
  provider TEXT,
  model_name TEXT,
  data_sources_used TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_termination_notice BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 2. ÍNDICES DE PERFORMANCE MULTI-TENANT
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_flow_ai_configs_company
  ON public.flow_ai_company_configs(company_id);

CREATE INDEX IF NOT EXISTS idx_flow_ai_skills_company
  ON public.flow_ai_skills(company_id, is_active);

CREATE INDEX IF NOT EXISTS idx_flow_ai_conversations_user
  ON public.flow_ai_conversations(company_id, user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_flow_ai_messages_conv
  ON public.flow_ai_messages(conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_flow_ai_messages_company
  ON public.flow_ai_messages(company_id);

-- ------------------------------------------------------------------------------
-- 3. TRIGGER DE UPDATED_AT & IMUTABILIDADE DE CONVERSAS ENCERRADAS
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_flow_ai_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_flow_ai_configs_updated_at ON public.flow_ai_company_configs;
CREATE TRIGGER trg_flow_ai_configs_updated_at
  BEFORE UPDATE ON public.flow_ai_company_configs
  FOR EACH ROW EXECUTE FUNCTION public.fn_flow_ai_touch_updated_at();

DROP TRIGGER IF EXISTS trg_flow_ai_skills_updated_at ON public.flow_ai_skills;
CREATE TRIGGER trg_flow_ai_skills_updated_at
  BEFORE UPDATE ON public.flow_ai_skills
  FOR EACH ROW EXECUTE FUNCTION public.fn_flow_ai_touch_updated_at();

-- Impede reabertura de uma conversa que já foi encerrada ('terminated') pelas diretrizes de segurança
CREATE OR REPLACE FUNCTION public.fn_flow_ai_lock_terminated_conversation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'terminated' AND NEW.status <> 'terminated' THEN
    RAISE EXCEPTION 'Conversas encerradas pelas diretrizes imutáveis do Flow IA não podem ser reabertas.';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_flow_ai_conversations_lock ON public.flow_ai_conversations;
CREATE TRIGGER trg_flow_ai_conversations_lock
  BEFORE UPDATE ON public.flow_ai_conversations
  FOR EACH ROW EXECUTE FUNCTION public.fn_flow_ai_lock_terminated_conversation();

-- ------------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) ESTRITO POR TENANT + RBAC
-- ------------------------------------------------------------------------------
ALTER TABLE public.flow_ai_company_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flow_ai_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flow_ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flow_ai_messages ENABLE ROW LEVEL SECURITY;

-- 4.1 Config IA: Super Admin acessa todas as empresas; Gestor de RH acessa apenas a própria empresa
DROP POLICY IF EXISTS "flow_ai_configs_tenant_admin" ON public.flow_ai_company_configs;
CREATE POLICY "flow_ai_configs_tenant_admin"
  ON public.flow_ai_company_configs FOR ALL
  USING (
    public.is_super_admin()
    OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
  )
  WITH CHECK (
    public.is_super_admin()
    OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
  );

-- 4.2 Skills (.md): Colaboradores leem apenas skills ativas da própria empresa permitidas para seu perfil/ID;
-- Gestor de RH gerencia as skills da própria empresa; Super Admin gerencia todas
DROP POLICY IF EXISTS "flow_ai_skills_tenant_select" ON public.flow_ai_skills;
CREATE POLICY "flow_ai_skills_tenant_select"
  ON public.flow_ai_skills FOR SELECT
  USING (
    public.is_super_admin()
    OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
    OR (
      company_id = public.get_auth_company_id()
      AND is_active = true
      AND (
        access_scope = 'all_company'
        OR (access_scope = 'roles' AND public.get_auth_role()::text = ANY(allowed_roles))
        OR (access_scope = 'specific_users' AND auth.uid() = ANY(allowed_user_ids))
      )
    )
  );

DROP POLICY IF EXISTS "flow_ai_skills_tenant_manage" ON public.flow_ai_skills;
CREATE POLICY "flow_ai_skills_tenant_manage"
  ON public.flow_ai_skills FOR ALL
  USING (
    public.is_super_admin()
    OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
  )
  WITH CHECK (
    public.is_super_admin()
    OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
  );

-- 4.3 Conversas: estritamente do próprio usuário dentro da empresa ativa (Super Admin também pode operar na empresa selecionada)
DROP POLICY IF EXISTS "flow_ai_conversations_own" ON public.flow_ai_conversations;
CREATE POLICY "flow_ai_conversations_own"
  ON public.flow_ai_conversations FOR ALL
  USING (
    user_id = auth.uid()
    AND (public.is_super_admin() OR company_id = public.get_auth_company_id())
  )
  WITH CHECK (
    user_id = auth.uid()
    AND (public.is_super_admin() OR company_id = public.get_auth_company_id())
  );

-- 4.4 Mensagens: estritamente vinculadas a conversas do próprio usuário
DROP POLICY IF EXISTS "flow_ai_messages_own" ON public.flow_ai_messages;
CREATE POLICY "flow_ai_messages_own"
  ON public.flow_ai_messages FOR ALL
  USING (
    (public.is_super_admin() OR company_id = public.get_auth_company_id())
    AND EXISTS (
      SELECT 1 FROM public.flow_ai_conversations c
      WHERE c.id = conversation_id
        AND c.company_id = flow_ai_messages.company_id
        AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    (public.is_super_admin() OR company_id = public.get_auth_company_id())
    AND EXISTS (
      SELECT 1 FROM public.flow_ai_conversations c
      WHERE c.id = conversation_id
        AND c.company_id = flow_ai_messages.company_id
        AND c.user_id = auth.uid()
    )
  );

-- ------------------------------------------------------------------------------
-- 5. BUCKET PRIVADO DE COFRE/FALLBACK NO STORAGE (EXCLUSIVO SERVICE ROLE)
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'flow-ai-vault',
  'flow-ai-vault',
  false,
  5242880,
  ARRAY['application/json', 'text/markdown', 'text/plain']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
