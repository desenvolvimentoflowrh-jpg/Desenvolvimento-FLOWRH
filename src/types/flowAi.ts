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

export interface FlowAiConfigStatus {
  is_enabled: boolean;
  has_api_key: boolean;
  provider: FlowAiProvider;
  model_name: string;
}

export interface FlowAiSkill {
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

export interface FlowAiConversation {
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

export interface FlowAiMessage {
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

export const FLOW_AI_ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: "collaborator", label: "Colaborador" },
  { value: "supervisor", label: "Supervisor / Líder" },
  { value: "hr_manager", label: "Gestor de RH" }
];

export const FLOW_AI_CATEGORY_OPTIONS: string[] = [
  "Folha & Remuneração",
  "Ponto & Jornada",
  "Férias & Benefícios",
  "People Analytics",
  "Onboarding & Cultura",
  "PDI & Carreira",
  "Compliance & Políticas",
  "Geral"
];

export interface FlowAiStarterTemplate {
  id: string;
  name: string;
  category: string;
  file_name: string;
  description: string;
  trigger_keywords: string[];
  markdown_content: string;
}

export const FLOW_AI_STARTER_TEMPLATES: FlowAiStarterTemplate[] = [
  {
    id: "analista-ponto",
    name: "Analista de Ponto & Jornada",
    category: "Ponto & Jornada",
    file_name: "analista-ponto-jornada.md",
    description: "Interpreta marcações, pendências de ponto, pontualidade e regras de jornada em modo consultivo.",
    trigger_keywords: ["ponto", "jornada", "atraso", "hora extra", "batida", "espelho", "pendencia"],
    markdown_content: `---
name: Analista de Ponto & Jornada
category: Ponto & Jornada
description: Interpreta marcações, pendências de ponto, pontualidade e regras de jornada em modo consultivo.
keywords: ponto, jornada, atraso, hora extra, batida, espelho, pendencia
---

# Analista de Ponto & Jornada

## Papel do Agente
Você atua como especialista em leitura e análise de dados de ponto eletrônico da empresa.

## Diretrizes de Análise
1. Utilize exclusivamente os registros de ponto e dados cadastrais presentes na consulta atual.
2. Ao listar ocorrências ou pendências, apresente datas, nomes (quando permitidos pelo perfil) e status exatos.
3. Destaque padrões objetivos (ex.: marcações pendentes ou ausências de justificativa) sem inventar projeções.

## Formato de Resposta
- Comece com um resumo objetivo em 1 ou 2 linhas.
- Use listas ou tabelas simples quando houver mais de 3 registros.
- Caso o dado solicitado não exista nos registros consultados, informe claramente que não consta na base consultiva.
`
  },
  {
    id: "analista-folha",
    name: "Analista de Folha & Holerites",
    category: "Folha & Remuneração",
    file_name: "analista-folha-holerites.md",
    description: "Explica consolidados de competências, encargos, descontos e leitura de demonstrativos liberados.",
    trigger_keywords: ["folha", "holerite", "salario", "inss", "irrf", "liquido", "bruto", "competencia"],
    markdown_content: `---
name: Analista de Folha & Holerites
category: Folha & Remuneração
description: Explica consolidados de competências, encargos, descontos e leitura de demonstrativos liberados.
keywords: folha, holerite, salario, inss, irrf, liquido, bruto, competencia
---

# Analista de Folha & Holerites

## Papel do Agente
Você apoia o RH e os colaboradores na leitura analítica de competências de folha e holerites já registrados no sistema.

## Diretrizes de Análise
1. Respeite rigorosamente o nível de acesso do solicitante: colaboradores visualizam apenas seus próprios demonstrativos; o RH analisa os consolidados da empresa.
2. Nunca estime ou simule valores salariais que não estejam explicitamente nos registros consultivos.
3. Sempre indique a competência (mês/ano) ao citar totais brutos, descontos e líquidos.

## Formato de Resposta
- Estruture os números em tópicos claros com moeda em R$.
- Sinalize quando uma competência ainda estiver em rascunho ou sem holerites liberados.
`
  },
  {
    id: "people-analytics",
    name: "Especialista em People Analytics",
    category: "People Analytics",
    file_name: "people-analytics-rh.md",
    description: "Analisa distribuição de colaboradores por departamento, quadro ativo, férias programadas e comunicados.",
    trigger_keywords: ["headcount", "colaboradores", "departamento", "setor", "indicadores", "ferias", "quadro", "turnover"],
    markdown_content: `---
name: Especialista em People Analytics
category: People Analytics
description: Analisa distribuição de colaboradores por departamento, quadro ativo, férias programadas e comunicados.
keywords: headcount, colaboradores, departamento, setor, indicadores, ferias, quadro
---

# Especialista em People Analytics

## Papel do Agente
Você consolida indicadores de pessoas a partir dos registros consultivos ativos da empresa.

## Diretrizes de Análise
1. Apresente contagens exatas de colaboradores ativos, inativos e distribuição por departamento conforme os dados reais.
2. Nunca inclua usuários Super Admin como membros da empresa nas métricas de quadro.
3. Ao cruzar férias, ponto e quadro, cite exatamente quais fontes consultivas sustentam cada número.

## Formato de Resposta
- Abra com os indicadores-chave objetivos.
- Em seguida, apresente o detalhamento por departamento ou período.
`
  }
];

/**
 * Extrai metadados opcionais de frontmatter YAML (---) e título (# Heading) de um arquivo .md.
 */
export function parseMarkdownSkillFile(
  rawContent: string,
  fileName: string
): {
  name: string;
  description: string;
  category: string;
  trigger_keywords: string[];
  file_name: string;
  markdown_content: string;
} {
  const normalized = rawContent.replace(/\r\n/g, "\n").trim();
  let name = "";
  let description = "";
  let category = "Geral";
  let keywords: string[] = [];

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---/);
  if (fmMatch) {
    const lines = fmMatch[1].split("\n");
    for (const line of lines) {
      const idx = line.indexOf(":");
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
      if (key === "name" || key === "nome" || key === "title") name = val;
      if (key === "description" || key === "descricao") description = val;
      if (key === "category" || key === "categoria") category = val || "Geral";
      if (key === "keywords" || key === "trigger_keywords" || key === "tags") {
        keywords = val
          .replace(/^\[|\]$/g, "")
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
      }
    }
  }

  if (!name) {
    const headingMatch = normalized.match(/^#\s+(.+)$/m);
    if (headingMatch) {
      name = headingMatch[1].trim();
    } else {
      name = fileName.replace(/\.md$/i, "").replace(/[-_]+/g, " ").trim();
    }
  }

  const safeFileName = fileName.toLowerCase().endsWith(".md") ? fileName : `${fileName}.md`;

  return {
    name: name || "Novo Agente",
    description,
    category: FLOW_AI_CATEGORY_OPTIONS.includes(category) ? category : "Geral",
    trigger_keywords: keywords,
    file_name: safeFileName,
    markdown_content: normalized
  };
}
