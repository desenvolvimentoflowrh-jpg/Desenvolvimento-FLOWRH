-- ==============================================================================
-- FLOW RH - MIGRATION COMPLETA DE CRIAÇÃO DO BANCO DE DADOS DO ZERO (SUPABASE)
-- Arquivo: supabase/schema_completo.sql
-- ==============================================================================
-- Script único, consolidado e 100% idempotente contendo TODAS as estruturas do
-- Flow RH para provisionar um projeto Supabase do zero em produção:
--   1. Extensões (pgcrypto, uuid-ossp)
--   2. Tipos Enumerados (ENUMs)
--   3. Todas as 38 tabelas Multi-Tenant (Core, Onboarding, Mural, Ponto, PDI,
--      Chat, Férias/Licenças, Folha/Holerites, Auditoria Imutável, LGPD e Flow IA)
--   4. Índices Multi-Tenant de performance (company_id)
--   5. Funções Helper de Segurança (SECURITY DEFINER + search_path travado)
--   6. Triggers de Auth, Governança, Revogação de Sessão, Foto da Câmera,
--      Cooldown de 10 min no Ponto, Proteção Super Admin na Folha, Lock de Chat Flow IA e LGPD
--   7. RPCs seguras para convites únicos com expiração
--   8. Row Level Security (RLS) estrito por company_id + RBAC em todas as 38 tabelas
--   9. Replicação Supabase Realtime
--  10. Buckets privados/públicos do Supabase Storage (incluindo flow-ai-vault) com isolamento por tenant
--  11. Seed inicial idempotente
--  12. Consulta automática de auditoria de RLS ao final da execução
--
-- COMO EXECUTAR:
--   Supabase Dashboard -> SQL Editor -> New query -> colar este arquivo -> Run.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- PARTE 1: EXTENSÕES
-- ------------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ------------------------------------------------------------------------------
-- PARTE 2: TIPOS ENUMERADOS
-- ------------------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE user_role AS ENUM ('collaborator', 'supervisor', 'hr_manager', 'super_admin');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE onboarding_status_type AS ENUM ('pendente', 'em_andamento', 'concluido');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE contract_status_type AS ENUM ('pendente', 'ativo');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE payroll_period_status AS ENUM ('aberto', 'processando', 'fechado', 'pago', 'cancelado');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE payslip_status AS ENUM ('rascunho', 'disponivel', 'visualizado', 'contestado');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE verba_type AS ENUM ('provento', 'desconto');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE calculation_type AS ENUM (
        'fixo', 'horista', 'percentual_salario', 'horas_extras_50', 'horas_extras_100',
        'noturno', 'insalubridade', 'periculosidade', 'dsr', 'ferias_gozo',
        'ferias_indenizada', 'decimo_terceiro', 'aviso_previo', 'outros'
    );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- ------------------------------------------------------------------------------
-- PARTE 3: EMPRESAS (MULTI-TENANT), USUÁRIOS, CONVITES E MODO SUPORTE
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    segment TEXT,
    logo_url TEXT,
    domain TEXT,
    cnpj VARCHAR(18) UNIQUE,
    razao_social TEXT,
    active BOOLEAN NOT NULL DEFAULT true,
    inactivation_date DATE,
    inactivation_reason TEXT,
    plan_name TEXT NOT NULL DEFAULT 'Enterprise',
    max_seats INT NOT NULL DEFAULT 50 CHECK (max_seats > 0),
    restrict_email_domain BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role user_role NOT NULL DEFAULT 'collaborator',
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    department TEXT,
    hire_date DATE DEFAULT CURRENT_DATE,
    avatar TEXT,
    points_balance NUMERIC(6,2) DEFAULT 0.00,
    active_streak INT DEFAULT 0,
    birth_date DATE,
    active BOOLEAN NOT NULL DEFAULT true,
    onboarding_status onboarding_status_type DEFAULT 'pendente',
    contract_status contract_status_type DEFAULT 'pendente',
    onboarding_start_date DATE,
    onboarding_end_date DATE,
    onboarding_observations TEXT,
    -- Dados Civis, Contratuais, Folha de Pagamento e Bancários (Admissão / Onboarding)
    cpf VARCHAR(14),
    rg VARCHAR(25),
    pis VARCHAR(20),
    phone VARCHAR(25),
    address TEXT,
    emergency_contact_name TEXT,
    emergency_contact_phone VARCHAR(25),
    job_title TEXT,
    cbo VARCHAR(10),
    contract_type VARCHAR(30) DEFAULT 'CLT',
    base_salary NUMERIC(12,2),
    monthly_hours INT DEFAULT 220,
    dependents_count INT DEFAULT 0,
    transport_voucher BOOLEAN DEFAULT false,
    meal_voucher NUMERIC(10,2) DEFAULT 0.00,
    health_plan BOOLEAN DEFAULT false,
    bank_code VARCHAR(10),
    bank_agency VARCHAR(15),
    bank_account VARCHAR(25),
    bank_account_type VARCHAR(20) DEFAULT 'corrente',
    pix_key TEXT,
    onboarding_tasks JSONB DEFAULT '[]'::jsonb,
    must_change_password BOOLEAN NOT NULL DEFAULT false,
    last_login_at TIMESTAMPTZ,
    locked_until TIMESTAMPTZ,
    failed_login_attempts INT NOT NULL DEFAULT 0,
    session_revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    role user_role NOT NULL DEFAULT 'collaborator',
    department TEXT DEFAULT 'Operações',
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'cancelled', 'expired')),
    token TEXT,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '48 hours'),
    accepted_at TIMESTAMPTZ,
    invited_by TEXT,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_token_unique
    ON public.invitations (token) WHERE token IS NOT NULL;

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

-- ------------------------------------------------------------------------------
-- PARTE 4: ONBOARDING, MURAL, PONTO ELETRÔNICO, PDI E CHAT
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.onboarding_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
    order_index INT NOT NULL DEFAULT 0,
    due_date DATE,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.onboarding_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    document_type VARCHAR(50) NOT NULL CHECK (document_type IN ('rg', 'cpf', 'cnh', 'comprovante_residencia', 'contrato', 'titulo_eleitor', 'carteira_trabalho', 'outros')),
    file_name TEXT NOT NULL,
    file_url TEXT NOT NULL,
    file_size INT,
    mime_type VARCHAR(100),
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'analyzed', 'rejected', 'approved')),
    ocr_data JSONB DEFAULT '{}'::jsonb,
    rejection_reason TEXT,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    validated_at TIMESTAMPTZ,
    validated_by UUID REFERENCES public.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    user_name TEXT,
    user_avatar TEXT,
    user_role TEXT,
    user_department TEXT,
    content TEXT NOT NULL,
    category VARCHAR(30) NOT NULL DEFAULT 'aviso' CHECK (category IN ('aviso', 'operacao', 'comemoracao', 'treinamento', 'destaque')),
    media_url TEXT,
    media_type VARCHAR(20) DEFAULT 'none' CHECK (media_type IN ('image', 'pdf', 'video', 'none')),
    is_pinned BOOLEAN NOT NULL DEFAULT false,
    is_edited BOOLEAN NOT NULL DEFAULT false,
    likes JSONB NOT NULL DEFAULT '[]'::jsonb,
    comments JSONB NOT NULL DEFAULT '[]'::jsonb,
    poll JSONB,
    badge_award JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.post_likes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_post_user_like UNIQUE (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.post_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    user_avatar TEXT,
    text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.time_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    user_name TEXT,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
    type VARCHAR(20) NOT NULL CHECK (type IN ('entrada', 'almoco_ida', 'almoco_volta', 'saida')),
    photo_url TEXT,
    face_photo TEXT,
    face_verified BOOLEAN NOT NULL DEFAULT false,
    capture_method VARCHAR(20) NOT NULL DEFAULT 'camera' CHECK (capture_method IN ('camera', 'manual')),
    photo_verified BOOLEAN NOT NULL DEFAULT false,
    photo_captured_at TIMESTAMPTZ,
    location_lat NUMERIC(10, 7),
    location_lng NUMERIC(10, 7),
    location_address TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending', 'rejected')),
    ip_address VARCHAR(45),
    user_agent TEXT,
    hash VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ponto_ajustes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    motivo TEXT NOT NULL,
    data DATE NOT NULL,
    hora TIME NOT NULL,
    file_path TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovado', 'rejeitado')),
    reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ponto_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    modified_by_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    modified_by_name TEXT,
    modified_by_avatar TEXT,
    modified_by_role TEXT,
    target_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    target_user_name TEXT,
    record_id UUID,
    action_type VARCHAR(40) NOT NULL CHECK (action_type IN ('manual_creation', 'manual_edit', 'manual_deletion', 'ajuste_approval', 'ajuste_rejection')),
    record_type VARCHAR(30),
    original_value TEXT,
    new_value TEXT,
    justification TEXT NOT NULL,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bank_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    hours NUMERIC(6,2) NOT NULL,
    description TEXT NOT NULL,
    type VARCHAR(10) NOT NULL CHECK (type IN ('credit', 'debit')),
    updated_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    progress INT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    due_date DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.trainings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category VARCHAR(30) NOT NULL CHECK (category IN ('seguranca', 'compliance', 'tecnico', 'soft_skills')),
    description TEXT,
    due_date DATE,
    progress INT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    status VARCHAR(20) NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_trainings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    training_id UUID NOT NULL REFERENCES public.trainings(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed')),
    progress INT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    due_date DATE,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_user_training UNIQUE (user_id, training_id)
);

CREATE TABLE IF NOT EXISTS public.competencies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('Hard Skill', 'Soft Skill')),
    level VARCHAR(40) NOT NULL,
    progress_percent INT DEFAULT 50 CHECK (progress_percent BETWEEN 0 AND 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.leadership_feedbacks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    author_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    author_role_display TEXT DEFAULT 'Liderança',
    title TEXT NOT NULL,
    feedback_text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_channels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    type VARCHAR(20) NOT NULL CHECK (type IN ('direct', 'group')),
    name TEXT,
    sector_id TEXT,
    sector_name TEXT,
    avatar TEXT,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id UUID NOT NULL REFERENCES public.chat_channels(id) ON DELETE CASCADE,
    user_email TEXT NOT NULL,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_channel_email UNIQUE (channel_id, user_email)
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id UUID NOT NULL REFERENCES public.chat_channels(id) ON DELETE CASCADE,
    sender_email TEXT NOT NULL,
    sender_name TEXT,
    sender_avatar TEXT,
    content TEXT NOT NULL,
    attachment_url TEXT,
    attachment_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- PARTE 5: FÉRIAS E LICENÇAS (CLT & ESOCIAL S-2230)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vacation_periods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    aquisitivo_inicio DATE NOT NULL,
    aquisitivo_fim DATE NOT NULL,
    concessivo_inicio DATE NOT NULL,
    concessivo_fim DATE NOT NULL,
    dias_direito NUMERIC(5,2) NOT NULL DEFAULT 30.00,
    dias_gozados NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    dias_saldo NUMERIC(5,2) NOT NULL DEFAULT 30.00,
    status VARCHAR(30) NOT NULL DEFAULT 'em_aquisicao' CHECK (status IN ('em_aquisicao', 'adquirido', 'vencido', 'quitado')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vacation_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    period_id UUID REFERENCES public.vacation_periods(id) ON DELETE SET NULL,
    data_inicio DATE NOT NULL,
    data_fim DATE NOT NULL,
    dias_solicitados INT NOT NULL,
    abono_pecuniario BOOLEAN NOT NULL DEFAULT false,
    dias_abono INT NOT NULL DEFAULT 0,
    adiantamento_decimo_terceiro BOOLEAN NOT NULL DEFAULT false,
    status VARCHAR(30) NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovada', 'rejeitada', 'cancelada', 'gozada')),
    observacao TEXT,
    motivo_rejeicao TEXT,
    aprovado_por UUID REFERENCES public.users(id) ON DELETE SET NULL,
    aprovado_em TIMESTAMPTZ,
    esocial_evento_id VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.license_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    tipo VARCHAR(50) NOT NULL CHECK (tipo IN ('medica', 'maternidade', 'paternidade', 'nao_remunerada', 'casamento', 'luto', 'estudo', 'outras')),
    data_inicio DATE NOT NULL,
    data_fim DATE NOT NULL,
    dias_totais INT NOT NULL,
    cid VARCHAR(20),
    documento_url TEXT,
    documento_nome VARCHAR(255),
    observacao TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovada', 'rejeitada', 'cancelada')),
    motivo_rejeicao TEXT,
    aprovado_por UUID REFERENCES public.users(id) ON DELETE SET NULL,
    aprovado_em TIMESTAMPTZ,
    esocial_evento_id VARCHAR(100),
    esocial_status VARCHAR(30) DEFAULT 'pendente_envio',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vacation_balances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    dias_vencidos NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    dias_proporcionais NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    dias_agendados NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    dias_disponiveis NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- PARTE 6: FOLHA DE PAGAMENTO & HOLERITES (CLT & ESOCIAL S-1200)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_periods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    reference_month INT NOT NULL CHECK (reference_month BETWEEN 1 AND 13),
    reference_year INT NOT NULL CHECK (reference_year >= 2020),
    status payroll_period_status NOT NULL DEFAULT 'aberto',
    closed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    closed_at TIMESTAMPTZ,
    totals_json JSONB DEFAULT '{"bruto": 0, "liquido": 0, "inss": 0, "fgts": 0, "irrf": 0, "beneficios": 0, "descontos": 0}'::jsonb,
    alerts_json JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_company_period UNIQUE (company_id, reference_month, reference_year)
);

CREATE TABLE IF NOT EXISTS public.payslips (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payroll_period_id UUID NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    employee_snapshot JSONB NOT NULL,
    earnings JSONB NOT NULL DEFAULT '[]'::jsonb,
    deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
    totals JSONB NOT NULL DEFAULT '{"bruto": 0, "inss": 0, "irrf": 0, "fgts": 0, "descontos": 0, "liquido": 0}'::jsonb,
    banco_horas_inicio DECIMAL(6,2) DEFAULT 0,
    banco_horas_fim DECIMAL(6,2) DEFAULT 0,
    ferias_dias INT DEFAULT 0,
    ferias_valor NUMERIC(12,2) DEFAULT 0,
    status payslip_status NOT NULL DEFAULT 'disponivel',
    contestacao_motivo TEXT,
    contestacao_at TIMESTAMPTZ,
    pdf_url TEXT,
    generated_at TIMESTAMPTZ DEFAULT now(),
    viewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_period_user UNIQUE (payroll_period_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.payroll_earning_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    description TEXT NOT NULL,
    type verba_type NOT NULL,
    calculation_type calculation_type NOT NULL,
    formula_json JSONB DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT true,
    display_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_company_verba_code UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS public.payroll_esocial_mapping (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    rubrica_code TEXT NOT NULL,
    esocial_code TEXT NOT NULL,
    categoria_trabalhador TEXT NOT NULL DEFAULT '101',
    cst TEXT DEFAULT '01',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payroll_company_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
    bank_code TEXT DEFAULT '001',
    bank_agency TEXT DEFAULT '1234',
    bank_account TEXT DEFAULT '56789-0',
    bank_layout_cnab TEXT DEFAULT '240',
    payment_day INT DEFAULT 5,
    advance_payment_day INT DEFAULT 20,
    allow_online_contest BOOLEAN DEFAULT true,
    template_model TEXT DEFAULT 'padrao_clt',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payroll_bank_remittance_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    payroll_period_id UUID REFERENCES public.payroll_periods(id) ON DELETE SET NULL,
    layout_type VARCHAR(10) NOT NULL CHECK (layout_type IN ('240', '400')),
    bank_code VARCHAR(10) NOT NULL,
    file_name TEXT NOT NULL,
    total_records INT NOT NULL DEFAULT 0,
    total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    file_url TEXT,
    generated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- PARTE 7: AUDITORIA IMUTÁVEL & LGPD COMPLIANCE
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    table_name VARCHAR(64) NOT NULL,
    action VARCHAR(32) NOT NULL,
    -- Sem FK ON DELETE SET NULL/CASCADE: logs de auditoria são imutáveis e não devem ser alterados/apagados ao excluir usuários ou empresas
    user_id UUID,
    company_id UUID,
    record_id TEXT,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    prev_hash VARCHAR(64) NOT NULL,
    hash VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE OR REPLACE RULE audit_logs_no_update AS ON UPDATE TO public.audit_logs DO INSTEAD NOTHING;
CREATE OR REPLACE RULE audit_logs_no_delete AS ON DELETE TO public.audit_logs DO INSTEAD NOTHING;

CREATE TABLE IF NOT EXISTS public.user_consents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    necessary BOOLEAN NOT NULL DEFAULT true,
    analytics BOOLEAN NOT NULL DEFAULT false,
    marketing BOOLEAN NOT NULL DEFAULT false,
    hr_sharing BOOLEAN NOT NULL DEFAULT true,
    consent_version VARCHAR(16) NOT NULL DEFAULT '1.0',
    ip_address VARCHAR(45),
    user_agent TEXT,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.lgpd_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE,
    protocol VARCHAR(32) UNIQUE NOT NULL,
    request_type VARCHAR(32) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'pendente',
    details TEXT,
    response_notes TEXT,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    resolved_at TIMESTAMPTZ
);

-- ------------------------------------------------------------------------------
-- PARTE 7B: MÓDULO FLOW IA MULTI-TENANT (CONFIGS, SKILLS .MD E CONVERSAS)
-- ------------------------------------------------------------------------------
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
-- PARTE 8: ÍNDICES DE PERFORMANCE PARA FILTROS MULTI-TENANT (company_id)
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_users_company_active ON public.users (company_id, active);
CREATE INDEX IF NOT EXISTS idx_invitations_company_status ON public.invitations (company_id, status);
CREATE INDEX IF NOT EXISTS idx_time_records_company_user_ts ON public.time_records (company_id, user_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_posts_company_created ON public.posts (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_goals_company_user ON public.goals (company_id, user_id);
CREATE INDEX IF NOT EXISTS idx_chat_channels_company ON public.chat_channels (company_id);
CREATE INDEX IF NOT EXISTS idx_chat_channels_company_type ON public.chat_channels (company_id, type);
CREATE INDEX IF NOT EXISTS idx_chat_participants_email_lower ON public.chat_participants (lower(user_email));
CREATE INDEX IF NOT EXISTS idx_chat_messages_channel_created ON public.chat_messages (channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vacation_requests_company_user ON public.vacation_requests (company_id, user_id);
CREATE INDEX IF NOT EXISTS idx_license_requests_company_user ON public.license_requests (company_id, user_id);
CREATE INDEX IF NOT EXISTS idx_payslips_company_user ON public.payslips (company_id, user_id);
CREATE INDEX IF NOT EXISTS idx_payslips_company_period_status ON public.payslips (company_id, payroll_period_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created ON public.audit_logs (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_flow_ai_configs_company ON public.flow_ai_company_configs (company_id);
CREATE INDEX IF NOT EXISTS idx_flow_ai_skills_company ON public.flow_ai_skills (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_flow_ai_conversations_user ON public.flow_ai_conversations (company_id, user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_flow_ai_messages_conv ON public.flow_ai_messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_flow_ai_messages_company ON public.flow_ai_messages (company_id);

-- ------------------------------------------------------------------------------
-- PARTE 9: FUNÇÕES HELPER DE SEGURANÇA, RPCs E TRIGGERS DE NEGÓCIO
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
           AND (ch.company_id = public.get_auth_company_id() OR public.is_super_admin())
    );
$$;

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

-- Sincronização automática de novos usuários do Supabase Auth para public.users
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_company_id UUID;
    v_role user_role;
    v_name TEXT;
    v_department TEXT;
BEGIN
    v_name := COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1));
    v_department := COALESCE(NEW.raw_user_meta_data->>'department', 'Geral');

    IF (NEW.raw_user_meta_data->>'role') IN ('super_admin', 'hr_manager', 'supervisor', 'collaborator') THEN
        v_role := (NEW.raw_user_meta_data->>'role')::user_role;
    ELSE
        v_role := 'collaborator'::user_role;
    END IF;

    IF (NEW.raw_user_meta_data->>'company_id') IS NOT NULL THEN
        v_company_id := (NEW.raw_user_meta_data->>'company_id')::uuid;
    ELSE
        SELECT id INTO v_company_id FROM public.companies ORDER BY created_at ASC LIMIT 1;
    END IF;

    IF v_company_id IS NULL THEN
        INSERT INTO public.companies (name, segment)
        VALUES ('Empresa Padrão Flow RH', 'Tecnologia')
        RETURNING id INTO v_company_id;
    END IF;

    INSERT INTO public.users (
        id, email, name, role, company_id, department, active, onboarding_status, contract_status
    ) VALUES (
        NEW.id, NEW.email, v_name, v_role, v_company_id, v_department, true, 'pendente', 'ativo'
    ) ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        name = EXCLUDED.name,
        updated_at = now();

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- RPCs de convite único com expiração
CREATE OR REPLACE FUNCTION public.verify_invitation_token(p_token TEXT)
RETURNS TABLE (
    id UUID, company_id UUID, company_name TEXT, company_segment TEXT,
    email TEXT, role user_role, department TEXT, invited_by TEXT,
    expires_at TIMESTAMPTZ, status VARCHAR(20)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_token IS NULL OR length(trim(p_token)) < 16 THEN RETURN; END IF;

    UPDATE public.invitations
       SET status = 'expired', token = NULL
     WHERE public.invitations.status = 'pending'
       AND public.invitations.expires_at <= now();

    RETURN QUERY
    SELECT i.id, i.company_id, c.name, c.segment, i.email, i.role, i.department, i.invited_by, i.expires_at, i.status
      FROM public.invitations i
      JOIN public.companies c ON c.id = i.company_id
     WHERE i.token = trim(p_token)
       AND i.status = 'pending'
       AND i.expires_at > now()
       AND c.active = true
     LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_invitation_token(p_token TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_updated INT;
BEGIN
    IF p_token IS NULL OR length(trim(p_token)) < 16 THEN RETURN false; END IF;

    UPDATE public.invitations
       SET status = 'accepted', accepted_at = now(), token = NULL
     WHERE token = trim(p_token)
       AND status = 'pending'
       AND expires_at > now();

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated > 0;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_invitation_token(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_invitation_token(TEXT) TO authenticated;

-- Validação obrigatória de foto real da câmera no registro de ponto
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
    IF TG_OP = 'UPDATE' THEN
        NEW.capture_method := OLD.capture_method;
        NEW.photo_verified := OLD.photo_verified;
        NEW.face_verified := OLD.face_verified;
        NEW.photo_captured_at := OLD.photo_captured_at;
        NEW.face_photo := OLD.face_photo;
        RETURN NEW;
    END IF;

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

    v_photo := COALESCE(trim(NEW.face_photo), '');
    IF v_photo = '' THEN
        RAISE EXCEPTION 'Foto obrigatória: o registro de ponto não pode ser salvo com imagem vazia ou nula.';
    END IF;

    IF NOT (
        (v_photo ~ '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$' AND length(v_photo) >= 1500)
        OR v_photo ~ '^ponto-fotos/[a-zA-Z0-9._/-]+\.(jpg|jpeg|png|webp)$'
    ) THEN
        RAISE EXCEPTION 'Imagem inválida: é obrigatório capturar uma foto real pela câmera.';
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

-- Intervalo mínimo obrigatório de 10 minutos entre batidas de ponto pela câmera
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

-- Proibição de emissão de holerites para contas Super Admin
CREATE OR REPLACE FUNCTION public.fn_prevent_super_admin_payslip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_role user_role;
BEGIN
    SELECT u.role INTO v_user_role FROM public.users u WHERE u.id = NEW.user_id LIMIT 1;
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

-- Triggers Flow IA (updated_at e travamento irreversível de conversas encerradas)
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

-- Governança por Tenant (restrição de domínio corporativo + limite de licenças)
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

    IF v_company.restrict_email_domain = true AND COALESCE(trim(v_company.domain), '') <> '' THEN
        v_email_domain := lower(split_part(trim(NEW.email), '@', 2));
        v_expected_domain := split_part(lower(regexp_replace(trim(v_company.domain), '^(https?://)?(www\.)?@?', '')), '/', 1);
        IF v_email_domain <> v_expected_domain THEN
            RAISE EXCEPTION 'Política da organização exige e-mail corporativo no domínio @%.', v_expected_domain;
        END IF;
    END IF;

    IF NEW.active = true AND NEW.role <> 'super_admin' THEN
        IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.active = false) THEN
            SELECT count(*) INTO v_active_seats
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

CREATE OR REPLACE FUNCTION public.fn_enforce_invitation_governance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_company RECORD;
    v_email_domain TEXT;
    v_expected_domain TEXT;
BEGIN
    SELECT id, active, domain, restrict_email_domain
      INTO v_company
      FROM public.companies
     WHERE id = NEW.company_id;

    IF v_company IS NULL THEN
        RAISE EXCEPTION 'Organização (company_id) inválida.';
    END IF;

    IF v_company.restrict_email_domain = true AND COALESCE(trim(v_company.domain), '') <> '' THEN
        v_email_domain := lower(split_part(trim(NEW.email), '@', 2));
        v_expected_domain := split_part(lower(regexp_replace(trim(v_company.domain), '^(https?://)?(www\.)?@?', '')), '/', 1);
        IF v_email_domain <> v_expected_domain THEN
            RAISE EXCEPTION 'Política da organização exige e-mail corporativo no domínio @%.', v_expected_domain;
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
    FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_invitation_governance();

-- Revogação imediata de sessões ao inativar empresa ou colaborador / alterar perfil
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

-- Auditoria imutável encadeada por SHA-256 (LGPD & Compliance)
CREATE OR REPLACE FUNCTION public.fn_audit_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_prev_hash VARCHAR(64);
    v_new_hash VARCHAR(64);
    v_action VARCHAR(32);
    v_user_id UUID;
    v_company_id UUID;
    v_record_id TEXT;
    v_payload JSONB;
BEGIN
    v_action := TG_OP;

    IF (TG_OP = 'DELETE') THEN
        v_record_id := OLD.id::text;
        v_payload := to_jsonb(OLD);
        v_user_id := auth.uid();
        v_company_id := (OLD.company_id)::uuid;
    ELSE
        v_record_id := NEW.id::text;
        v_payload := to_jsonb(NEW);
        v_user_id := auth.uid();
        v_company_id := (NEW.company_id)::uuid;
    END IF;

    SELECT hash INTO v_prev_hash
      FROM public.audit_logs
     ORDER BY created_at DESC
     LIMIT 1;

    IF v_prev_hash IS NULL THEN
        v_prev_hash := '0000000000000000000000000000000000000000000000000000000000000000';
    END IF;

    v_new_hash := encode(digest(
        concat(v_prev_hash, '|', TG_TABLE_NAME, '|', v_action, '|', v_record_id, '|', v_payload::text, '|', clock_timestamp()::text),
        'sha256'
    ), 'hex');

    INSERT INTO public.audit_logs (
        table_name, action, user_id, company_id, record_id, payload, prev_hash, hash, created_at
    ) VALUES (
        TG_TABLE_NAME, v_action, v_user_id, v_company_id, v_record_id, v_payload, v_prev_hash, v_new_hash, timezone('utc'::text, now())
    );

    IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

DO $$
BEGIN
    DROP TRIGGER IF EXISTS trg_audit_payslips ON public.payslips;
    CREATE TRIGGER trg_audit_payslips AFTER INSERT OR UPDATE OR DELETE ON public.payslips FOR EACH ROW EXECUTE FUNCTION public.fn_audit_trigger();

    DROP TRIGGER IF EXISTS trg_audit_vacations ON public.vacation_requests;
    CREATE TRIGGER trg_audit_vacations AFTER INSERT OR UPDATE OR DELETE ON public.vacation_requests FOR EACH ROW EXECUTE FUNCTION public.fn_audit_trigger();

    DROP TRIGGER IF EXISTS trg_audit_users ON public.users;
    CREATE TRIGGER trg_audit_users AFTER INSERT OR UPDATE OR DELETE ON public.users FOR EACH ROW EXECUTE FUNCTION public.fn_audit_trigger();

    DROP TRIGGER IF EXISTS trg_audit_bank_logs ON public.bank_logs;
    CREATE TRIGGER trg_audit_bank_logs AFTER INSERT OR UPDATE OR DELETE ON public.bank_logs FOR EACH ROW EXECUTE FUNCTION public.fn_audit_trigger();

    DROP TRIGGER IF EXISTS trg_audit_time_records ON public.time_records;
    CREATE TRIGGER trg_audit_time_records AFTER INSERT OR UPDATE OR DELETE ON public.time_records FOR EACH ROW EXECUTE FUNCTION public.fn_audit_trigger();
END $$;

-- ------------------------------------------------------------------------------
-- PARTE 10: ATIVAÇÃO E POLÍTICAS ESTRITAS DE ROW LEVEL SECURITY (RLS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ponto_ajustes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ponto_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trainings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_trainings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leadership_feedbacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vacation_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vacation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.license_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vacation_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payslips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_earning_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_esocial_mapping ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_bank_remittance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lgpd_requests ENABLE ROW LEVEL SECURITY;

-- Limpa políticas antigas apenas para manter o script idempotente em reexecuções
DO $$
DECLARE
    v_table TEXT;
    v_pol RECORD;
    v_tables TEXT[] := ARRAY[
        'companies', 'users', 'invitations', 'support_audit_logs',
        'onboarding_tasks', 'onboarding_documents',
        'posts', 'post_likes', 'post_comments',
        'time_records', 'ponto_ajustes', 'ponto_audit_logs', 'bank_logs',
        'goals', 'trainings', 'user_trainings', 'competencies', 'leadership_feedbacks',
        'chat_channels', 'chat_participants', 'chat_messages',
        'vacation_periods', 'vacation_requests', 'license_requests', 'vacation_balances',
        'payroll_periods', 'payslips', 'payroll_earning_rules',
        'payroll_esocial_mapping', 'payroll_company_settings', 'payroll_bank_remittance_logs',
        'audit_logs', 'user_consents', 'lgpd_requests'
    ];
BEGIN
    FOREACH v_table IN ARRAY v_tables LOOP
        FOR v_pol IN
            SELECT policyname
              FROM pg_policies
             WHERE schemaname = 'public'
               AND tablename = v_table
        LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_table);
        END LOOP;
    END LOOP;
END $$;

-- === COMPANIES ===
CREATE POLICY "rls_companies_select" ON public.companies
    FOR SELECT USING (id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_companies_super_admin_write" ON public.companies
    FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- === USERS ===
CREATE POLICY "rls_users_select" ON public.users
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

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
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager() AND role <> 'super_admin'));

-- === INVITATIONS ===
CREATE POLICY "rls_invitations_tenant_manage" ON public.invitations
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above()))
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

-- === SUPPORT AUDIT LOGS ===
CREATE POLICY "rls_support_audit_logs_select" ON public.support_audit_logs
    FOR SELECT USING (public.is_super_admin());

CREATE POLICY "rls_support_audit_logs_insert" ON public.support_audit_logs
    FOR INSERT WITH CHECK (public.is_super_admin() AND admin_id = auth.uid());

-- === ONBOARDING ===
CREATE POLICY "rls_onboarding_tasks_tenant" ON public.onboarding_tasks
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())));

CREATE POLICY "rls_onboarding_documents_tenant" ON public.onboarding_documents
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())));

-- === MURAL ===
CREATE POLICY "rls_posts_select" ON public.posts
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_posts_insert" ON public.posts
    FOR INSERT WITH CHECK ((company_id = public.get_auth_company_id() AND user_id = auth.uid()) OR public.is_super_admin());

CREATE POLICY "rls_posts_update" ON public.posts
    FOR UPDATE
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())))
    WITH CHECK (public.is_super_admin() OR company_id = public.get_auth_company_id());

CREATE POLICY "rls_posts_delete" ON public.posts
    FOR DELETE
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())));

CREATE POLICY "rls_post_likes_select" ON public.post_likes
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_post_likes_write" ON public.post_likes
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND user_id = auth.uid()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND user_id = auth.uid()));

CREATE POLICY "rls_post_comments_select" ON public.post_comments
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_post_comments_insert" ON public.post_comments
    FOR INSERT WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND user_id = auth.uid()));

CREATE POLICY "rls_post_comments_modify" ON public.post_comments
    FOR UPDATE
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())))
    WITH CHECK (public.is_super_admin() OR company_id = public.get_auth_company_id());

CREATE POLICY "rls_post_comments_delete" ON public.post_comments
    FOR DELETE
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())));

-- === PONTO ELETRÔNICO, AJUSTES, AUDITORIA & BANCO DE HORAS ===
CREATE POLICY "rls_time_records_select" ON public.time_records
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_time_records_insert" ON public.time_records
    FOR INSERT
    WITH CHECK (
        public.is_super_admin()
        OR (
            company_id = public.get_auth_company_id()
            AND user_id = auth.uid()
            AND capture_method = 'camera'
            AND face_photo IS NOT NULL
            AND length(trim(face_photo)) >= 1500
        )
        OR (
            company_id = public.get_auth_company_id()
            AND public.is_supervisor_or_above()
            AND capture_method = 'manual'
        )
    );

CREATE POLICY "rls_time_records_update" ON public.time_records
    FOR UPDATE
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above()));

CREATE POLICY "rls_time_records_delete" ON public.time_records
    FOR DELETE USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above()));

CREATE POLICY "rls_ponto_ajustes_tenant" ON public.ponto_ajustes
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_ponto_audit_logs_select" ON public.ponto_audit_logs
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (target_user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_ponto_audit_logs_insert" ON public.ponto_audit_logs
    FOR INSERT WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above()));

CREATE POLICY "rls_bank_logs_select" ON public.bank_logs
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_bank_logs_manage" ON public.bank_logs
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

-- === PDI ===
CREATE POLICY "rls_goals_tenant" ON public.goals
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_trainings_select" ON public.trainings
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_trainings_manage" ON public.trainings
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_user_trainings_tenant" ON public.user_trainings
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())));

CREATE POLICY "rls_competencies_tenant" ON public.competencies
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_leadership_feedbacks_select" ON public.leadership_feedbacks
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_leadership_feedbacks_manage" ON public.leadership_feedbacks
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_supervisor_or_above()));

-- === CHAT CORPORATIVO ===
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
                SELECT 1 FROM public.chat_participants cp
                 WHERE cp.channel_id = chat_messages.channel_id
                   AND lower(cp.user_email) = public.get_auth_email()
            )
            OR EXISTS (
                SELECT 1 FROM public.chat_channels ch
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
        AND (public.is_super_admin() OR lower(sender_email) = public.get_auth_email())
    );

-- === FÉRIAS & LICENÇAS ===
CREATE POLICY "rls_vacation_periods_select" ON public.vacation_periods
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_vacation_periods_manage" ON public.vacation_periods
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_vacation_requests_select" ON public.vacation_requests
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_vacation_requests_insert" ON public.vacation_requests
    FOR INSERT WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND user_id = auth.uid()));

CREATE POLICY "rls_vacation_requests_update" ON public.vacation_requests
    FOR UPDATE
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())))
    WITH CHECK (public.is_super_admin() OR company_id = public.get_auth_company_id());

CREATE POLICY "rls_license_requests_select" ON public.license_requests
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_license_requests_insert" ON public.license_requests
    FOR INSERT WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND user_id = auth.uid()));

CREATE POLICY "rls_license_requests_update" ON public.license_requests
    FOR UPDATE
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_vacation_balances_select" ON public.vacation_balances
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_supervisor_or_above())));

CREATE POLICY "rls_vacation_balances_manage" ON public.vacation_balances
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

-- === FOLHA DE PAGAMENTO & HOLERITES ===
CREATE POLICY "rls_payroll_periods_select" ON public.payroll_periods
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_payroll_periods_manage" ON public.payroll_periods
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_payslips_select" ON public.payslips
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())));

CREATE POLICY "rls_payslips_manage" ON public.payslips
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_payroll_rules_select" ON public.payroll_earning_rules
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_payroll_rules_manage" ON public.payroll_earning_rules
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_payroll_esocial_select" ON public.payroll_esocial_mapping
    FOR SELECT USING (company_id = public.get_auth_company_id() OR public.is_super_admin());

CREATE POLICY "rls_payroll_esocial_manage" ON public.payroll_esocial_mapping
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_payroll_settings_select" ON public.payroll_company_settings
    FOR SELECT USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_payroll_settings_manage" ON public.payroll_company_settings
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

CREATE POLICY "rls_payroll_remittance_manage" ON public.payroll_bank_remittance_logs
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

-- === AUDITORIA IMUTÁVEL & LGPD ===
CREATE POLICY "rls_audit_logs_select" ON public.audit_logs
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager())
        OR (company_id = public.get_auth_company_id() AND user_id = auth.uid() AND action LIKE 'LGPD%')
    );

CREATE POLICY "rls_user_consents_self" ON public.user_consents
    FOR ALL
    USING (
        user_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_consents.user_id AND u.company_id = public.get_auth_company_id())
    )
    WITH CHECK (
        user_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_consents.user_id AND u.company_id = public.get_auth_company_id())
    );

CREATE POLICY "rls_user_consents_hr_select" ON public.user_consents
    FOR SELECT
    USING (
        public.is_super_admin()
        OR (
            public.is_admin_or_manager()
            AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_consents.user_id AND u.company_id = public.get_auth_company_id())
        )
    );

CREATE POLICY "rls_lgpd_requests_tenant" ON public.lgpd_requests
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND (user_id = auth.uid() OR public.is_admin_or_manager())));

-- Flow IA Multi-Tenant RLS (4 tabelas)
ALTER TABLE public.flow_ai_company_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flow_ai_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flow_ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flow_ai_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "flow_ai_configs_tenant_admin" ON public.flow_ai_company_configs;
CREATE POLICY "flow_ai_configs_tenant_admin" ON public.flow_ai_company_configs
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

DROP POLICY IF EXISTS "flow_ai_skills_tenant_select" ON public.flow_ai_skills;
CREATE POLICY "flow_ai_skills_tenant_select" ON public.flow_ai_skills
    FOR SELECT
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
CREATE POLICY "flow_ai_skills_tenant_manage" ON public.flow_ai_skills
    FOR ALL
    USING (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()))
    WITH CHECK (public.is_super_admin() OR (company_id = public.get_auth_company_id() AND public.is_admin_or_manager()));

DROP POLICY IF EXISTS "flow_ai_conversations_own" ON public.flow_ai_conversations;
CREATE POLICY "flow_ai_conversations_own" ON public.flow_ai_conversations
    FOR ALL
    USING (user_id = auth.uid() AND (public.is_super_admin() OR company_id = public.get_auth_company_id()))
    WITH CHECK (user_id = auth.uid() AND (public.is_super_admin() OR company_id = public.get_auth_company_id()));

DROP POLICY IF EXISTS "flow_ai_messages_own" ON public.flow_ai_messages;
CREATE POLICY "flow_ai_messages_own" ON public.flow_ai_messages
    FOR ALL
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
-- PARTE 11: REPLICAÇÃO SUPABASE REALTIME
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_channels; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_participants; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.posts; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.post_comments; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.time_records; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.invitations; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.companies; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.users; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.support_audit_logs; EXCEPTION WHEN undefined_object OR duplicate_object THEN null; END;
END $$;

-- ------------------------------------------------------------------------------
-- PARTE 12: SUPABASE STORAGE BUCKETS & POLÍTICAS MULTI-TENANT
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
    ('licencas-docs', 'licencas-docs', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
    ('ponto-ajustes', 'ponto-ajustes', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
    ('ponto-fotos', 'ponto-fotos', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
    ('mural-media', 'mural-media', true, 20971520, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4']),
    ('onboarding-docs', 'onboarding-docs', false, 10485760, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
    ('holerites-pdf', 'holerites-pdf', false, 10485760, ARRAY['application/pdf']),
    ('avatars', 'avatars', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
    ('flow-ai-vault', 'flow-ai-vault', false, 5242880, ARRAY['application/json', 'text/markdown', 'text/plain'])
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Storage_avatars_read" ON storage.objects;
CREATE POLICY "Storage_avatars_read" ON storage.objects FOR SELECT USING (bucket_id = 'avatars');
DROP POLICY IF EXISTS "Storage_avatars_insert" ON storage.objects;
CREATE POLICY "Storage_avatars_insert" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'avatars' AND auth.role() = 'authenticated' AND public.get_auth_company_id() IS NOT NULL);

DROP POLICY IF EXISTS "Storage_mural_read" ON storage.objects;
CREATE POLICY "Storage_mural_read" ON storage.objects FOR SELECT USING (bucket_id = 'mural-media');
DROP POLICY IF EXISTS "Storage_mural_insert" ON storage.objects;
CREATE POLICY "Storage_mural_insert" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'mural-media' AND auth.role() = 'authenticated' AND public.get_auth_company_id() IS NOT NULL);

DROP POLICY IF EXISTS "Storage_ponto_fotos_read" ON storage.objects;
CREATE POLICY "Storage_ponto_fotos_read" ON storage.objects FOR SELECT USING (
    bucket_id = 'ponto-fotos'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR (public.is_supervisor_or_above() AND public.is_user_in_auth_company((storage.foldername(name))[1])))
);
DROP POLICY IF EXISTS "Storage_ponto_fotos_insert" ON storage.objects;
CREATE POLICY "Storage_ponto_fotos_insert" ON storage.objects FOR INSERT WITH CHECK (
    bucket_id = 'ponto-fotos' AND auth.role() = 'authenticated' AND auth.uid()::text = (storage.foldername(name))[1] AND public.get_auth_company_id() IS NOT NULL
);

DROP POLICY IF EXISTS "Storage_ponto_read" ON storage.objects;
CREATE POLICY "Storage_ponto_read" ON storage.objects FOR SELECT USING (
    bucket_id = 'ponto-ajustes'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR (public.is_supervisor_or_above() AND public.is_user_in_auth_company((storage.foldername(name))[1])))
);
DROP POLICY IF EXISTS "Storage_ponto_insert" ON storage.objects;
CREATE POLICY "Storage_ponto_insert" ON storage.objects FOR INSERT WITH CHECK (
    bucket_id = 'ponto-ajustes' AND auth.role() = 'authenticated' AND auth.uid()::text = (storage.foldername(name))[1] AND public.get_auth_company_id() IS NOT NULL
);

DROP POLICY IF EXISTS "Storage_licencas_read" ON storage.objects;
CREATE POLICY "Storage_licencas_read" ON storage.objects FOR SELECT USING (
    bucket_id = 'licencas-docs'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR (public.is_supervisor_or_above() AND public.is_user_in_auth_company((storage.foldername(name))[1])))
);
DROP POLICY IF EXISTS "Storage_licencas_insert" ON storage.objects;
CREATE POLICY "Storage_licencas_insert" ON storage.objects FOR INSERT WITH CHECK (
    bucket_id = 'licencas-docs' AND auth.role() = 'authenticated' AND auth.uid()::text = (storage.foldername(name))[1] AND public.get_auth_company_id() IS NOT NULL
);

DROP POLICY IF EXISTS "Storage_onboarding_read" ON storage.objects;
CREATE POLICY "Storage_onboarding_read" ON storage.objects FOR SELECT USING (
    bucket_id = 'onboarding-docs'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR (public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1])))
);
DROP POLICY IF EXISTS "Storage_onboarding_insert" ON storage.objects;
CREATE POLICY "Storage_onboarding_insert" ON storage.objects FOR INSERT WITH CHECK (
    bucket_id = 'onboarding-docs'
    AND auth.role() = 'authenticated'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR (public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1])))
    AND public.get_auth_company_id() IS NOT NULL
);

DROP POLICY IF EXISTS "Storage_holerites_read" ON storage.objects;
CREATE POLICY "Storage_holerites_read" ON storage.objects FOR SELECT USING (
    bucket_id = 'holerites-pdf'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR (public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1])))
);
DROP POLICY IF EXISTS "Storage_holerites_insert" ON storage.objects;
CREATE POLICY "Storage_holerites_insert" ON storage.objects FOR INSERT WITH CHECK (
    bucket_id = 'holerites-pdf'
    AND ((public.is_admin_or_manager() AND public.is_user_in_auth_company((storage.foldername(name))[1])) OR auth.jwt() ->> 'role' = 'service_role')
);

-- ------------------------------------------------------------------------------
-- PARTE 13: SEED DE DADOS INICIAIS (IDEMPOTENTE)
-- ------------------------------------------------------------------------------
INSERT INTO public.companies (id, name, segment, logo_url, domain, cnpj, razao_social, active, plan_name, max_seats)
VALUES
    (
        '11111111-1111-1111-1111-111111111111',
        'Base44 Tec',
        'Tecnologia e Consultoria',
        'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=150&auto=format&fit=crop&q=80',
        'base44.com',
        '12.345.678/0001-90',
        'Base44 Tecnologia da Informação LTDA',
        true,
        'Enterprise',
        100
    ),
    (
        '22222222-2222-2222-2222-222222222222',
        'Aero RH Solutions',
        'Recursos Humanos e Outsourcing',
        'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?w=150&auto=format&fit=crop&q=80',
        'aero.com',
        '98.765.432/0001-10',
        'Aero Gestão de Pessoas e Serviços S.A.',
        true,
        'Enterprise',
        100
    )
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    segment = EXCLUDED.segment,
    cnpj = EXCLUDED.cnpj;

INSERT INTO public.payroll_company_settings (
    company_id, bank_code, bank_agency, bank_account, bank_layout_cnab, payment_day, advance_payment_day, allow_online_contest, template_model
)
VALUES
    ('11111111-1111-1111-1111-111111111111', '001', '1234', '56789-0', '240', 5, 20, true, 'padrao_clt'),
    ('22222222-2222-2222-2222-222222222222', '341', '4321', '98765-1', '240', 5, 20, true, 'padrao_clt')
ON CONFLICT (company_id) DO NOTHING;

INSERT INTO public.payroll_earning_rules (company_id, code, description, type, calculation_type, is_active, display_order)
VALUES
    ('11111111-1111-1111-1111-111111111111', '001', 'Salário Base', 'provento', 'fixo', true, 1),
    ('11111111-1111-1111-1111-111111111111', '102', 'Horas Extras 50%', 'provento', 'horas_extras_50', true, 2),
    ('11111111-1111-1111-1111-111111111111', '103', 'Horas Extras 100%', 'provento', 'horas_extras_100', true, 3),
    ('11111111-1111-1111-1111-111111111111', '105', 'Adicional Noturno 20%', 'provento', 'noturno', true, 4),
    ('11111111-1111-1111-1111-111111111111', '110', 'D.S.R. s/ Horas Extras', 'provento', 'dsr', true, 5),
    ('11111111-1111-1111-1111-111111111111', '120', 'Adicional de Periculosidade 30%', 'provento', 'periculosidade', false, 6),
    ('11111111-1111-1111-1111-111111111111', '125', 'Adicional de Insalubridade 20%', 'provento', 'insalubridade', false, 7),
    ('11111111-1111-1111-1111-111111111111', '501', 'INSS - Previdência Social', 'desconto', 'fixo', true, 8),
    ('11111111-1111-1111-1111-111111111111', '502', 'IRRF - Imposto de Renda Retido na Fonte', 'desconto', 'fixo', true, 9),
    ('11111111-1111-1111-1111-111111111111', '503', 'Vale Transporte (Desconto Legal CLT 6%)', 'desconto', 'percentual_salario', true, 10),
    ('11111111-1111-1111-1111-111111111111', '504', 'Vale Refeição / Alimentação (Coparticipação)', 'desconto', 'fixo', true, 11),
    ('11111111-1111-1111-1111-111111111111', '505', 'Plano Odontológico / Saúde', 'desconto', 'fixo', true, 12)
ON CONFLICT (company_id, code) DO NOTHING;

INSERT INTO public.payroll_esocial_mapping (company_id, rubrica_code, esocial_code, categoria_trabalhador, cst)
VALUES
    ('11111111-1111-1111-1111-111111111111', '001', '1000', '101', '01'),
    ('11111111-1111-1111-1111-111111111111', '102', '1003', '101', '01'),
    ('11111111-1111-1111-1111-111111111111', '103', '1004', '101', '01'),
    ('11111111-1111-1111-1111-111111111111', '105', '1200', '101', '01'),
    ('11111111-1111-1111-1111-111111111111', '110', '1010', '101', '01'),
    ('11111111-1111-1111-1111-111111111111', '501', '9201', '101', '01'),
    ('11111111-1111-1111-1111-111111111111', '502', '9203', '101', '01'),
    ('11111111-1111-1111-1111-111111111111', '503', '9219', '101', '01')
ON CONFLICT DO NOTHING;

INSERT INTO public.trainings (id, company_id, title, category, description, due_date, progress, status)
VALUES
    ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'Código de Conduta & Diversidade 2026', 'compliance', 'Princípios de ética, integridade corporativa, inclusão e respeito.', CURRENT_DATE + 30, 65, 'in_progress'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'Lei Geral de Proteção de Dados (LGPD) Prática', 'seguranca', 'Treinamento mandatório sobre tratamento de dados pessoais e direitos dos titulares.', CURRENT_DATE + 15, 100, 'completed'),
    ('cccccccc-cccc-cccc-cccc-cccccccccccc', '11111111-1111-1111-1111-111111111111', 'Metodologia OKR e Alinhamento Estratégico', 'tecnico', 'Como definir Objectives and Key Results alinhados aos propósitos da empresa.', CURRENT_DATE + 45, 0, 'not_started'),
    ('dddddddd-dddd-dddd-dddd-dddddddddddd', '11111111-1111-1111-1111-111111111111', 'Comunicação Não-Violenta no Trabalho', 'soft_skills', 'Fundamentos da empatia, escuta ativa e resolução colaborativa.', CURRENT_DATE + 60, 20, 'in_progress')
ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- PARTE 14: VERIFICAÇÃO FINAL AUTOMÁTICA (AUDITORIA DE RLS)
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
