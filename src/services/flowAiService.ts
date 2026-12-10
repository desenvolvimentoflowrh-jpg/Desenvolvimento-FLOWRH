import { apiFetch } from "./apiClient";
import {
  FlowAiAccessScope,
  FlowAiCompanyConfigPublic,
  FlowAiConfigStatus,
  FlowAiConsultativeEndpointItem,
  FlowAiConversation,
  FlowAiConversationMode,
  FlowAiMessage,
  FlowAiProvider,
  FlowAiProviderDefinition,
  FlowAiSkill
} from "../types/flowAi";

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errMessage =
      typeof data?.error === "string" && data.error.trim()
        ? data.error
        : `Falha na requisição (HTTP ${response.status}).`;
    const err = new Error(errMessage) as Error & { status?: number; payload?: any };
    err.status = response.status;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export async function fetchFlowAiConfig(companyId?: string): Promise<{
  config: FlowAiCompanyConfigPublic;
  providers: FlowAiProviderDefinition[];
  consultativeCatalog: FlowAiConsultativeEndpointItem[];
}> {
  const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  const res = await apiFetch(`/api/flow-ai/config${qs}`);
  return parseJsonResponse(res);
}

export async function saveFlowAiConfig(payload: {
  company_id?: string;
  provider: FlowAiProvider;
  model_name: string;
  is_enabled: boolean;
  api_key?: string;
  clear_api_key?: boolean;
}): Promise<{ config: FlowAiCompanyConfigPublic }> {
  const res = await apiFetch("/api/flow-ai/config", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
  return parseJsonResponse(res);
}

export async function testFlowAiConfig(payload: {
  company_id?: string;
  provider: FlowAiProvider;
  model_name: string;
  api_key?: string;
}): Promise<{ ok: boolean; latencyMs: number; model: string; message: string }> {
  const res = await apiFetch("/api/flow-ai/config/test", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return parseJsonResponse(res);
}

export async function fetchFlowAiSkills(params: {
  companyId?: string;
  manage?: boolean;
}): Promise<{
  skills: FlowAiSkill[];
  canManage: boolean;
  configStatus: FlowAiConfigStatus;
}> {
  const query = new URLSearchParams();
  if (params.companyId) query.set("companyId", params.companyId);
  if (params.manage) query.set("manage", "1");
  const qs = query.toString() ? `?${query.toString()}` : "";
  const res = await apiFetch(`/api/flow-ai/skills${qs}`);
  return parseJsonResponse(res);
}

export interface UpsertSkillPayload {
  company_id?: string;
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
}

export async function createFlowAiSkill(payload: UpsertSkillPayload): Promise<{ skill: FlowAiSkill }> {
  const res = await apiFetch("/api/flow-ai/skills", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return parseJsonResponse(res);
}

export async function updateFlowAiSkill(
  skillId: string,
  payload: Partial<UpsertSkillPayload>
): Promise<{ skill: FlowAiSkill }> {
  const res = await apiFetch(`/api/flow-ai/skills/${encodeURIComponent(skillId)}`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
  return parseJsonResponse(res);
}

export async function deleteFlowAiSkill(skillId: string, companyId?: string): Promise<{ ok: boolean }> {
  const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  const res = await apiFetch(`/api/flow-ai/skills/${encodeURIComponent(skillId)}${qs}`, {
    method: "DELETE"
  });
  return parseJsonResponse(res);
}

export async function fetchFlowAiConversations(companyId?: string): Promise<{
  conversations: FlowAiConversation[];
}> {
  const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  const res = await apiFetch(`/api/flow-ai/conversations${qs}`);
  return parseJsonResponse(res);
}

export async function createFlowAiConversation(payload: {
  company_id?: string;
  mode: FlowAiConversationMode;
  skill_id?: string | null;
  title?: string;
}): Promise<{ conversation: FlowAiConversation }> {
  const res = await apiFetch("/api/flow-ai/conversations", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return parseJsonResponse(res);
}

export async function deleteFlowAiConversation(
  conversationId: string,
  companyId?: string
): Promise<{ ok: boolean }> {
  const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  const res = await apiFetch(`/api/flow-ai/conversations/${encodeURIComponent(conversationId)}${qs}`, {
    method: "DELETE"
  });
  return parseJsonResponse(res);
}

export async function fetchFlowAiMessages(
  conversationId: string,
  companyId?: string
): Promise<{
  conversation: FlowAiConversation;
  messages: FlowAiMessage[];
}> {
  const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  const res = await apiFetch(
    `/api/flow-ai/conversations/${encodeURIComponent(conversationId)}/messages${qs}`
  );
  return parseJsonResponse(res);
}

export async function sendFlowAiChatMessage(payload: {
  company_id?: string;
  conversation_id?: string | null;
  mode: FlowAiConversationMode;
  skill_id?: string | null;
  message: string;
}): Promise<{
  conversation: FlowAiConversation;
  userMessage: FlowAiMessage;
  assistantMessage: FlowAiMessage;
  terminated: boolean;
}> {
  const res = await apiFetch("/api/flow-ai/chat", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return parseJsonResponse(res);
}
