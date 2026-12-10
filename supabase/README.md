# Flow RH — Guia de Integração e Migrations no Supabase

Este diretório contém a infraestrutura completa de banco de dados (**38 tabelas multi-tenant**), autenticação, storage (**8 buckets**), auditoria imutável, triggers de integridade e Edge Functions para conectar a plataforma SaaS **Flow RH** ao **Supabase**.

---

## Estrutura de Migrations (`supabase/migrations/`)

As **11 migrations** estão ordenadas cronologicamente e são idempotentes para execução via Supabase CLI ou SQL Editor:

| Ordem | Arquivo | Descrição |
|---|---|---|
| **01** | `2025_08_01_core_multitenant_users.sql` | Extensões (`pgcrypto`, `uuid-ossp`), tabela `companies` (multi-tenant), `public.users` (sincronizada com `auth.users`), `invitations`, funções utilitárias RLS (`get_auth_company_id`, `is_admin_or_manager`) e políticas de acesso. |
| **02** | `2025_08_05_onboarding_ponto_mural_pdi.sql` | Módulos principais: **Onboarding** (`onboarding_tasks`, `onboarding_documents`), **Mural** (`posts`, `post_likes`, `post_comments`), **Ponto Eletrônico** (`time_records`, `ponto_ajustes`, `ponto_audit_logs`, `bank_logs`), **PDI** (`goals`, `trainings`, `user_trainings`, `competencies`, `leadership_feedbacks`), **Chat** (`chat_channels`, `chat_participants`, `chat_messages`) e replicação Realtime. |
| **03** | `2025_08_10_ferias_licencas.sql` | **Férias & Licenças**: `vacation_periods`, `vacation_requests`, `license_requests`, `vacation_balances` integrados ao eSocial S-2230 e regras da CLT. |
| **04** | `2025_08_16_payroll_holerite.sql` | **Folha de Pagamento & Holerites**: `payroll_periods`, `payslips`, regras de verbas (`payroll_earning_rules`), mapeamento eSocial (`payroll_esocial_mapping`), configurações bancárias (`payroll_company_settings`) e logs de remessa CNAB 240/400 (`payroll_bank_remittance_logs`). |
| **05** | `2025_09_20_lgpd_audit.sql` | **Segurança & LGPD**: `audit_logs` append-only com hash SHA-256 encadeado (tamper detection), `user_consents` (Art. 7º/8º Lei 13.709/2018), `lgpd_requests` (Portal do Titular) e triggers automáticos. |
| **06** | `2025_09_25_storage_buckets.sql` | Criação dos buckets iniciais no Supabase Storage (`licencas-docs`, `ponto-ajustes`, `mural-media`, `onboarding-docs`, `holerites-pdf`, `avatars`) e políticas RLS de storage. |
| **07** | `2025_09_30_seed_initial_data.sql` | Seed idempotente com as organizações demo (`Base44 Tec` e `Aero RH Solutions`), verbas CLT padrão (Salário Base, Horas Extras 50%/100%, Noturno, DSR, INSS, IRRF, etc.) e treinamentos iniciais. |
| **08** | `2025_11_27_tenant_governance_invites_camera_validation.sql` | **Governança, Convites, Suporte e Câmera no Ponto**: plano/licenças/domínio em `companies`, bloqueio/revogação de sessão em `users`, tokens únicos com expiração e RPCs em `invitations`, auditoria imutável `support_audit_logs`, trigger obrigatório de foto real da câmera em `time_records` e bucket privado `ponto-fotos`. |
| **09** | `2025_11_27_rls_multitenant_strict_isolation.sql` | **Hardening Completo de RLS Multi-Tenant**: ativa RLS em todas as tabelas de `public`, remove regras permissivas antigas (`USING (true)`), reforça `WITH CHECK` por `company_id` + RBAC e inclui auditoria final. |
| **10** | `2025_11_29_flow_ai_multitenant.sql` | **Flow IA Multi-Tenant**: tabelas `flow_ai_company_configs` (provedor Gemini/OpenAI/Anthropic + API Key criptografada AES-256-GCM por empresa), `flow_ai_skills` (agentes em Markdown `.md` com escopo de acesso por empresa/perfil/colaborador), `flow_ai_conversations` (com trigger que impede reabertura de conversas encerradas `terminated`), `flow_ai_messages`, políticas RLS estritas e bucket privado `flow-ai-vault`. |
| **11** | `2025_12_09_ponto_interval_payroll_guard_chat_dm.sql` | **Integridade Operacional (Ponto, Folha e Chat)**: trigger `fn_enforce_time_record_min_interval` (bloqueio de 10 minutos mínimos entre batidas pela câmera), trigger `fn_prevent_super_admin_payslip` (impede emissão de holerites para contas `super_admin` e limpa registros legados), normalização/consolidação idempotente de DMs duplicadas em `chat_channels`/`chat_participants` e auditoria final de RLS nas **38 tabelas**. |

> **Banco já existente**: execute em sequência no SQL Editor do Supabase as migrations ainda pendentes (ex.: `2025_11_29_flow_ai_multitenant.sql` e `2025_12_09_ponto_interval_payroll_guard_chat_dm.sql` — todas são 100% idempotentes).
>
> **Banco novo do zero**: execute o arquivo consolidado `supabase/schema_completo.sql`, que já inclui todas as **11 migrations**, as **38 tabelas**, triggers, índices, RLS e os **8 buckets**.

---

## Como Aplicar no Supabase

### Opção A: Pelo Supabase Dashboard (Recomendado / Sem CLI)

1. Acesse seu painel no [Supabase](https://supabase.com/dashboard) e selecione seu projeto.
2. No menu lateral, acesse **SQL Editor → New query**.
3. **Se o banco já existe**, cole e execute na ordem:
   - `supabase/migrations/2025_11_29_flow_ai_multitenant.sql`
   - `supabase/migrations/2025_12_09_ponto_interval_payroll_guard_chat_dm.sql`
4. **Se o banco for novo do zero**, cole e execute o arquivo único `supabase/schema_completo.sql`.
5. Ao final da Migration 11 (ou do `schema_completo.sql`), confira o resultado da query de auditoria automática: todas as **38 tabelas** devem constar com `rls_ativado = true` e `possui_regra_permissiva_true = false`.

### Opção B: Pelo Supabase CLI

```bash
npx supabase login
npx supabase link --project-ref seu-project-ref
npx supabase db push
```

---

## Configuração das Variáveis de Ambiente

Crie ou atualize o arquivo `.env` na raiz do projeto:

```env
# Frontend + Backend (Publishable / Anon Key pública)
VITE_SUPABASE_URL="https://seu-projeto.supabase.co"
VITE_SUPABASE_ANON_KEY="sb_publishable_..."

# Backend / Edge Functions (EXCLUSIVO no servidor — NUNCA usar prefixo VITE_)
SUPABASE_SERVICE_ROLE_KEY="sb_secret_..."
FLOW_AI_ENCRYPTION_SECRET="segredo_forte_32_ou_mais_caracteres_para_aes_256_gcm"
GEMINI_API_KEY="opcional_para_rotas_legadas"
```

---

## Supabase Edge Functions Disponíveis

As Edge Functions sensíveis estão localizadas em `supabase/functions/`:

```bash
npx supabase functions deploy holerite-pdf
npx supabase functions deploy esocial-xml
npx supabase functions deploy bank-layout-cnab
npx supabase functions deploy ponto-audit
npx supabase functions deploy notify
npx supabase functions deploy lgpd-export
npx supabase functions deploy lgpd-delete
```

---

## Arquitetura de Segurança Garantida

1. **Isolamento Multi-Tenant**: todas as 38 tabelas têm RLS ativo baseado em `public.get_auth_company_id()` e `public.is_super_admin()`, impedindo qualquer vazamento entre empresas.
2. **RBAC Estrito**:
   - `collaborator`: acessa apenas seus próprios holerites, pontos, PDI, férias e skills do Flow IA liberadas para o seu perfil ou ID.
   - `supervisor`: visualiza registros da sua equipe/setor.
   - `hr_manager`: gestão ampla da própria empresa, incluindo configuração da API Key de IA e permissões de skills `.md`.
   - `super_admin`: suporte e administração multi-empresa (bloqueado de aparecer em holerites via aplicação e trigger SQL).
3. **Auditoria com Tamper Detection**: `audit_logs` encadeia hash SHA-256 (`prev_hash`); violações de diretrizes imutáveis no Flow IA também registram auditoria em `support_audit_logs` e travam a conversa (`status = 'terminated'`).
4. **Storage Privado por Tenant**: `licencas-docs`, `ponto-ajustes`, `ponto-fotos`, `onboarding-docs`, `holerites-pdf` e `flow-ai-vault` são privados e isolados por empresa/usuário.
