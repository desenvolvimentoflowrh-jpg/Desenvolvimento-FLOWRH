export type FlowAiProvider = "gemini" | "openai" | "anthropic";
export type FlowAiAccessScope = "all_company" | "roles" | "specific_users";
export type FlowAiConversationMode = "auto" | "agent";
export type FlowAiConversationStatus = "active" | "terminated";

export interface FlowAiProviderModelOption {
  id: string;
  label: string;
  note: string;
}

export interface FlowAiProviderDefinition {
  id: FlowAiProvider;
  label: string;
  defaultModel: string;
  keyPrefixHint: string;
  models: FlowAiProviderModelOption[];
}

export const FLOW_AI_PROVIDERS: FlowAiProviderDefinition[] = [
  {
    id: "gemini",
    label: "Google Gemini",
    defaultModel: "gemini-4-hydrogen",
    keyPrefixHint: "AIza...",
    models: [
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Recomendado)", note: "Rápido e preciso para análise de dados de RH" },
      { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite", note: "Baixa latência para consultas objetivas" },
      { id: "gemini-4-neon", label: "Gemini 4 Neon", note: "Raciocínio avançado em cruzamentos complexos" }
    ]
  },
  {
    id: "openai",
    label: "OpenAI (ChatGPT)",
    defaultModel: "gpt-4o-mini",
    keyPrefixHint: "sk-...",
    models: [
      { id: "gpt-4o-mini", label: "GPT-4o mini (Recomendado)", note: "Equilíbrio entre velocidade e custo" },
      { id: "gpt-4.1-mini", label: "GPT-4.1 mini", note: "Alta fidelidade em instruções Markdown" },
      { id: "gpt-4o", label: "GPT-4o", note: "Análise aprofundada de indicadores" }
    ]
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    defaultModel: "claude-sonnet-4-20250514",
    keyPrefixHint: "sk-ant-...",
    models: [
      { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4 (Recomendado)", note: "Excelente aderência a regras em .md" },
      { id: "claude-3-5-haiku-latest", label: "Claude 3.5 Haiku", note: "Respostas rápidas e econômicas" }
    ]
  }
];

export interface FlowAiCompanyConfigRecord {
  id: string;
  company_id: string;
  provider: FlowAiProvider;
  model_name: string;
  api_key_encrypted: string | null;
  api_key_iv: string | null;
  api_key_tag: string | null;
  api_key_hint: string | null;
  is_enabled: boolean;
  updated_by?: string | null;
  updated_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FlowAiCompanyConfigPublic {
  company_id: string;
  provider: FlowAiProvider;
  model_name: string;
  has_api_key: boolean;
  api_key_hint: string | null;
  is_enabled: boolean;
  updated_by_name?: string | null;
  updated_at?: string | null;
}

export interface FlowAiSkillRecord {
  id: string;
  company_id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  file_name: string;
  markdown_content: string;
  trigger_keywords: string[];
  is_active: boolean;
  access_scope: FlowAiAccessScope;
  allowed_roles: string[];
  allowed_user_ids: string[];
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FlowAiConversationRecord {
  id: string;
  company_id: string;
  user_id: string;
  mode: FlowAiConversationMode;
  skill_id: string | null;
  title: string;
  status: FlowAiConversationStatus;
  termination_reason: string | null;
  terminated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FlowAiMessageRecord {
  id: string;
  conversation_id: string;
  company_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  resolved_skill_id: string | null;
  resolved_skill_name: string | null;
  provider: string | null;
  model_name: string | null;
  data_sources_used: string[];
  is_termination_notice: boolean;
  created_at: string;
}

export interface FlowAiConsultativeEndpointItem {
  id: string;
  label: string;
  scope: string;
  mode: "READ-ONLY";
  description: string;
}

export const CONSULTATIVE_CATALOG: FlowAiConsultativeEndpointItem[] = [
  {
    id: "company_profile",
    label: "Cadastro da Empresa",
    scope: "Todos da empresa",
    mode: "READ-ONLY",
    description: "Nome, segmento, razão social e estrutura departamental (sem chaves ou credenciais)."
  },
  {
    id: "employees_directory",
    label: "Quadro de Colaboradores Ativos",
    scope: "RH / Super Admin (empresa) · Líderes (setor) · Colaborador (próprio)",
    mode: "READ-ONLY",
    description: "Nomes, cargos, departamentos, datas de admissão e status de onboarding (exclui senhas e segredos)."
  },
  {
    id: "time_records",
    label: "Registros de Ponto & Jornada",
    scope: "Conforme RBAC do solicitante",
    mode: "READ-ONLY",
    description: "Marcações recentes de entrada/saída, pendências de aprovação e indicadores de pontualidade."
  },
  {
    id: "vacations_licenses",
    label: "Férias & Licenças",
    scope: "Conforme RBAC do solicitante",
    mode: "READ-ONLY",
    description: "Solicitações aprovadas, pendentes e períodos programados."
  },
  {
    id: "payroll_summary",
    label: "Competências de Folha & Holerites",
    scope: "RH / Super Admin (totais da empresa) · Colaborador (próprios holerites disponíveis)",
    mode: "READ-ONLY",
    description: "Totais consolidados por competência, alertas de validação e demonstrativos liberados."
  },
  {
    id: "pdi_mural",
    label: "Metas de PDI & Comunicados do Mural",
    scope: "Conforme RBAC do solicitante",
    mode: "READ-ONLY",
    description: "Progresso de metas de desenvolvimento e avisos oficiais publicados na empresa."
  }
];
