import crypto from "crypto";
import { getSupabaseAdmin } from "./supabase";
import {
  FlowAiAccessScope,
  FlowAiCompanyConfigPublic,
  FlowAiCompanyConfigRecord,
  FlowAiConversationMode,
  FlowAiConversationRecord,
  FlowAiMessageRecord,
  FlowAiProvider,
  FlowAiSkillRecord
} from "./flowAiTypes";
import { UserProfile } from "../src/types";

const VAULT_BUCKET = "flow-ai-vault";
let vaultBucketReady = false;

function isMissingTableError(error: any): boolean {
  const code = String(error?.code || "");
  const msg = String(error?.message || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /could not find the table|relation .* does not exist|schema cache/i.test(msg)
  );
}

async function ensureVaultBucket(): Promise<void> {
  if (vaultBucketReady) return;
  const admin = getSupabaseAdmin();
  const { data: buckets } = await admin.storage.listBuckets();
  const exists = Array.isArray(buckets) && buckets.some((b: any) => b.name === VAULT_BUCKET);
  if (!exists) {
    await admin.storage.createBucket(VAULT_BUCKET, {
      public: false,
      fileSizeLimit: 1024 * 1024 * 5
    });
  }
  vaultBucketReady = true;
}

async function readVaultJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    await ensureVaultBucket();
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.storage.from(VAULT_BUCKET).download(filePath);
    if (error || !data) return fallback;
    const text = await data.text();
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

async function writeVaultJson(filePath: string, payload: unknown): Promise<void> {
  await ensureVaultBucket();
  const admin = getSupabaseAdmin();
  const buffer = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
  const { error } = await admin.storage.from(VAULT_BUCKET).upload(filePath, buffer, {
    contentType: "application/json",
    upsert: true
  });
  if (error) {
    throw new Error(`Erro ao persistir dados do Flow IA no Supabase Storage: ${error.message}`);
  }
}

export function toPublicConfig(
  companyId: string,
  record: FlowAiCompanyConfigRecord | null
): FlowAiCompanyConfigPublic {
  if (!record) {
    return {
      company_id: companyId,
      provider: "gemini",
      model_name: "gemini-4-hydrogen",
      has_api_key: false,
      api_key_hint: null,
      is_enabled: false,
      updated_by_name: null,
      updated_at: null
    };
  }
  return {
    company_id: record.company_id,
    provider: record.provider,
    model_name: record.model_name,
    has_api_key: Boolean(record.api_key_encrypted && record.api_key_iv && record.api_key_tag),
    api_key_hint: record.api_key_hint || null,
    is_enabled: Boolean(record.is_enabled),
    updated_by_name: record.updated_by_name || null,
    updated_at: record.updated_at || null
  };
}

export function canUserAccessSkill(skill: FlowAiSkillRecord, authUser: UserProfile): boolean {
  const role = String(authUser.role || "").toLowerCase();
  if (role === "super_admin") return true;
  if (role === "hr_manager" && skill.company_id === authUser.company_id) return true;
  if (!skill.is_active) return false;
  if (skill.company_id !== authUser.company_id) return false;

  if (skill.access_scope === "all_company") return true;
  if (skill.access_scope === "roles") {
    const allowed = (skill.allowed_roles || []).map((r) => String(r).toLowerCase());
    return allowed.includes(role);
  }
  if (skill.access_scope === "specific_users") {
    const allowedIds = (skill.allowed_user_ids || []).map((id) => String(id));
    return allowedIds.includes(String(authUser.id));
  }
  return false;
}

// ============================================================================
// 1. CONFIGURAÇÃO DE PROVEDOR & API KEY POR EMPRESA
// ============================================================================
export async function getCompanyAiConfig(companyId: string): Promise<FlowAiCompanyConfigRecord | null> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_company_configs")
    .select("*")
    .eq("company_id", companyId)
    .maybeSingle();

  if (!error) {
    return (data as FlowAiCompanyConfigRecord | null) || null;
  }
  if (!isMissingTableError(error)) {
    throw new Error(`Erro ao carregar configuração de IA: ${error.message}`);
  }
  return readVaultJson<FlowAiCompanyConfigRecord | null>(`${companyId}/config.json`, null);
}

export async function upsertCompanyAiConfig(
  record: FlowAiCompanyConfigRecord
): Promise<FlowAiCompanyConfigRecord> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_company_configs")
    .upsert(
      {
        id: record.id,
        company_id: record.company_id,
        provider: record.provider,
        model_name: record.model_name,
        api_key_encrypted: record.api_key_encrypted,
        api_key_iv: record.api_key_iv,
        api_key_tag: record.api_key_tag,
        api_key_hint: record.api_key_hint,
        is_enabled: record.is_enabled,
        updated_by: record.updated_by || null,
        updated_by_name: record.updated_by_name || null,
        updated_at: record.updated_at
      },
      { onConflict: "company_id" }
    )
    .select("*")
    .single();

  if (!error && data) {
    return data as FlowAiCompanyConfigRecord;
  }
  if (error && !isMissingTableError(error)) {
    throw new Error(`Erro ao salvar configuração de IA: ${error.message}`);
  }
  await writeVaultJson(`${record.company_id}/config.json`, record);
  return record;
}

// ============================================================================
// 2. SKILLS / AGENTES EM MARKDOWN (.MD) POR EMPRESA
// ============================================================================
export async function listCompanySkills(companyId: string): Promise<FlowAiSkillRecord[]> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_skills")
    .select("*")
    .eq("company_id", companyId)
    .order("updated_at", { ascending: false });

  if (!error) {
    return (Array.isArray(data) ? data : []) as FlowAiSkillRecord[];
  }
  if (!isMissingTableError(error)) {
    throw new Error(`Erro ao listar skills da empresa: ${error.message}`);
  }
  const stored = await readVaultJson<FlowAiSkillRecord[]>(`${companyId}/skills.json`, []);
  return stored.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function getCompanySkillById(
  companyId: string,
  skillId: string
): Promise<FlowAiSkillRecord | null> {
  const skills = await listCompanySkills(companyId);
  return skills.find((s) => s.id === skillId) || null;
}

export async function saveCompanySkill(skill: FlowAiSkillRecord): Promise<FlowAiSkillRecord> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_skills")
    .upsert(skill, { onConflict: "id" })
    .select("*")
    .single();

  if (!error && data) {
    return data as FlowAiSkillRecord;
  }
  if (error && !isMissingTableError(error)) {
    throw new Error(`Erro ao salvar skill: ${error.message}`);
  }

  const existing = await readVaultJson<FlowAiSkillRecord[]>(`${skill.company_id}/skills.json`, []);
  const idx = existing.findIndex((s) => s.id === skill.id);
  if (idx >= 0) {
    existing[idx] = skill;
  } else {
    existing.unshift(skill);
  }
  await writeVaultJson(`${skill.company_id}/skills.json`, existing);
  return skill;
}

export async function deleteCompanySkill(companyId: string, skillId: string): Promise<boolean> {
  const admin = getSupabaseAdmin();
  const { error } = await admin
    .from("flow_ai_skills")
    .delete()
    .eq("company_id", companyId)
    .eq("id", skillId);

  if (!error) return true;
  if (!isMissingTableError(error)) {
    throw new Error(`Erro ao remover skill: ${error.message}`);
  }

  const existing = await readVaultJson<FlowAiSkillRecord[]>(`${companyId}/skills.json`, []);
  const filtered = existing.filter((s) => s.id !== skillId);
  await writeVaultJson(`${companyId}/skills.json`, filtered);
  return filtered.length !== existing.length;
}

// ============================================================================
// 3. CONVERSAS E MENSAGENS (COM SUPORTE A ENCERRAMENTO IRREVERSÍVEL)
// ============================================================================
interface VaultConversationsBundle {
  conversations: FlowAiConversationRecord[];
  messages: FlowAiMessageRecord[];
}

function getConversationVaultPath(companyId: string, userId: string): string {
  return `${companyId}/conversations/${userId}.json`;
}

export async function listUserConversations(
  companyId: string,
  userId: string
): Promise<FlowAiConversationRecord[]> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_conversations")
    .select("*")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(40);

  if (!error) {
    return (Array.isArray(data) ? data : []) as FlowAiConversationRecord[];
  }
  if (!isMissingTableError(error)) {
    throw new Error(`Erro ao listar conversas do Flow IA: ${error.message}`);
  }
  const bundle = await readVaultJson<VaultConversationsBundle>(
    getConversationVaultPath(companyId, userId),
    { conversations: [], messages: [] }
  );
  return bundle.conversations.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 40);
}

export async function getConversationById(
  companyId: string,
  userId: string,
  conversationId: string
): Promise<FlowAiConversationRecord | null> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_conversations")
    .select("*")
    .eq("id", conversationId)
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!error) {
    return (data as FlowAiConversationRecord | null) || null;
  }
  if (!isMissingTableError(error)) {
    throw new Error(`Erro ao carregar conversa: ${error.message}`);
  }
  const bundle = await readVaultJson<VaultConversationsBundle>(
    getConversationVaultPath(companyId, userId),
    { conversations: [], messages: [] }
  );
  return bundle.conversations.find((c) => c.id === conversationId) || null;
}

export async function createConversation(params: {
  companyId: string;
  userId: string;
  mode: FlowAiConversationMode;
  skillId: string | null;
  title: string;
}): Promise<FlowAiConversationRecord> {
  const now = new Date().toISOString();
  const record: FlowAiConversationRecord = {
    id: crypto.randomUUID(),
    company_id: params.companyId,
    user_id: params.userId,
    mode: params.mode,
    skill_id: params.skillId,
    title: params.title || "Nova conversa",
    status: "active",
    termination_reason: null,
    terminated_at: null,
    created_at: now,
    updated_at: now
  };

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_conversations")
    .insert(record)
    .select("*")
    .single();

  if (!error && data) {
    return data as FlowAiConversationRecord;
  }
  if (error && !isMissingTableError(error)) {
    throw new Error(`Erro ao criar conversa: ${error.message}`);
  }

  const vaultPath = getConversationVaultPath(params.companyId, params.userId);
  const bundle = await readVaultJson<VaultConversationsBundle>(vaultPath, {
    conversations: [],
    messages: []
  });
  bundle.conversations.unshift(record);
  await writeVaultJson(vaultPath, bundle);
  return record;
}

export async function updateConversationRecord(
  conversation: FlowAiConversationRecord
): Promise<FlowAiConversationRecord> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_conversations")
    .update({
      title: conversation.title,
      mode: conversation.mode,
      skill_id: conversation.skill_id,
      status: conversation.status,
      termination_reason: conversation.termination_reason,
      terminated_at: conversation.terminated_at,
      updated_at: conversation.updated_at
    })
    .eq("id", conversation.id)
    .eq("company_id", conversation.company_id)
    .eq("user_id", conversation.user_id)
    .select("*")
    .single();

  if (!error && data) {
    return data as FlowAiConversationRecord;
  }
  if (error && !isMissingTableError(error)) {
    throw new Error(`Erro ao atualizar conversa: ${error.message}`);
  }

  const vaultPath = getConversationVaultPath(conversation.company_id, conversation.user_id);
  const bundle = await readVaultJson<VaultConversationsBundle>(vaultPath, {
    conversations: [],
    messages: []
  });
  const idx = bundle.conversations.findIndex((c) => c.id === conversation.id);
  if (idx >= 0) {
    bundle.conversations[idx] = conversation;
  } else {
    bundle.conversations.unshift(conversation);
  }
  await writeVaultJson(vaultPath, bundle);
  return conversation;
}

export async function deleteConversation(
  companyId: string,
  userId: string,
  conversationId: string
): Promise<void> {
  const admin = getSupabaseAdmin();
  const { error } = await admin
    .from("flow_ai_conversations")
    .delete()
    .eq("id", conversationId)
    .eq("company_id", companyId)
    .eq("user_id", userId);

  if (!error) return;
  if (!isMissingTableError(error)) {
    throw new Error(`Erro ao excluir conversa: ${error.message}`);
  }

  const vaultPath = getConversationVaultPath(companyId, userId);
  const bundle = await readVaultJson<VaultConversationsBundle>(vaultPath, {
    conversations: [],
    messages: []
  });
  bundle.conversations = bundle.conversations.filter((c) => c.id !== conversationId);
  bundle.messages = bundle.messages.filter((m) => m.conversation_id !== conversationId);
  await writeVaultJson(vaultPath, bundle);
}

export async function listConversationMessages(
  companyId: string,
  userId: string,
  conversationId: string
): Promise<FlowAiMessageRecord[]> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_messages")
    .select("*")
    .eq("company_id", companyId)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(120);

  if (!error) {
    return (Array.isArray(data) ? data : []) as FlowAiMessageRecord[];
  }
  if (!isMissingTableError(error)) {
    throw new Error(`Erro ao listar mensagens da conversa: ${error.message}`);
  }

  const vaultPath = getConversationVaultPath(companyId, userId);
  const bundle = await readVaultJson<VaultConversationsBundle>(vaultPath, {
    conversations: [],
    messages: []
  });
  return bundle.messages
    .filter((m) => m.conversation_id === conversationId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function appendConversationMessage(
  userId: string,
  message: FlowAiMessageRecord
): Promise<FlowAiMessageRecord> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("flow_ai_messages")
    .insert(message)
    .select("*")
    .single();

  if (!error && data) {
    return data as FlowAiMessageRecord;
  }
  if (error && !isMissingTableError(error)) {
    throw new Error(`Erro ao salvar mensagem: ${error.message}`);
  }

  const vaultPath = getConversationVaultPath(message.company_id, userId);
  const bundle = await readVaultJson<VaultConversationsBundle>(vaultPath, {
    conversations: [],
    messages: []
  });
  bundle.messages.push(message);
  await writeVaultJson(vaultPath, bundle);
  return message;
}

export async function recordFlowAiAuditEvent(params: {
  actorId: string;
  actorName: string;
  companyId: string;
  action: string;
  details: string;
}): Promise<void> {
  try {
    const admin = getSupabaseAdmin();
    const [{ data: actorRow }, { data: companyRow }] = await Promise.all([
      admin.from("users").select("email").eq("id", params.actorId).maybeSingle(),
      admin.from("companies").select("name").eq("id", params.companyId).maybeSingle()
    ]);

    await admin.from("support_audit_logs").insert({
      admin_id: params.actorId,
      admin_name: params.actorName,
      admin_email: actorRow?.email || "sistema@flowrh.internal",
      target_company_id: params.companyId,
      target_company_name: companyRow?.name || "Empresa",
      action: `${params.action}: ${params.details}`.slice(0, 500)
    });
  } catch {
    // Non-blocking audit insert
  }
}

export function slugifySkillName(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || `skill-${crypto.randomBytes(3).toString("hex")}`;
}

export function normalizeAccessScope(val: unknown): FlowAiAccessScope {
  if (val === "roles" || val === "specific_users") return val;
  return "all_company";
}

export function normalizeProvider(val: unknown): FlowAiProvider {
  if (val === "openai" || val === "anthropic") return val;
  return "gemini";
}
