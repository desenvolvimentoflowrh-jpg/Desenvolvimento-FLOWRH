import express from "express";
import path from "path";
import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import {
  PORT,
  GEMINI_MODEL,
  POLICY_CONTEXT,
  RESUME_SCREENING_PROMPT
} from "./config";
import {
  UserProfile,
  UserRole,
  Company,
  ChatChannel,
  ChatMessage,
  PayrollEarningRule,
  PayrollPeriod,
  Payslip,
  TimeRecord
} from "./src/types";
import { UserPresenceState, UserPresenceStatus } from "./src/types/presence";
import { processarHoleriteIndividual } from "./src/utils/payrollCalculations";
import {
  isSuperAdminRole,
  getActivePayrollEmployees,
  validateCompanyPayrollReadiness,
  buildPayrollAlertsFromReport
} from "./src/utils/payrollValidation";
import {
  getSupabaseAdmin,
  getSupabaseServerConfig,
  createSupabaseAuthClient,
  DEFAULT_AVATAR,
  DEFAULT_COMPANY_LOGO,
  normalizeDomain,
  mapCompanyFromDb,
  mapUserFromDb,
  mapTimeRecordFromDb,
  mapPontoAuditFromDb,
  mapInvitationFromDb,
  mapSupportAuditFromDb,
  mapPostFromDb,
  mapVacationFromDb,
  mapLicenseFromDb,
  decodeJwtIatMs,
  validateCameraPhotoPayload,
  parseOnboardingObservations,
  encodeOnboardingObservations
} from "./server/supabase";
import {
  CONSULTATIVE_CATALOG,
  FLOW_AI_PROVIDERS,
  FlowAiCompanyConfigRecord,
  FlowAiConversationMode,
  FlowAiMessageRecord,
  FlowAiSkillRecord
} from "./server/flowAiTypes";
import { decryptApiKey, encryptApiKey } from "./server/flowAiCrypto";
import {
  IMMUTABLE_CONSTITUTION_PROMPT,
  inspectPromptForImmutableViolation,
  parseModelTerminationSignal,
  routeSkillForMessage,
  sanitizeSkillMarkdownForSystem
} from "./server/flowAiGuardrails";
import { buildConsultativeSnapshot } from "./server/flowAiConsultativeGateway";
import { executeFlowAiProvider, testFlowAiProviderConnection } from "./server/flowAiProviders";
import {
  appendConversationMessage,
  canUserAccessSkill,
  createConversation,
  deleteCompanySkill,
  deleteConversation,
  getCompanyAiConfig,
  getCompanySkillById,
  getConversationById,
  listCompanySkills,
  listConversationMessages,
  listUserConversations,
  normalizeAccessScope,
  normalizeProvider,
  recordFlowAiAuditEvent,
  saveCompanySkill,
  slugifySkillName,
  toPublicConfig,
  updateConversationRecord,
  upsertCompanyAiConfig
} from "./server/flowAiStore";

dotenv.config();

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000;
const INVITATION_DEFAULT_TTL_HOURS = 48;

interface AuthenticatedRequest extends express.Request {
  authUser?: UserProfile;
  authToken?: string;
}

// Presença em tempo real e clientes SSE (efêmero em memória — dados persistentes 100% no Supabase)
const presenceMap = new Map<string, UserPresenceState>();
const unreadCounterMap = new Map<string, Record<string, number>>(); // channelId -> { email: count }

interface SSEClient {
  id: string;
  res: express.Response;
  userId: string;
  userEmail: string;
  companyId: string;
  role: string;
}

const sseClients = new Set<SSEClient>();

function broadcastRealtimeEvent(event: string, payload: any, targetCompanyId?: string) {
  const data = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
  for (const client of sseClients) {
    if (!targetCompanyId || client.role === "super_admin" || client.companyId === targetCompanyId) {
      try {
        client.res.write(`data: ${data}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  }
}

function revokeUserSSE(userId: string, reason: string) {
  const payload = JSON.stringify({
    event: "session:revoked",
    payload: { reason },
    timestamp: new Date().toISOString()
  });
  for (const client of sseClients) {
    if (client.userId === userId) {
      try {
        client.res.write(`data: ${payload}\n\n`);
        client.res.end();
      } catch {
        // ignore
      }
      sseClients.delete(client);
    }
  }
}

function revokeCompanySSE(companyId: string, reason: string) {
  const payload = JSON.stringify({
    event: "session:revoked",
    payload: { reason },
    timestamp: new Date().toISOString()
  });
  for (const client of sseClients) {
    if (client.companyId === companyId && client.role !== "super_admin") {
      try {
        client.res.write(`data: ${payload}\n\n`);
        client.res.end();
      } catch {
        // ignore
      }
      sseClients.delete(client);
    }
  }
}

function isSuperAdmin(user?: { role?: string } | null): boolean {
  return String(user?.role || "").toLowerCase() === "super_admin";
}

function isManagerOrAbove(user?: { role?: string } | null): boolean {
  const r = String(user?.role || "").toLowerCase();
  return r === "hr_manager" || r === "super_admin" || r === "gestor";
}

function isSupervisorOrAbove(user?: { role?: string } | null): boolean {
  const r = String(user?.role || "").toLowerCase();
  return r === "supervisor" || r === "hr_manager" || r === "super_admin" || r === "gestor" || r === "lider";
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const queryToken = req.query.token;
  if (typeof queryToken === "string" && queryToken.trim()) {
    return queryToken.trim();
  }
  return null;
}

function sanitizeText(val: unknown, maxLen = 5000): string {
  if (typeof val !== "string") return "";
  return val.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, maxLen);
}

function generateSecureToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

function generateTemporaryPassword(): string {
  return `Flow#${crypto.randomBytes(6).toString("base64url")}9`;
}

// Rate Limiter em memória por IP
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();
function rateLimiter(req: express.Request, res: express.Response, next: express.NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const key = `${ip}:${req.path}`;
  const now = Date.now();
  const entry = rateLimitStore.get(key);

  if (!entry || entry.resetAt < now) {
    rateLimitStore.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }

  if (entry.count >= 60) {
    res.status(429).json({ error: "Muitas requisições em pouco tempo. Aguarde 1 minuto e tente novamente." });
    return;
  }

  entry.count += 1;
  next();
}

/**
 * Garante que um usuário autenticado no Supabase Auth possua perfil sincronizado em public.users.
 */
async function ensurePublicUserProfile(authUserId: string, email: string, metadata?: Record<string, any>) {
  const admin = getSupabaseAdmin();

  const { data: existing, error } = await admin
    .from("users")
    .select("*")
    .eq("id", authUserId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  if (existing) {
    return existing;
  }

  // Fallback seguro para contas criadas no Auth antes da criação do trigger
  let companyId: string | null = metadata?.company_id || null;
  if (!companyId) {
    const { data: firstComp } = await admin
      .from("companies")
      .select("id")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (firstComp?.id) {
      companyId = firstComp.id;
    } else {
      const { data: createdComp, error: compErr } = await admin
        .from("companies")
        .insert({
          name: "Organização Principal Flow RH",
          segment: "Tecnologia",
          active: true,
          plan_name: "Enterprise",
          max_seats: 100
        })
        .select("id")
        .single();
      if (compErr) throw compErr;
      companyId = createdComp.id;
    }
  }

  const normalizedEmail = email.trim().toLowerCase();
  const displayName =
    metadata?.name ||
    normalizedEmail
      .split("@")[0]
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (l) => l.toUpperCase());

  const { data: inserted, error: insErr } = await admin
    .from("users")
    .upsert(
      {
        id: authUserId,
        email: normalizedEmail,
        name: displayName,
        role: "collaborator",
        company_id: companyId,
        department: metadata?.department || "Operações",
        active: true,
        onboarding_status: "concluido",
        contract_status: "ativo",
        must_change_password: false
      },
      { onConflict: "id" }
    )
    .select("*")
    .single();

  if (insErr) throw insErr;
  return inserted;
}

/**
 * Middleware de autenticação via JWT real do Supabase Auth + checagem de revogação imediata
 */
async function resolveAuthenticatedUser(token: string): Promise<{ user?: UserProfile; error?: string; status?: number }> {
  const admin = getSupabaseAdmin();
  const { data: authData, error: authError } = await admin.auth.getUser(token);

  if (authError || !authData?.user) {
    return { status: 401, error: "Sessão expirada ou inválida. Faça login novamente." };
  }

  const row = await ensurePublicUserProfile(
    authData.user.id,
    authData.user.email || "",
    authData.user.user_metadata
  );

  if (row.active === false) {
    return { status: 401, error: "Sua conta foi inativada pelo administrador. Sessão encerrada." };
  }

  // Checa revogação imediata de sessão por timestamp
  if (row.session_revoked_at) {
    const revokedMs = new Date(row.session_revoked_at).getTime();
    const tokenIatMs = decodeJwtIatMs(token);
    if (tokenIatMs !== null && tokenIatMs + 2000 < revokedMs) {
      return { status: 401, error: "Sua sessão foi revogada pelo administrador. Faça login novamente." };
    }
  }

  // Checa se a empresa está ativa (exceto Super Admin)
  if (row.role !== "super_admin") {
    const { data: company } = await admin
      .from("companies")
      .select("id, name, active, inactivation_date")
      .eq("id", row.company_id)
      .maybeSingle();

    if (company) {
      const today = new Date().toISOString().slice(0, 10);
      const isExpired = Boolean(company.inactivation_date && today >= company.inactivation_date);
      if (company.active === false || isExpired) {
        return {
          status: 401,
          error: `Acesso suspenso: a organização "${company.name}" está inativada.`
        };
      }
    }
  }

  return { user: mapUserFromDb(row) };
}

async function requireAuth(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: "Autenticação obrigatória. Token Bearer ausente." });
    return;
  }

  try {
    const result = await resolveAuthenticatedUser(token);
    if (!result.user) {
      res.status(result.status || 401).json({ error: result.error || "Não autorizado." });
      return;
    }
    req.authUser = result.user;
    req.authToken = token;
    next();
  } catch (err: any) {
    console.error("[requireAuth] Erro ao validar sessão Supabase:", err?.message || err);
    res.status(500).json({ error: "Erro interno ao validar autenticação no Supabase." });
  }
}

function authorize(allowedRoles: string[]) {
  return async (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
    await requireAuth(req, res, () => {
      const role = String(req.authUser?.role || "").toLowerCase();
      if (!allowedRoles.includes(role)) {
        res.status(403).json({ error: "Acesso negado para o seu perfil de permissão." });
        return;
      }
      next();
    });
  };
}

function resolveTenantCompanyId(req: AuthenticatedRequest, requestedCompanyId?: string): string {
  const authUser = req.authUser!;
  if (isSuperAdmin(authUser) && requestedCompanyId && requestedCompanyId.trim()) {
    return requestedCompanyId.trim();
  }
  return authUser.company_id;
}

async function broadcastUsersUpdated(companyId: string) {
  try {
    const admin = getSupabaseAdmin();
    const { data } = await admin
      .from("users")
      .select("*")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false });
    if (Array.isArray(data)) {
      broadcastRealtimeEvent(
        "users:updated",
        { companyId, users: data.map(mapUserFromDb) },
        companyId
      );
    }
  } catch {
    // ignore
  }
}

async function enforceCompanyGovernanceInServer(companyId: string, email: string, checkSeatLimit: boolean, excludeUserId?: string) {
  const admin = getSupabaseAdmin();
  const { data: comp, error } = await admin
    .from("companies")
    .select("*")
    .eq("id", companyId)
    .maybeSingle();

  if (error || !comp) {
    return { ok: false, error: "Organização (company_id) não encontrada no Supabase." };
  }

  if (comp.restrict_email_domain && comp.domain) {
    const expected = normalizeDomain(comp.domain);
    const emailDomain = email.trim().toLowerCase().split("@")[1] || "";
    if (expected && emailDomain !== expected) {
      return {
        ok: false,
        error: `Política de domínio ativa: o e-mail deve pertencer ao domínio @${expected}.`
      };
    }
  }

  if (checkSeatLimit && typeof comp.max_seats === "number" && comp.max_seats > 0) {
    let q = admin
      .from("users")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .eq("active", true)
      .neq("role", "super_admin");
    if (excludeUserId) {
      q = q.neq("id", excludeUserId);
    }
    const { count } = await q;
    if ((count || 0) >= comp.max_seats) {
      return {
        ok: false,
        error: `Limite de licenças do plano atingido (${comp.max_seats} colaboradores ativos). Aumente o limite do plano para adicionar mais usuários.`
      };
    }
  }

  return { ok: true, company: comp };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "20mb" }));

  // ============================================================================
  // HEALTH & SUPABASE STATUS
  // ============================================================================
  app.get("/api/health", async (_req, res) => {
    try {
      const admin = getSupabaseAdmin();
      const { error } = await admin.from("companies").select("id", { count: "exact", head: true });
      res.json({
        status: error ? "degraded" : "ok",
        database: "supabase",
        connected: !error,
        timestamp: new Date().toISOString()
      });
    } catch (err: any) {
      res.status(503).json({
        status: "error",
        database: "supabase",
        connected: false,
        error: err?.message || "Supabase indisponível"
      });
    }
  });

  app.get("/api/supabase/status", requireAuth, async (_req, res) => {
    const { url, anonKey } = getSupabaseServerConfig();
    if (!url || !anonKey) {
      res.json({
        configured: false,
        connected: false,
        url: null,
        message: "Supabase não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY."
      });
      return;
    }

    try {
      const headers: Record<string, string> = { apikey: anonKey };
      if (anonKey.startsWith("eyJ")) {
        headers.Authorization = `Bearer ${anonKey}`;
      }

      const [authRes, restRes] = await Promise.all([
        fetch(`${url}/auth/v1/settings`, { headers }),
        fetch(`${url}/rest/v1/companies?select=id&limit=1`, { headers })
      ]);

      const isConnected = authRes.ok && restRes.ok;
      res.json({
        configured: true,
        connected: isConnected,
        url,
        statusCode: restRes.status,
        authStatusCode: authRes.status,
        message: isConnected
          ? "Conexão 100% ativa com Supabase (Auth, PostgreSQL e RLS operacionais)!"
          : `Falha na conexão: Auth HTTP ${authRes.status} / REST HTTP ${restRes.status}`
      });
    } catch (err: any) {
      res.json({
        configured: true,
        connected: false,
        url,
        message: `Erro ao conectar com Supabase: ${err?.message || "Erro desconhecido"}`
      });
    }
  });

  // ============================================================================
  // AUTENTICAÇÃO REAL VIA SUPABASE AUTH
  // ============================================================================
  app.post("/api/auth/login", rateLimiter, async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      res.status(400).json({ error: "E-mail corporativo e senha são obrigatórios." });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const admin = getSupabaseAdmin();

    try {
      // 1. Verifica bloqueio temporário por excesso de tentativas incorretas em public.users
      const { data: preUser } = await admin
        .from("users")
        .select("*")
        .ilike("email", normalizedEmail)
        .maybeSingle();

      if (preUser?.locked_until) {
        const lockExpiresMs = new Date(preUser.locked_until).getTime();
        if (lockExpiresMs > Date.now()) {
          const remainingMin = Math.max(1, Math.ceil((lockExpiresMs - Date.now()) / 60000));
          res.status(423).json({
            error: `Conta temporariamente bloqueada por excesso de tentativas incorretas. Tente novamente em ${remainingMin} minuto(s) ou solicite desbloqueio ao RH.`
          });
          return;
        }
        await admin
          .from("users")
          .update({ locked_until: null, failed_login_attempts: 0 })
          .eq("id", preUser.id);
      }

      // 2. Autentica diretamente no Supabase Auth
      const authClient = createSupabaseAuthClient();
      const { data: signInData, error: signInError } = await authClient.auth.signInWithPassword({
        email: normalizedEmail,
        password: String(password)
      });

      if (signInError || !signInData?.session || !signInData?.user) {
        if (preUser) {
          const attempts = Number(preUser.failed_login_attempts || 0) + 1;
          if (attempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
            const lockedUntil = new Date(Date.now() + ACCOUNT_LOCKOUT_MS).toISOString();
            await admin
              .from("users")
              .update({ locked_until: lockedUntil, failed_login_attempts: 0 })
              .eq("id", preUser.id);
            broadcastUsersUpdated(preUser.company_id);
            res.status(423).json({
              error: `Conta bloqueada por 15 minutos após ${MAX_FAILED_LOGIN_ATTEMPTS} tentativas incorretas de senha. Aguarde ou solicite desbloqueio ao RH.`
            });
            return;
          }
          await admin
            .from("users")
            .update({ failed_login_attempts: attempts })
            .eq("id", preUser.id);
        }

        const msg =
          signInError?.message?.toLowerCase().includes("email not confirmed")
            ? "Seu e-mail ainda não foi confirmado no Supabase Auth. Confirme o e-mail ou peça ao administrador para confirmar a conta."
            : "E-mail corporativo ou senha inválidos. Verifique suas credenciais e tente novamente.";

        res.status(401).json({ error: msg });
        return;
      }

      // 3. Carrega ou sincroniza perfil em public.users
      const userRow = await ensurePublicUserProfile(
        signInData.user.id,
        signInData.user.email || normalizedEmail,
        signInData.user.user_metadata
      );

      // 4. Valida status da empresa (exceto Super Admin)
      if (userRow.role !== "super_admin") {
        const { data: company } = await admin
          .from("companies")
          .select("*")
          .eq("id", userRow.company_id)
          .maybeSingle();

        if (company) {
          const today = new Date().toISOString().slice(0, 10);
          const isExpired = Boolean(company.inactivation_date && today >= company.inactivation_date);
          if (company.active === false || isExpired) {
            res.status(403).json({
              error: `Acesso Suspenso! A assinatura da organização "${company.name}" está inativada. Contate o suporte.`
            });
            return;
          }
        }
      }

      // 5. Valida status do colaborador
      if (userRow.active === false) {
        res.status(403).json({
          error: "Acesso Negado! Esta conta de colaborador está inativa. Contate seu gestor para reativação."
        });
        return;
      }

      // 6. Atualiza último acesso e limpa contadores de falha
      const nowIso = new Date().toISOString();
      const { data: updatedUserRow } = await admin
        .from("users")
        .update({
          failed_login_attempts: 0,
          locked_until: null,
          last_login_at: nowIso,
          updated_at: nowIso
        })
        .eq("id", userRow.id)
        .select("*")
        .single();

      const safeUser = mapUserFromDb(updatedUserRow || userRow);

      // Marca presença online
      const loggedInPresence: UserPresenceState = {
        userId: safeUser.id,
        userEmail: safeUser.email.toLowerCase(),
        userName: safeUser.name,
        userAvatar: safeUser.avatar,
        companyId: safeUser.company_id,
        status: "available",
        isLoggedIn: true,
        updatedAt: nowIso
      };
      presenceMap.set(safeUser.id, loggedInPresence);
      broadcastRealtimeEvent("presence:updated", loggedInPresence, safeUser.company_id);

      res.json({
        success: true,
        token: signInData.session.access_token,
        refreshToken: signInData.session.refresh_token,
        user: safeUser,
        mustChangePassword: Boolean(safeUser.mustChangePassword),
        message: "Autenticação realizada com sucesso via Supabase Auth!"
      });
    } catch (err: any) {
      console.error("[POST /api/auth/login] Erro:", err?.message || err);
      res.status(500).json({ error: "Erro ao autenticar no Supabase. Tente novamente." });
    }
  });

  app.get("/api/auth/me", requireAuth, async (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.post("/api/auth/logout", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const existing = presenceMap.get(authUser.id);
    if (existing) {
      const offline: UserPresenceState = {
        ...existing,
        status: "offline",
        isLoggedIn: false,
        updatedAt: new Date().toISOString()
      };
      presenceMap.set(authUser.id, offline);
      broadcastRealtimeEvent("presence:updated", offline, authUser.company_id);
    }
    res.json({ success: true });
  });

  app.post("/api/auth/change-password", requireAuth, rateLimiter, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const { currentPassword, newPassword } = req.body || {};

    if (!newPassword || String(newPassword).length < 6) {
      res.status(400).json({ error: "A nova senha deve ter no mínimo 6 caracteres." });
      return;
    }

    try {
      if (!authUser.mustChangePassword) {
        if (!currentPassword) {
          res.status(400).json({ error: "A senha atual é obrigatória para alterar a senha." });
          return;
        }
        const authClient = createSupabaseAuthClient();
        const { error: checkErr } = await authClient.auth.signInWithPassword({
          email: authUser.email,
          password: String(currentPassword)
        });
        if (checkErr) {
          res.status(401).json({ error: "A senha atual informada está incorreta." });
          return;
        }
      }

      const admin = getSupabaseAdmin();
      const { error: updAuthErr } = await admin.auth.admin.updateUserById(authUser.id, {
        password: String(newPassword)
      });
      if (updAuthErr) {
        res.status(400).json({ error: updAuthErr.message });
        return;
      }

      const { data: updatedRow } = await admin
        .from("users")
        .update({ must_change_password: false, updated_at: new Date().toISOString() })
        .eq("id", authUser.id)
        .select("*")
        .single();

      res.json({
        success: true,
        user: updatedRow ? mapUserFromDb(updatedRow) : { ...authUser, mustChangePassword: false },
        message: "Senha atualizada com sucesso no Supabase Auth!"
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao alterar senha." });
    }
  });

  // ============================================================================
  // REALTIME SSE & PRESENÇA
  // ============================================================================
  app.get("/api/realtime/stream", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Token de sessão ausente." });
      return;
    }

    try {
      const authResult = await resolveAuthenticatedUser(token);
      if (!authResult.user) {
        res.status(401).json({ error: authResult.error || "Sessão inválida." });
        return;
      }

      const authUser = authResult.user;
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      const client: SSEClient = {
        id: crypto.randomUUID(),
        res,
        userId: authUser.id,
        userEmail: authUser.email.toLowerCase(),
        companyId: authUser.company_id,
        role: authUser.role
      };
      sseClients.add(client);

      res.write(`data: ${JSON.stringify({ event: "connected", timestamp: new Date().toISOString() })}\n\n`);

      const keepAlive = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(client);
        }
      }, 25000);

      req.on("close", () => {
        clearInterval(keepAlive);
        sseClients.delete(client);
      });
    } catch {
      res.status(401).end();
    }
  });

  app.get("/api/presence", requireAuth, (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    const list: UserPresenceState[] = [];
    for (const p of presenceMap.values()) {
      if (isSuperAdmin(authUser) || p.companyId === companyId) {
        list.push(p);
      }
    }
    res.json({ presence: list });
  });

  app.post("/api/presence", requireAuth, (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const status: UserPresenceStatus = req.body?.status || "available";
    const updated: UserPresenceState = {
      userId: authUser.id,
      userEmail: authUser.email.toLowerCase(),
      userName: authUser.name,
      userAvatar: authUser.avatar,
      companyId: authUser.company_id,
      status,
      isLoggedIn: status !== "offline",
      updatedAt: new Date().toISOString()
    };
    presenceMap.set(authUser.id, updated);
    broadcastRealtimeEvent("presence:updated", updated, authUser.company_id);
    res.json({ success: true, presence: updated });
  });

  app.post("/api/presence/logout", async (req, res) => {
    const rawAuthHeader = String(req.headers.authorization || "");
    const bearerToken = rawAuthHeader.startsWith("Bearer ") ? rawAuthHeader.slice(7).trim() : "";
    const token = String(req.body?.token || bearerToken || "").trim();
    const authResult = token ? await resolveAuthenticatedUser(token) : null;
    const authUser = authResult?.user;

    if (!authUser) {
      res.status(401).json({ error: "Não autenticado para encerrar presença." });
      return;
    }

    if (presenceMap.has(authUser.id)) {
      const existing = presenceMap.get(authUser.id)!;
      const offline: UserPresenceState = {
        ...existing,
        status: "offline",
        isLoggedIn: false,
        updatedAt: new Date().toISOString()
      };
      presenceMap.set(authUser.id, offline);
      broadcastRealtimeEvent("presence:updated", offline, existing.companyId);
    }
    res.json({ success: true });
  });

  // ============================================================================
  // SUPER ADMIN & TENANTS (COMPANIES)
  // ============================================================================
  app.get("/api/superadmin/support-logs", authorize(["super_admin"]), async (_req, res) => {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("support_audit_logs")
      .select("*")
      .order("timestamp", { ascending: false })
      .limit(200);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ logs: (data || []).map(mapSupportAuditFromDb) });
  });

  app.post("/api/superadmin/switch-company", authorize(["super_admin"]), async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const { companyId, action } = req.body || {};
    if (!companyId) {
      res.status(400).json({ error: "companyId obrigatório." });
      return;
    }

    const admin = getSupabaseAdmin();
    const { data: targetComp, error: compErr } = await admin
      .from("companies")
      .select("*")
      .eq("id", companyId)
      .maybeSingle();

    if (compErr || !targetComp) {
      res.status(404).json({ error: "Organização alvo não encontrada." });
      return;
    }

    // Atualiza o company_id do Super Admin no banco para que o RLS reflita o tenant em inspeção
    await admin
      .from("users")
      .update({ company_id: targetComp.id, updated_at: new Date().toISOString() })
      .eq("id", authUser.id);

    const { data: logRow } = await admin
      .from("support_audit_logs")
      .insert({
        admin_id: authUser.id,
        admin_name: authUser.name,
        admin_email: authUser.email,
        target_company_id: targetComp.id,
        target_company_name: targetComp.name,
        action: sanitizeText(action || "Alternância de organização (Modo Suporte)", 300)
      })
      .select("*")
      .single();

    res.json({
      success: true,
      company: mapCompanyFromDb(targetComp),
      log: logRow ? mapSupportAuditFromDb(logRow) : null
    });
  });

  app.get("/api/companies", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();

    let query = admin.from("companies").select("*").order("created_at", { ascending: false });
    if (!isSuperAdmin(authUser)) {
      query = query.eq("id", authUser.company_id);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json((data || []).map(mapCompanyFromDb));
  });

  app.post("/api/companies", authorize(["super_admin"]), async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    const name = sanitizeText(body.name, 160);
    if (!name) {
      res.status(400).json({ error: "Nome da organização é obrigatório." });
      return;
    }

    const admin = getSupabaseAdmin();
    const domain = normalizeDomain(body.domain);
    const maxSeats = Math.max(1, Number(body.maxSeats ?? body.max_seats ?? 50));
    const restrictEmailDomain = Boolean(body.restrictEmailDomain ?? body.restrict_email_domain);

    const initialAdminEmail = sanitizeText(body.initialAdminEmail, 160).toLowerCase();
    const initialAdminName = sanitizeText(body.initialAdminName, 160);

    if (initialAdminEmail && restrictEmailDomain && domain) {
      const emailDomain = initialAdminEmail.split("@")[1] || "";
      if (emailDomain !== domain) {
        res.status(400).json({
          error: `O e-mail do Administrador de RH inicial deve pertencer ao domínio @${domain}.`
        });
        return;
      }
    }

    try {
      const { data: compRow, error: compErr } = await admin
        .from("companies")
        .insert({
          name,
          segment: sanitizeText(body.segment || "Geral", 120),
          logo_url: body.logo_url || DEFAULT_COMPANY_LOGO,
          domain: domain || null,
          cnpj: sanitizeText(body.cnpj, 18) || null,
          razao_social: sanitizeText(body.razao_social, 200) || null,
          active: body.active !== false,
          inactivation_date: body.inactivationDate || null,
          inactivation_reason: sanitizeText(body.inactivationReason, 300) || null,
          plan_name: sanitizeText(body.planName || "Enterprise", 60),
          max_seats: maxSeats,
          restrict_email_domain: restrictEmailDomain
        })
        .select("*")
        .single();

      if (compErr || !compRow) {
        res.status(400).json({ error: compErr?.message || "Erro ao criar organização no Supabase." });
        return;
      }

      const createdCompany = mapCompanyFromDb(compRow);
      let createdAdminUser: UserProfile | undefined;
      let tempPassword: string | undefined;

      if (initialAdminEmail) {
        tempPassword = generateTemporaryPassword();
        const adminName =
          initialAdminName ||
          initialAdminEmail
            .split("@")[0]
            .replace(/[._-]+/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase());

        const { data: authCreated, error: authCreateErr } = await admin.auth.admin.createUser({
          email: initialAdminEmail,
          password: tempPassword,
          email_confirm: true,
          user_metadata: {
            name: adminName,
            role: "hr_manager",
            company_id: compRow.id,
            department: "Recursos Humanos"
          }
        });

        if (authCreateErr || !authCreated?.user) {
          // Faz rollback da empresa se falhar a criação do admin inicial
          await admin.from("companies").delete().eq("id", compRow.id);
          res.status(400).json({
            error: `Erro ao criar Administrador de RH no Supabase Auth: ${authCreateErr?.message || "E-mail já cadastrado."}`
          });
          return;
        }

        const { data: userRow } = await admin
          .from("users")
          .upsert(
            {
              id: authCreated.user.id,
              email: initialAdminEmail,
              name: adminName,
              role: "hr_manager",
              company_id: compRow.id,
              department: "Recursos Humanos",
              active: true,
              must_change_password: true,
              onboarding_status: "concluido",
              contract_status: "ativo"
            },
            { onConflict: "id" }
          )
          .select("*")
          .single();

        if (userRow) {
          createdAdminUser = mapUserFromDb(userRow);
        }
      }

      await admin.from("support_audit_logs").insert({
        admin_id: authUser.id,
        admin_name: authUser.name,
        admin_email: authUser.email,
        target_company_id: compRow.id,
        target_company_name: compRow.name,
        action: initialAdminEmail
          ? `Provisionamento de tenant com RH inicial (${initialAdminEmail})`
          : "Provisionamento de nova organização"
      });

      broadcastRealtimeEvent("company_created", createdCompany);
      if (createdAdminUser) {
        broadcastUsersUpdated(compRow.id);
      }

      res.status(201).json({
        success: true,
        company: createdCompany,
        initialAdmin: createdAdminUser,
        temporaryPassword: tempPassword
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao provisionar organização." });
    }
  });

  app.put("/api/companies/:id", authorize(["super_admin"]), async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const companyId = req.params.id;
    const body = req.body || {};
    const admin = getSupabaseAdmin();

    const { data: existing } = await admin
      .from("companies")
      .select("*")
      .eq("id", companyId)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: "Organização não encontrada." });
      return;
    }

    const newActive = body.active !== undefined ? Boolean(body.active) : existing.active;
    const { data: updatedRow, error } = await admin
      .from("companies")
      .update({
        name: body.name !== undefined ? sanitizeText(body.name, 160) : existing.name,
        segment: body.segment !== undefined ? sanitizeText(body.segment, 120) : existing.segment,
        logo_url: body.logo_url !== undefined ? body.logo_url : existing.logo_url,
        domain: body.domain !== undefined ? normalizeDomain(body.domain) || null : existing.domain,
        cnpj: body.cnpj !== undefined ? sanitizeText(body.cnpj, 18) || null : existing.cnpj,
        razao_social: body.razao_social !== undefined ? sanitizeText(body.razao_social, 200) || null : existing.razao_social,
        active: newActive,
        inactivation_date: body.inactivationDate !== undefined ? body.inactivationDate || null : existing.inactivation_date,
        inactivation_reason: body.inactivationReason !== undefined ? sanitizeText(body.inactivationReason, 300) || null : existing.inactivation_reason,
        plan_name: body.planName !== undefined ? sanitizeText(body.planName, 60) : existing.plan_name,
        max_seats: body.maxSeats !== undefined ? Math.max(1, Number(body.maxSeats)) : existing.max_seats,
        restrict_email_domain: body.restrictEmailDomain !== undefined ? Boolean(body.restrictEmailDomain) : existing.restrict_email_domain,
        updated_at: new Date().toISOString()
      })
      .eq("id", companyId)
      .select("*")
      .single();

    if (error || !updatedRow) {
      res.status(400).json({ error: error?.message || "Erro ao atualizar organização." });
      return;
    }

    // Revogação imediata se empresa foi inativada
    if (existing.active !== false && newActive === false) {
      await admin
        .from("users")
        .update({ session_revoked_at: new Date().toISOString() })
        .eq("company_id", companyId)
        .neq("role", "super_admin");
      revokeCompanySSE(companyId, `A organização "${updatedRow.name}" foi inativada pelo administrador.`);
    }

    await admin.from("support_audit_logs").insert({
      admin_id: authUser.id,
      admin_name: authUser.name,
      admin_email: authUser.email,
      target_company_id: updatedRow.id,
      target_company_name: updatedRow.name,
      action:
        existing.active !== false && newActive === false
          ? "Inativação de organização com revogação imediata de sessões"
          : "Atualização de governança / dados da organização"
    });

    const mapped = mapCompanyFromDb(updatedRow);
    broadcastRealtimeEvent("company_updated", mapped);
    res.json({ success: true, company: mapped });
  });

  // ============================================================================
  // USUÁRIOS / COLABORADORES (SUPABASE AUTH + PUBLIC.USERS)
  // ============================================================================
  app.get("/api/users", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();

    let query = admin.from("users").select("*").order("created_at", { ascending: false });
    if (!isSuperAdmin(authUser)) {
      query = query.eq("company_id", authUser.company_id);
    } else if (typeof req.query.companyId === "string" && req.query.companyId.trim()) {
      query = query.eq("company_id", req.query.companyId.trim());
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ users: (data || []).map(mapUserFromDb) });
  });

  app.post(
    "/api/users",
    authorize(["hr_manager", "super_admin", "supervisor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const body = req.body || {};
      const email = sanitizeText(body.email, 160).toLowerCase();
      const name = sanitizeText(body.name, 160);
      const companyId = resolveTenantCompanyId(req, body.company_id);

      if (!email || !email.includes("@") || !name) {
        res.status(400).json({ error: "Nome e e-mail corporativo válido são obrigatórios." });
        return;
      }

      const requestedRole = String(body.role || "collaborator").toLowerCase();
      if (requestedRole === "super_admin" && !isSuperAdmin(authUser)) {
        res.status(403).json({ error: "Apenas Super Admin pode criar contas Super Admin." });
        return;
      }

      const gov = await enforceCompanyGovernanceInServer(companyId, email, true);
      if (!gov.ok) {
        res.status(400).json({ error: gov.error });
        return;
      }

      const admin = getSupabaseAdmin();
      const tempPassword =
        typeof body.password === "string" && body.password.length >= 6
          ? body.password
          : generateTemporaryPassword();

      const { data: authCreated, error: authErr } = await admin.auth.admin.createUser({
        email,
        password: tempPassword,
        email_confirm: true,
        user_metadata: {
          name,
          role: requestedRole,
          company_id: companyId,
          department: sanitizeText(body.department || "Operações", 100)
        }
      });

      if (authErr || !authCreated?.user) {
        res.status(400).json({ error: authErr?.message || "Não foi possível criar o usuário no Supabase Auth." });
        return;
      }

      const { data: userRow, error: insErr } = await admin
        .from("users")
        .upsert(
          {
            id: authCreated.user.id,
            email,
            name,
            role: requestedRole,
            company_id: companyId,
            department: sanitizeText(body.department || "Operações", 100),
            hire_date: body.hire_date || new Date().toISOString().slice(0, 10),
            avatar: body.avatar || DEFAULT_AVATAR,
            birth_date: body.birth_date || null,
            active: body.active !== false,
            must_change_password: true,
            onboarding_status: body.onboardingStatus || "pendente",
            contract_status: body.contractStatus || "ativo"
          },
          { onConflict: "id" }
        )
        .select("*")
        .single();

      if (insErr || !userRow) {
        await admin.auth.admin.deleteUser(authCreated.user.id).catch(() => {});
        res.status(400).json({ error: insErr?.message || "Erro ao salvar perfil do colaborador." });
        return;
      }

      const mapped = mapUserFromDb(userRow);
      broadcastUsersUpdated(companyId);
      res.status(201).json({ success: true, user: mapped, temporaryPassword: tempPassword });
    }
  );

  app.post(
    "/api/users/bulk-import",
    authorize(["hr_manager", "super_admin"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      const companyId = resolveTenantCompanyId(req, req.body?.company_id || req.body?.companyId);

      if (rows.length === 0) {
        res.status(400).json({ error: "Nenhum colaborador informado para importação." });
        return;
      }

      const admin = getSupabaseAdmin();
      const created: UserProfile[] = [];
      const errors: { line: number; email?: string; reason: string }[] = [];

      for (let i = 0; i < rows.length; i++) {
        const raw = rows[i] || {};
        const email = sanitizeText(raw.email, 160).toLowerCase();
        const name = sanitizeText(raw.nome || raw.name, 160);
        const department = sanitizeText(raw.departamento || raw.department || "Operações", 100);
        const roleInput = sanitizeText(raw.cargo || raw.role || "collaborator", 40).toLowerCase();
        const mappedRole: UserRole =
          roleInput === "hr_manager" || roleInput.includes("rh") || roleInput.includes("gestor")
            ? UserRole.HR_MANAGER
            : roleInput === "supervisor" || roleInput.includes("lider") || roleInput.includes("líder") || roleInput.includes("supervisor")
            ? UserRole.SUPERVISOR
            : UserRole.COLLABORATOR;
        const hireDate = sanitizeText(raw.data_admissao || raw.hire_date, 20) || new Date().toISOString().slice(0, 10);

        if (!email || !email.includes("@") || !name) {
          errors.push({ line: i + 2, email, reason: "Nome ou e-mail inválido." });
          continue;
        }

        const gov = await enforceCompanyGovernanceInServer(companyId, email, true);
        if (!gov.ok) {
          errors.push({ line: i + 2, email, reason: gov.error || "Regra de governança violada." });
          continue;
        }

        const tempPassword = generateTemporaryPassword();
        const { data: authCreated, error: authErr } = await admin.auth.admin.createUser({
          email,
          password: tempPassword,
          email_confirm: true,
          user_metadata: { name, role: mappedRole, company_id: companyId, department }
        });

        if (authErr || !authCreated?.user) {
          errors.push({ line: i + 2, email, reason: authErr?.message || "E-mail já cadastrado." });
          continue;
        }

        const { data: userRow, error: insErr } = await admin
          .from("users")
          .upsert(
            {
              id: authCreated.user.id,
              email,
              name,
              role: mappedRole,
              company_id: companyId,
              department,
              hire_date: hireDate,
              avatar: DEFAULT_AVATAR,
              active: true,
              must_change_password: true,
              onboarding_status: "pendente",
              contract_status: "ativo"
            },
            { onConflict: "id" }
          )
          .select("*")
          .single();

        if (insErr || !userRow) {
          await admin.auth.admin.deleteUser(authCreated.user.id).catch(() => {});
          errors.push({ line: i + 2, email, reason: insErr?.message || "Erro ao gravar colaborador." });
          continue;
        }

        created.push(mapUserFromDb(userRow));
      }

      if (created.length > 0) {
        broadcastUsersUpdated(companyId);
      }

      res.json({
        success: true,
        importedCount: created.length,
        failedCount: errors.length,
        createdUsers: created,
        errors
      });
    }
  );

  app.put("/api/users/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const targetId = req.params.id;
    const body = req.body || {};
    const admin = getSupabaseAdmin();

    const { data: target } = await admin.from("users").select("*").eq("id", targetId).maybeSingle();
    if (!target) {
      res.status(404).json({ error: "Colaborador não encontrado." });
      return;
    }

    const isSelf = authUser.id === targetId;
    if (!isSuperAdmin(authUser)) {
      if (target.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado: colaborador pertence a outra organização." });
        return;
      }
      if (!isSelf && !isManagerOrAbove(authUser)) {
        res.status(403).json({ error: "Você só pode editar o próprio perfil." });
        return;
      }
    }

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString()
    };

    const existingParsed = parseOnboardingObservations(target.onboarding_observations);
    const mergedAdmission: Record<string, any> = { ...existingParsed.admission };
    const extendedPayload: Record<string, any> = {};
    let hasExtendedChanges = false;
    let nextPlainNotes = existingParsed.notes;

    if (body.name !== undefined) updatePayload.name = sanitizeText(body.name, 160);
    if (body.avatar !== undefined) updatePayload.avatar = body.avatar;
    if (body.birth_date !== undefined) updatePayload.birth_date = body.birth_date || null;

    // Contato pessoal permitido para auto-edição ou gestão
    if (body.phone !== undefined) {
      extendedPayload.phone = sanitizeText(body.phone, 25) || null;
      mergedAdmission.phone = extendedPayload.phone;
      hasExtendedChanges = true;
    }
    if (body.address !== undefined) {
      extendedPayload.address = sanitizeText(body.address, 400) || null;
      mergedAdmission.address = extendedPayload.address;
      hasExtendedChanges = true;
    }
    if (body.emergency_contact_name !== undefined) {
      extendedPayload.emergency_contact_name = sanitizeText(body.emergency_contact_name, 160) || null;
      mergedAdmission.emergency_contact_name = extendedPayload.emergency_contact_name;
      hasExtendedChanges = true;
    }
    if (body.emergency_contact_phone !== undefined) {
      extendedPayload.emergency_contact_phone = sanitizeText(body.emergency_contact_phone, 25) || null;
      mergedAdmission.emergency_contact_phone = extendedPayload.emergency_contact_phone;
      hasExtendedChanges = true;
    }

    // Campos administrativos, admissionais, contratuais, folha e bancários (exclusivos de Gestão/RH/Super Admin)
    if (isManagerOrAbove(authUser)) {
      if (body.department !== undefined) updatePayload.department = sanitizeText(body.department, 100);
      if (body.hire_date !== undefined) updatePayload.hire_date = body.hire_date || target.hire_date;
      if (body.onboardingStatus !== undefined) updatePayload.onboarding_status = body.onboardingStatus;
      if (body.contractStatus !== undefined) updatePayload.contract_status = body.contractStatus;
      if (body.onboardingStartDate !== undefined) updatePayload.onboarding_start_date = body.onboardingStartDate || null;
      if (body.onboardingEndDate !== undefined) updatePayload.onboarding_end_date = body.onboardingEndDate || null;
      if (body.onboardingObservations !== undefined) {
        nextPlainNotes = sanitizeText(body.onboardingObservations, 2000);
        updatePayload.onboarding_observations = nextPlainNotes;
      }

      if (body.cpf !== undefined) {
        extendedPayload.cpf = sanitizeText(body.cpf, 14) || null;
        mergedAdmission.cpf = extendedPayload.cpf;
        hasExtendedChanges = true;
      }
      if (body.rg !== undefined) {
        extendedPayload.rg = sanitizeText(body.rg, 25) || null;
        mergedAdmission.rg = extendedPayload.rg;
        hasExtendedChanges = true;
      }
      if (body.pis !== undefined) {
        extendedPayload.pis = sanitizeText(body.pis, 20) || null;
        mergedAdmission.pis = extendedPayload.pis;
        hasExtendedChanges = true;
      }
      if (body.job_title !== undefined) {
        extendedPayload.job_title = sanitizeText(body.job_title, 120) || null;
        mergedAdmission.job_title = extendedPayload.job_title;
        hasExtendedChanges = true;
      }
      if (body.cbo !== undefined) {
        extendedPayload.cbo = sanitizeText(body.cbo, 10) || null;
        mergedAdmission.cbo = extendedPayload.cbo;
        hasExtendedChanges = true;
      }
      if (body.contract_type !== undefined) {
        const allowedContracts = ["CLT", "PJ", "Estágio", "Temporário", "Aprendiz"];
        const ct = allowedContracts.includes(body.contract_type) ? body.contract_type : "CLT";
        extendedPayload.contract_type = ct;
        mergedAdmission.contract_type = ct;
        hasExtendedChanges = true;
      }
      if (body.base_salary !== undefined) {
        const parsedSalary =
          body.base_salary === "" || body.base_salary === null
            ? null
            : Math.max(0, Number(body.base_salary));
        extendedPayload.base_salary = Number.isFinite(parsedSalary as number) ? parsedSalary : null;
        mergedAdmission.base_salary = extendedPayload.base_salary;
        hasExtendedChanges = true;
      }
      if (body.monthly_hours !== undefined) {
        const parsedHours = Number(body.monthly_hours);
        const safeHours = Number.isFinite(parsedHours)
          ? Math.min(240, Math.max(40, Math.round(parsedHours)))
          : 220;
        extendedPayload.monthly_hours = safeHours;
        mergedAdmission.monthly_hours = safeHours;
        hasExtendedChanges = true;
      }
      if (body.dependents_count !== undefined) {
        const parsedDeps = Number(body.dependents_count);
        const safeDeps = Number.isFinite(parsedDeps)
          ? Math.min(20, Math.max(0, Math.round(parsedDeps)))
          : 0;
        extendedPayload.dependents_count = safeDeps;
        mergedAdmission.dependents_count = safeDeps;
        hasExtendedChanges = true;
      }
      if (body.transport_voucher !== undefined) {
        extendedPayload.transport_voucher = Boolean(body.transport_voucher);
        mergedAdmission.transport_voucher = extendedPayload.transport_voucher;
        hasExtendedChanges = true;
      }
      if (body.meal_voucher !== undefined) {
        const parsedMeal = Number(body.meal_voucher);
        extendedPayload.meal_voucher =
          Number.isFinite(parsedMeal) && parsedMeal >= 0 ? parsedMeal : 0;
        mergedAdmission.meal_voucher = extendedPayload.meal_voucher;
        hasExtendedChanges = true;
      }
      if (body.health_plan !== undefined) {
        extendedPayload.health_plan = Boolean(body.health_plan);
        mergedAdmission.health_plan = extendedPayload.health_plan;
        hasExtendedChanges = true;
      }
      if (body.bank_code !== undefined) {
        extendedPayload.bank_code = sanitizeText(body.bank_code, 10) || null;
        mergedAdmission.bank_code = extendedPayload.bank_code;
        hasExtendedChanges = true;
      }
      if (body.bank_agency !== undefined) {
        extendedPayload.bank_agency = sanitizeText(body.bank_agency, 15) || null;
        mergedAdmission.bank_agency = extendedPayload.bank_agency;
        hasExtendedChanges = true;
      }
      if (body.bank_account !== undefined) {
        extendedPayload.bank_account = sanitizeText(body.bank_account, 25) || null;
        mergedAdmission.bank_account = extendedPayload.bank_account;
        hasExtendedChanges = true;
      }
      if (body.bank_account_type !== undefined) {
        const allowedAcc = ["corrente", "poupanca", "salario"];
        const accType = allowedAcc.includes(body.bank_account_type)
          ? body.bank_account_type
          : "corrente";
        extendedPayload.bank_account_type = accType;
        mergedAdmission.bank_account_type = accType;
        hasExtendedChanges = true;
      }
      if (body.pix_key !== undefined) {
        extendedPayload.pix_key = sanitizeText(body.pix_key, 160) || null;
        mergedAdmission.pix_key = extendedPayload.pix_key;
        hasExtendedChanges = true;
      }
      if (Array.isArray(body.onboarding_tasks)) {
        const cleanTasks = body.onboarding_tasks
          .slice(0, 30)
          .map((t: any, idx: number) => ({
            id: sanitizeText(String(t?.id || idx + 1), 40),
            title: sanitizeText(String(t?.title || "Tarefa"), 200),
            status:
              t?.status === "completed" || t?.status === "in_progress"
                ? t.status
                : "pending"
          }));
        extendedPayload.onboarding_tasks = cleanTasks;
        mergedAdmission.onboarding_tasks = cleanTasks;
        hasExtendedChanges = true;
      }

      if (body.role !== undefined) {
        const nextRole = String(body.role).toLowerCase();
        if (nextRole === "super_admin" && !isSuperAdmin(authUser)) {
          res.status(403).json({ error: "Apenas Super Admin pode atribuir perfil Super Admin." });
          return;
        }
        updatePayload.role = nextRole;
      }

      if (body.active !== undefined) {
        const nextActive = Boolean(body.active);
        if (nextActive && target.active === false) {
          const gov = await enforceCompanyGovernanceInServer(target.company_id, target.email, true, target.id);
          if (!gov.ok) {
            res.status(400).json({ error: gov.error });
            return;
          }
        }
        updatePayload.active = nextActive;
      }
    }

    const wasDeactivated = target.active !== false && updatePayload.active === false;
    const roleChanged = updatePayload.role !== undefined && updatePayload.role !== target.role;
    if (wasDeactivated || roleChanged) {
      updatePayload.session_revoked_at = new Date().toISOString();
    }

    // Preserva os metadados de admissão se já existiam no fallback de onboarding_observations
    if (
      body.onboardingObservations !== undefined &&
      Object.keys(mergedAdmission).length > 0 &&
      !hasExtendedChanges
    ) {
      updatePayload.onboarding_observations = encodeOnboardingObservations(
        nextPlainNotes,
        mergedAdmission
      );
    }

    // 1) Tenta gravar nas colunas tipadas de public.users
    let { data: updatedRow, error } = await admin
      .from("users")
      .update({ ...updatePayload, ...extendedPayload })
      .eq("id", targetId)
      .select("*")
      .single();

    // 2) Se o banco ainda não recebeu o ALTER TABLE com as colunas novas (PGRST204),
    // grava de forma resiliente na coluna existente onboarding_observations sem perder nenhum dado
    if (error && (error.code === "PGRST204" || String(error.message || "").includes("schema cache"))) {
      const fallbackPayload = {
        ...updatePayload,
        onboarding_observations: encodeOnboardingObservations(nextPlainNotes, mergedAdmission)
      };
      const retry = await admin
        .from("users")
        .update(fallbackPayload)
        .eq("id", targetId)
        .select("*")
        .single();
      updatedRow = retry.data;
      error = retry.error;
    }

    if (error || !updatedRow) {
      res.status(400).json({ error: error?.message || "Erro ao atualizar colaborador." });
      return;
    }

    const mappedUpdatedUser = mapUserFromDb(updatedRow);
    const avatarChanged = updatedRow.avatar !== target.avatar;
    const nameChanged = updatedRow.name !== target.name;

    // Propaga foto de perfil e nome atualizados em todos os registros relacionados do usuário
    if (avatarChanged || nameChanged) {
      const nextAvatar = mappedUpdatedUser.avatar;
      const nextName = mappedUpdatedUser.name;
      const previousNameLower = String(target.name || "").trim().toLowerCase();

      await Promise.allSettled([
        // 1) Publicações do Mural e Avisos Globais
        admin
          .from("posts")
          .update({ user_avatar: nextAvatar, user_name: nextName })
          .eq("user_id", targetId),
        // 2) Comentários normalizados (post_comments)
        admin
          .from("post_comments")
          .update({ user_avatar: nextAvatar, user_name: nextName })
          .eq("user_id", targetId),
        // 3) Mensagens de Chat (usa sender_email no schema)
        admin
          .from("chat_messages")
          .update({ sender_avatar: nextAvatar, sender_name: nextName })
          .eq("sender_email", String(updatedRow.email || target.email || "").trim().toLowerCase()),
        // 4) Auditoria de Ponto
        admin
          .from("ponto_audit_logs")
          .update({ modified_by_avatar: nextAvatar, modified_by_name: nextName })
          .eq("modified_by_id", targetId),
        // 5) Comentários armazenados no array JSONB de posts da mesma empresa
        (async () => {
          const { data: companyPosts } = await admin
            .from("posts")
            .select("id, comments")
            .eq("company_id", updatedRow.company_id);

          if (!Array.isArray(companyPosts)) return;

          const commentUpdates = companyPosts
            .filter((p: any) => Array.isArray(p.comments) && p.comments.length > 0)
            .map(async (p: any) => {
              let changed = false;
              const nextComments = p.comments.map((c: any) => {
                const matchById = c?.user_id && c.user_id === targetId;
                const matchByName =
                  !c?.user_id &&
                  previousNameLower &&
                  String(c?.user_name || "").trim().toLowerCase() === previousNameLower;
                if (matchById || matchByName) {
                  changed = true;
                  return {
                    ...c,
                    user_id: targetId,
                    user_name: nextName,
                    user_avatar: nextAvatar
                  };
                }
                return c;
              });
              if (changed) {
                await admin.from("posts").update({ comments: nextComments }).eq("id", p.id);
              }
            });

          await Promise.allSettled(commentUpdates);
        })()
      ]);

      // 6) Atualiza presença em memória e notifica clientes conectados
      const existingPresence = presenceMap.get(targetId);
      if (existingPresence) {
        const syncedPresence: UserPresenceState = {
          ...existingPresence,
          userName: nextName,
          userAvatar: nextAvatar
        };
        presenceMap.set(targetId, syncedPresence);
        broadcastRealtimeEvent("presence:updated", syncedPresence, updatedRow.company_id);
      }

      broadcastRealtimeEvent(
        "user:profile_synced",
        {
          id: targetId,
          company_id: updatedRow.company_id,
          name: nextName,
          avatar: nextAvatar,
          previous_name: target.name || ""
        },
        updatedRow.company_id
      );
    }

    if (wasDeactivated) {
      revokeUserSSE(targetId, "Sua conta foi inativada pelo administrador.");
    } else if (roleChanged) {
      revokeUserSSE(targetId, "Suas permissões de acesso foram alteradas. Faça login novamente.");
    }

    broadcastUsersUpdated(updatedRow.company_id);
    res.json({ success: true, user: mappedUpdatedUser });
  });

  app.post(
    "/api/users/:id/reset-password",
    authorize(["hr_manager", "super_admin", "supervisor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const targetId = req.params.id;
      const admin = getSupabaseAdmin();

      const { data: target } = await admin.from("users").select("*").eq("id", targetId).maybeSingle();
      if (!target) {
        res.status(404).json({ error: "Colaborador não encontrado." });
        return;
      }
      if (!isSuperAdmin(authUser) && target.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado a usuário de outra empresa." });
        return;
      }

      const newTempPassword =
        typeof req.body?.newPassword === "string" && req.body.newPassword.length >= 6
          ? req.body.newPassword
          : generateTemporaryPassword();

      const { error: authErr } = await admin.auth.admin.updateUserById(targetId, {
        password: newTempPassword
      });
      if (authErr) {
        res.status(400).json({ error: authErr.message });
        return;
      }

      const { data: updatedRow } = await admin
        .from("users")
        .update({
          must_change_password: true,
          locked_until: null,
          failed_login_attempts: 0,
          session_revoked_at: new Date().toISOString()
        })
        .eq("id", targetId)
        .select("*")
        .single();

      revokeUserSSE(targetId, "Sua senha foi redefinida pelo RH. Faça login com a nova senha temporária.");
      broadcastUsersUpdated(target.company_id);

      res.json({
        success: true,
        temporaryPassword: newTempPassword,
        user: updatedRow ? mapUserFromDb(updatedRow) : mapUserFromDb(target),
        message: "Senha redefinida no Supabase Auth!"
      });
    }
  );

  app.post(
    "/api/users/:id/unlock",
    authorize(["hr_manager", "super_admin", "supervisor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const targetId = req.params.id;
      const admin = getSupabaseAdmin();

      const { data: target } = await admin.from("users").select("*").eq("id", targetId).maybeSingle();
      if (!target) {
        res.status(404).json({ error: "Colaborador não encontrado." });
        return;
      }
      if (!isSuperAdmin(authUser) && target.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado a usuário de outra empresa." });
        return;
      }

      const { data: updatedRow, error } = await admin
        .from("users")
        .update({ locked_until: null, failed_login_attempts: 0, updated_at: new Date().toISOString() })
        .eq("id", targetId)
        .select("*")
        .single();

      if (error || !updatedRow) {
        res.status(400).json({ error: error?.message || "Erro ao desbloquear conta." });
        return;
      }

      broadcastUsersUpdated(target.company_id);
      res.json({ success: true, user: mapUserFromDb(updatedRow) });
    }
  );

  app.delete(
    "/api/users/:id",
    authorize(["hr_manager", "super_admin"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const targetId = req.params.id;
      const admin = getSupabaseAdmin();

      if (targetId === authUser.id) {
        res.status(400).json({ error: "Você não pode excluir sua própria conta." });
        return;
      }

      const { data: target } = await admin.from("users").select("*").eq("id", targetId).maybeSingle();
      if (!target) {
        res.status(404).json({ error: "Colaborador não encontrado." });
        return;
      }
      if (!isSuperAdmin(authUser) && target.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado a usuário de outra empresa." });
        return;
      }

      const { error: delErr } = await admin.auth.admin.deleteUser(targetId);
      if (delErr) {
        res.status(400).json({ error: delErr.message });
        return;
      }

      revokeUserSSE(targetId, "Sua conta foi removida pelo administrador.");
      broadcastUsersUpdated(target.company_id);
      res.json({ success: true });
    }
  );

  // ============================================================================
  // CONVITES COM LINK ÚNICO E EXPIRAÇÃO
  // ============================================================================
  app.get("/api/invitations/verify", rateLimiter, async (req, res) => {
    const token = String(req.query.token || "").trim();
    if (!token || token.length < 16) {
      res.status(400).json({ valid: false, error: "Token de convite inválido." });
      return;
    }

    const admin = getSupabaseAdmin();
    const { data, error } = await admin.rpc("verify_invitation_token", { p_token: token });
    if (error || !Array.isArray(data) || data.length === 0) {
      res.status(404).json({ valid: false, error: "Link de convite inválido, já utilizado ou expirado." });
      return;
    }

    const inv = data[0];
    res.json({
      valid: true,
      invitation: {
        id: inv.id,
        email: inv.email,
        role: inv.role,
        department: inv.department || "Operações",
        invited_by: inv.invited_by || "Gestor de RH",
        expires_at: inv.expires_at,
        company_name: inv.company_name,
        company_segment: inv.company_segment
      }
    });
  });

  app.post("/api/invitations/accept", rateLimiter, async (req, res) => {
    const { token, name, password } = req.body || {};
    const cleanToken = String(token || "").trim();
    const cleanName = sanitizeText(name, 160);

    if (!cleanToken || cleanToken.length < 16) {
      res.status(400).json({ error: "Token de convite inválido." });
      return;
    }
    if (cleanName.length < 2) {
      res.status(400).json({ error: "Informe seu nome completo." });
      return;
    }
    if (!password || String(password).length < 6) {
      res.status(400).json({ error: "A senha deve conter no mínimo 6 caracteres." });
      return;
    }

    const admin = getSupabaseAdmin();
    const { data: verifiedRows, error: verErr } = await admin.rpc("verify_invitation_token", {
      p_token: cleanToken
    });

    if (verErr || !Array.isArray(verifiedRows) || verifiedRows.length === 0) {
      res.status(404).json({ error: "Convite inválido, revogado ou expirado." });
      return;
    }

    const inv = verifiedRows[0];
    const gov = await enforceCompanyGovernanceInServer(inv.company_id, inv.email, true);
    if (!gov.ok) {
      res.status(400).json({ error: gov.error });
      return;
    }

    const { data: authCreated, error: authErr } = await admin.auth.admin.createUser({
      email: inv.email.toLowerCase(),
      password: String(password),
      email_confirm: true,
      user_metadata: {
        name: cleanName,
        role: inv.role || "collaborator",
        company_id: inv.company_id,
        department: inv.department || "Operações"
      }
    });

    if (authErr || !authCreated?.user) {
      res.status(400).json({ error: authErr?.message || "E-mail já cadastrado no sistema." });
      return;
    }

    const { data: userRow, error: insErr } = await admin
      .from("users")
      .upsert(
        {
          id: authCreated.user.id,
          email: inv.email.toLowerCase(),
          name: cleanName,
          role: inv.role || "collaborator",
          company_id: inv.company_id,
          department: inv.department || "Operações",
          active: true,
          must_change_password: false,
          onboarding_status: "pendente",
          contract_status: "ativo",
          last_login_at: new Date().toISOString()
        },
        { onConflict: "id" }
      )
      .select("*")
      .single();

    if (insErr || !userRow) {
      await admin.auth.admin.deleteUser(authCreated.user.id).catch(() => {});
      res.status(400).json({ error: insErr?.message || "Erro ao ativar perfil do colaborador." });
      return;
    }

    await admin.rpc("consume_invitation_token", { p_token: cleanToken });

    // Realiza login imediato no Supabase Auth para retornar JWT real
    const authClient = createSupabaseAuthClient();
    const { data: signInData, error: signErr } = await authClient.auth.signInWithPassword({
      email: inv.email.toLowerCase(),
      password: String(password)
    });

    broadcastUsersUpdated(inv.company_id);

    if (signErr || !signInData?.session) {
      res.status(201).json({
        success: true,
        user: mapUserFromDb(userRow),
        message: "Conta ativada! Faça login com seu e-mail e senha."
      });
      return;
    }

    res.status(201).json({
      success: true,
      token: signInData.session.access_token,
      refreshToken: signInData.session.refresh_token,
      user: mapUserFromDb(userRow)
    });
  });

  app.get("/api/invitations", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();

    if (!isSupervisorOrAbove(authUser)) {
      res.json({ invitations: [] });
      return;
    }

    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    let query = admin.from("invitations").select("*").order("created_at", { ascending: false });
    if (!isSuperAdmin(authUser) || req.query.companyId) {
      query = query.eq("company_id", companyId);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ invitations: (data || []).map(mapInvitationFromDb) });
  });

  app.post(
    "/api/invitations",
    authorize(["hr_manager", "super_admin", "supervisor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const body = req.body || {};
      const email = sanitizeText(body.email, 160).toLowerCase();
      const companyId = resolveTenantCompanyId(req, body.company_id);
      const role = String(body.role || "collaborator").toLowerCase();
      const department = sanitizeText(body.department || "Operações", 100);
      const expiresInHours = Math.max(1, Math.min(720, Number(body.expiresInHours || INVITATION_DEFAULT_TTL_HOURS)));

      if (!email || !email.includes("@")) {
        res.status(400).json({ error: "Informe um e-mail válido para envio do convite." });
        return;
      }
      if (role === "super_admin" && !isSuperAdmin(authUser)) {
        res.status(403).json({ error: "Apenas Super Admin pode convidar outro Super Admin." });
        return;
      }

      const gov = await enforceCompanyGovernanceInServer(companyId, email, true);
      if (!gov.ok) {
        res.status(400).json({ error: gov.error });
        return;
      }

      const admin = getSupabaseAdmin();
      const { data: existingUser } = await admin
        .from("users")
        .select("id")
        .ilike("email", email)
        .maybeSingle();

      if (existingUser) {
        res.status(400).json({ error: "Já existe um colaborador cadastrado com este e-mail." });
        return;
      }

      const token = generateSecureToken();
      const expiresAt = new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString();

      const { data: invRow, error } = await admin
        .from("invitations")
        .insert({
          email,
          company_id: companyId,
          role,
          department,
          status: "pending",
          token,
          expires_at: expiresAt,
          invited_by: authUser.name
        })
        .select("*")
        .single();

      if (error || !invRow) {
        res.status(400).json({ error: error?.message || "Erro ao criar convite." });
        return;
      }

      const mapped = mapInvitationFromDb(invRow);
      broadcastRealtimeEvent("invitations:updated", { invitation: mapped }, companyId);
      res.status(201).json({ success: true, invitation: mapped });
    }
  );

  app.post(
    "/api/invitations/:id/resend",
    authorize(["hr_manager", "super_admin", "supervisor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const invId = req.params.id;
      const expiresInHours = Math.max(1, Math.min(720, Number(req.body?.expiresInHours || INVITATION_DEFAULT_TTL_HOURS)));
      const admin = getSupabaseAdmin();

      const { data: existing } = await admin.from("invitations").select("*").eq("id", invId).maybeSingle();
      if (!existing) {
        res.status(404).json({ error: "Convite não encontrado." });
        return;
      }
      if (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado a convite de outra organização." });
        return;
      }

      const { data: updated, error } = await admin
        .from("invitations")
        .update({
          status: "pending",
          token: generateSecureToken(),
          sent_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString()
        })
        .eq("id", invId)
        .select("*")
        .single();

      if (error || !updated) {
        res.status(400).json({ error: error?.message || "Erro ao reenviar convite." });
        return;
      }

      const mapped = mapInvitationFromDb(updated);
      broadcastRealtimeEvent("invitations:updated", { invitation: mapped }, updated.company_id);
      res.json({ success: true, invitation: mapped });
    }
  );

  app.delete(
    "/api/invitations/:id",
    authorize(["hr_manager", "super_admin", "supervisor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const invId = req.params.id;
      const admin = getSupabaseAdmin();

      const { data: existing } = await admin.from("invitations").select("*").eq("id", invId).maybeSingle();
      if (!existing) {
        res.status(404).json({ error: "Convite não encontrado." });
        return;
      }
      if (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado a convite de outra organização." });
        return;
      }

      const { data: updated, error } = await admin
        .from("invitations")
        .update({ status: "cancelled", token: null })
        .eq("id", invId)
        .select("*")
        .single();

      if (error || !updated) {
        res.status(400).json({ error: error?.message || "Erro ao revogar convite." });
        return;
      }

      const mapped = mapInvitationFromDb(updated);
      broadcastRealtimeEvent("invitations:updated", { invitation: mapped }, updated.company_id);
      res.json({ success: true, invitation: mapped });
    }
  );

  // ============================================================================
  // PONTO ELETRÔNICO, AUDITORIA & BANCO DE HORAS (100% SUPABASE)
  // ============================================================================
  app.get("/api/time-records", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);

    let query = admin
      .from("time_records")
      .select("*")
      .eq("company_id", companyId)
      .order("timestamp", { ascending: false })
      .limit(500);

    if (!isSupervisorOrAbove(authUser)) {
      query = query.eq("user_id", authUser.id);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ records: (data || []).map(mapTimeRecordFromDb) });
  });

  app.post("/api/time-records", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    const isManual = body.capture_method === "manual";

    if (isManual && !isSupervisorOrAbove(authUser)) {
      res.status(403).json({ error: "Apenas gestores autorizados podem lançar ponto manual sem câmera." });
      return;
    }

    let validatedPhoto: string | null = null;
    if (!isManual) {
      const check = validateCameraPhotoPayload(body.face_photo);
      if (check.valid === false) {
        res.status(400).json({ error: check.error, code: "PHOTO_REQUIRED" });
        return;
      }
      validatedPhoto = check.dataUrl;
    }

    const targetUserId = isSupervisorOrAbove(authUser) && body.user_id ? String(body.user_id).trim() : authUser.id;
    const companyId = resolveTenantCompanyId(req, body.company_id);
    const admin = getSupabaseAdmin();

    if (targetUserId !== authUser.id) {
      const { data: targetUser } = await admin
        .from("users")
        .select("id, company_id")
        .eq("id", targetUserId)
        .maybeSingle();
      if (!targetUser || (!isSuperAdmin(authUser) && targetUser.company_id !== companyId)) {
        res.status(403).json({ error: "Colaborador não pertence à empresa selecionada." });
        return;
      }
    }

    const locObj = typeof body.location === "object" && body.location !== null ? body.location : null;
    const locAddress =
      typeof body.location === "string"
        ? body.location
        : locObj?.address || "Localização registrada";

    // Validação anti-duplicidade e proximidade para registros de ponto eletrônico (não-manuais)
    if (!isManual) {
      const MIN_INTERVAL_MS = 10 * 60 * 1000;
      const PROXIMITY_WARNING_MS = 30 * 60 * 1000;

      const { data: latestRecord } = await admin
        .from("time_records")
        .select("id, type, timestamp")
        .eq("company_id", companyId)
        .eq("user_id", targetUserId)
        .order("timestamp", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestRecord?.timestamp) {
        const lastTs = new Date(latestRecord.timestamp).getTime();
        const nowTs = Date.now();
        if (Number.isFinite(lastTs) && lastTs <= nowTs + 60_000) {
          const elapsedMs = Math.max(0, nowTs - lastTs);
          const elapsedMinutes = Math.floor(elapsedMs / 60_000);

          if (elapsedMs < MIN_INTERVAL_MS) {
            const remainingSeconds = Math.max(1, Math.ceil((MIN_INTERVAL_MS - elapsedMs) / 1000));
            const remMin = Math.floor(remainingSeconds / 60);
            const remSec = remainingSeconds % 60;
            const remFormatted = `${String(remMin).padStart(2, "0")}m ${String(remSec).padStart(2, "0")}s`;
            res.status(429).json({
              code: "PUNCH_COOLDOWN_ACTIVE",
              error: `Intervalo mínimo de 10 minutos entre marcações. Aguarde ${remFormatted} para registrar um novo ponto.`,
              elapsedMinutes,
              remainingSeconds,
              lastRecordTimestamp: latestRecord.timestamp,
              lastRecordType: latestRecord.type
            });
            return;
          }

          if (elapsedMs < PROXIMITY_WARNING_MS && body.proximity_acknowledged !== true) {
            res.status(409).json({
              code: "PUNCH_PROXIMITY_CONFIRMATION_REQUIRED",
              error: `Você registrou um ponto há ${elapsedMinutes} minutos. Confirme que está ciente antes de concluir esta nova marcação.`,
              elapsedMinutes,
              lastRecordTimestamp: latestRecord.timestamp,
              lastRecordType: latestRecord.type
            });
            return;
          }
        }
      }
    }

    const { data: inserted, error } = await admin
      .from("time_records")
      .insert({
        company_id: companyId,
        user_id: targetUserId,
        user_name: sanitizeText(body.user_name || authUser.name, 160),
        timestamp: body.timestamp || new Date().toISOString(),
        type: body.type || "entrada",
        face_photo: validatedPhoto,
        face_verified: !isManual,
        capture_method: isManual ? "manual" : "camera",
        photo_verified: !isManual,
        photo_captured_at: isManual ? null : body.photo_captured_at || new Date().toISOString(),
        location_lat: locObj?.lat ?? null,
        location_lng: locObj?.lng ?? null,
        location_address: locAddress,
        status: body.status || "approved"
      })
      .select("*")
      .single();

    if (error || !inserted) {
      res.status(400).json({ error: error?.message || "Erro ao salvar registro de ponto no Supabase." });
      return;
    }

    const record = mapTimeRecordFromDb(inserted);
    broadcastRealtimeEvent("ponto:updated", { action: "created", record }, companyId);
    res.status(201).json({ success: true, record });
  });

  app.put("/api/time-records/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    if (!isSupervisorOrAbove(authUser)) {
      res.status(403).json({ error: "Apenas gestores podem editar registros de ponto." });
      return;
    }

    const recordId = req.params.id;
    const body = req.body || {};
    const admin = getSupabaseAdmin();

    const { data: existing } = await admin.from("time_records").select("*").eq("id", recordId).maybeSingle();
    if (!existing) {
      res.status(404).json({ error: "Registro de ponto não encontrado." });
      return;
    }
    if (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id) {
      res.status(403).json({ error: "Acesso negado a registro de outra empresa." });
      return;
    }

    const { data: updated, error } = await admin
      .from("time_records")
      .update({
        timestamp: body.timestamp || existing.timestamp,
        type: body.type || existing.type,
        status: body.status || existing.status
      })
      .eq("id", recordId)
      .select("*")
      .single();

    if (error || !updated) {
      res.status(400).json({ error: error?.message || "Erro ao atualizar ponto." });
      return;
    }

    const record = mapTimeRecordFromDb(updated);
    broadcastRealtimeEvent("ponto:updated", { action: "updated", record }, existing.company_id);
    res.json({ success: true, record });
  });

  app.delete(
    "/api/time-records/:id",
    authorize(["hr_manager", "super_admin", "supervisor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const recordId = req.params.id;
      const reason = sanitizeText(req.body?.reason || "Exclusão administrativa de registro de ponto", 500);
      const admin = getSupabaseAdmin();

      const { data: existing } = await admin.from("time_records").select("*").eq("id", recordId).maybeSingle();
      if (!existing) {
        res.status(404).json({ error: "Registro de ponto não encontrado." });
        return;
      }
      if (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado a registro de outra empresa." });
        return;
      }

      const { error: delErr } = await admin.from("time_records").delete().eq("id", recordId);
      if (delErr) {
        res.status(400).json({ error: delErr.message });
        return;
      }

      const { data: auditRow } = await admin
        .from("ponto_audit_logs")
        .insert({
          company_id: existing.company_id,
          modified_by_id: authUser.id,
          modified_by_name: authUser.name,
          modified_by_avatar: authUser.avatar,
          modified_by_role: authUser.role,
          target_user_id: existing.user_id,
          target_user_name: existing.user_name,
          record_id: existing.id,
          action_type: "manual_deletion",
          record_type: existing.type,
          original_value: existing.timestamp,
          justification: reason
        })
        .select("*")
        .single();

      const auditLog = auditRow ? mapPontoAuditFromDb(auditRow) : undefined;
      broadcastRealtimeEvent(
        "ponto:updated",
        { action: "deleted", id: recordId, auditLog },
        existing.company_id
      );

      res.json({ success: true, auditLog });
    }
  );

  app.get("/api/ponto/audit-logs", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);

    let query = admin
      .from("ponto_audit_logs")
      .select("*")
      .eq("company_id", companyId)
      .order("timestamp", { ascending: false })
      .limit(200);

    if (!isSupervisorOrAbove(authUser)) {
      query = query.eq("target_user_id", authUser.id);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ auditLogs: (data || []).map(mapPontoAuditFromDb) });
  });

  app.get(
    "/api/ponto/gestao",
    authorize(["hr_manager", "super_admin", "gestor", "supervisor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const admin = getSupabaseAdmin();

      const [{ data: usersData }, { data: recordsData }] = await Promise.all([
        admin.from("users").select("*").eq("company_id", companyId),
        admin.from("time_records").select("*").eq("company_id", companyId).order("timestamp", { ascending: false }).limit(500)
      ]);

      res.json({
        users: (usersData || []).map(mapUserFromDb),
        records: (recordsData || []).map(mapTimeRecordFromDb)
      });
    }
  );

  app.get("/api/ponto/banco-horas/:userId", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const targetUserId = req.params.userId;

    if (!isSupervisorOrAbove(authUser) && targetUserId !== authUser.id) {
      res.status(403).json({ error: "Acesso negado ao banco de horas de outro colaborador." });
      return;
    }

    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("bank_logs")
      .select("*")
      .eq("user_id", targetUserId)
      .eq("company_id", authUser.company_id)
      .order("created_at", { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const logs = (data || []).map((l: any) => ({
      id: l.id,
      userId: l.user_id,
      hours: Number(l.hours),
      description: l.description,
      type: l.type,
      updatedBy: l.updated_by || "Gestor",
      date: l.created_at
    }));
    const balance = logs.reduce((acc: number, l: any) => acc + (l.type === "credit" ? l.hours : -l.hours), 0);

    res.json({ logs, balance });
  });

  app.post(
    "/api/ponto/banco-horas",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const { userId, hours, description, type } = req.body || {};
      if (!userId || !hours || !description) {
        res.status(400).json({ error: "userId, hours e description são obrigatórios." });
        return;
      }

      const admin = getSupabaseAdmin();
      const { data: targetUser } = await admin.from("users").select("company_id, points_balance").eq("id", userId).maybeSingle();
      if (!targetUser || (!isSuperAdmin(authUser) && targetUser.company_id !== authUser.company_id)) {
        res.status(403).json({ error: "Colaborador não pertence à organização ativa." });
        return;
      }

      const numericHours = Math.abs(Number(hours));
      const logType = type === "debit" ? "debit" : "credit";

      const { data: inserted, error } = await admin
        .from("bank_logs")
        .insert({
          company_id: targetUser.company_id,
          user_id: userId,
          hours: numericHours,
          description: sanitizeText(description, 500),
          type: logType,
          updated_by: authUser.name
        })
        .select("*")
        .single();

      if (error || !inserted) {
        res.status(400).json({ error: error?.message || "Erro ao registrar banco de horas." });
        return;
      }

      const nextBalance =
        Number(targetUser.points_balance || 0) + (logType === "credit" ? numericHours : -numericHours);
      await admin.from("users").update({ points_balance: nextBalance }).eq("id", userId);

      res.status(201).json({
        success: true,
        log: {
          id: inserted.id,
          userId: inserted.user_id,
          hours: Number(inserted.hours),
          description: inserted.description,
          type: inserted.type,
          updatedBy: inserted.updated_by,
          date: inserted.created_at
        },
        balance: nextBalance
      });
    }
  );

  app.delete(
    "/api/ponto/banco-horas/:logId",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const admin = getSupabaseAdmin();
      const { data: existing } = await admin.from("bank_logs").select("*").eq("id", req.params.logId).maybeSingle();
      if (!existing) {
        res.status(404).json({ error: "Lançamento não encontrado." });
        return;
      }
      if (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id) {
        res.status(403).json({ error: "Acesso negado." });
        return;
      }
      await admin.from("bank_logs").delete().eq("id", existing.id);
      res.json({ success: true });
    }
  );

  // ============================================================================
  // MURAL CORPORATIVO (100% SUPABASE)
  // ============================================================================
  app.get("/api/mural/posts", requireAuth, async (req: AuthenticatedRequest, res) => {
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    const admin = getSupabaseAdmin();

    const [{ data, error }, { data: companyUsers }] = await Promise.all([
      admin
        .from("posts")
        .select("*")
        .eq("company_id", companyId)
        .order("is_pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(100),
      admin
        .from("users")
        .select("id, name, avatar")
        .eq("company_id", companyId)
    ]);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const userById = new Map<string, { id: string; name: string; avatar?: string }>();
    const userByName = new Map<string, { id: string; name: string; avatar?: string }>();
    for (const u of companyUsers || []) {
      userById.set(u.id, u);
      if (u.name) {
        userByName.set(String(u.name).trim().toLowerCase(), u);
      }
    }

    const enrichedPosts = (data || []).map((row: any) => {
      const mapped = mapPostFromDb(row);
      const liveAuthor = userById.get(mapped.user_id);
      if (liveAuthor) {
        mapped.user_avatar = liveAuthor.avatar || mapped.user_avatar;
        mapped.user_name = liveAuthor.name || mapped.user_name;
      }
      if (Array.isArray(mapped.comments) && mapped.comments.length > 0) {
        mapped.comments = mapped.comments.map((c: any) => {
          const liveCommentAuthor =
            (c.user_id ? userById.get(c.user_id) : undefined) ||
            userByName.get(String(c.user_name || "").trim().toLowerCase());
          if (!liveCommentAuthor) return c;
          return {
            ...c,
            user_id: liveCommentAuthor.id,
            user_name: liveCommentAuthor.name || c.user_name,
            user_avatar: liveCommentAuthor.avatar || c.user_avatar
          };
        });
      }
      return mapped;
    });

    res.json({ posts: enrichedPosts });
  });

  app.post("/api/mural/posts", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    const companyId = resolveTenantCompanyId(req, body.company_id);
    const content = sanitizeText(body.content, 5000);

    if (!content) {
      res.status(400).json({ error: "Conteúdo da publicação é obrigatório." });
      return;
    }

    const admin = getSupabaseAdmin();
    const { data: inserted, error } = await admin
      .from("posts")
      .insert({
        company_id: companyId,
        user_id: authUser.id,
        user_name: authUser.name,
        user_avatar: authUser.avatar,
        user_role: body.user_role || authUser.role,
        user_department: authUser.department,
        content,
        category: body.category || "aviso",
        media_url: body.media_url || null,
        media_type: body.media_type || (body.media_url ? "image" : "none"),
        likes: Array.isArray(body.likes) ? body.likes : [],
        comments: Array.isArray(body.comments) ? body.comments : [],
        poll: body.poll || null,
        badge_award: body.badge_award || null,
        is_pinned: false,
        is_edited: false
      })
      .select("*")
      .single();

    if (error || !inserted) {
      res.status(400).json({ error: error?.message || "Erro ao publicar no mural." });
      return;
    }

    const post = mapPostFromDb(inserted);
    broadcastRealtimeEvent("mural:post_created", post, companyId);
    res.status(201).json({ success: true, post });
  });

  app.put("/api/mural/posts/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const postId = req.params.id;
    const body = req.body || {};
    const admin = getSupabaseAdmin();

    const { data: existing } = await admin.from("posts").select("*").eq("id", postId).maybeSingle();
    if (!existing) {
      res.status(404).json({ error: "Publicação não encontrada." });
      return;
    }
    if (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id) {
      res.status(403).json({ error: "Acesso negado a publicação de outra empresa." });
      return;
    }

    const canEditContent = existing.user_id === authUser.id || isManagerOrAbove(authUser);
    const updateData: Record<string, any> = {
      likes: Array.isArray(body.likes) ? body.likes : existing.likes,
      comments: Array.isArray(body.comments) ? body.comments : existing.comments,
      poll: body.poll !== undefined ? body.poll : existing.poll,
      updated_at: new Date().toISOString()
    };

    if (canEditContent) {
      if (body.content !== undefined) updateData.content = sanitizeText(body.content, 5000);
      if (body.category !== undefined) updateData.category = body.category;
      if (body.is_pinned !== undefined && isManagerOrAbove(authUser)) updateData.is_pinned = Boolean(body.is_pinned);
      if (body.is_edited !== undefined) updateData.is_edited = Boolean(body.is_edited);
    }

    const { data: updated, error } = await admin
      .from("posts")
      .update(updateData)
      .eq("id", postId)
      .select("*")
      .single();

    if (error || !updated) {
      res.status(400).json({ error: error?.message || "Erro ao atualizar publicação." });
      return;
    }

    const post = mapPostFromDb(updated);
    broadcastRealtimeEvent("mural:post_updated", post, existing.company_id);
    res.json({ success: true, post });
  });

  app.delete("/api/mural/posts/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const postId = req.params.id;
    const admin = getSupabaseAdmin();

    const { data: existing } = await admin.from("posts").select("*").eq("id", postId).maybeSingle();
    if (!existing) {
      res.status(404).json({ error: "Publicação não encontrada." });
      return;
    }
    if (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id) {
      res.status(403).json({ error: "Acesso negado." });
      return;
    }
    if (existing.user_id !== authUser.id && !isManagerOrAbove(authUser)) {
      res.status(403).json({ error: "Apenas o autor ou o RH pode excluir esta publicação." });
      return;
    }

    await admin.from("posts").delete().eq("id", postId);
    broadcastRealtimeEvent("mural:post_deleted", { id: postId }, existing.company_id);
    res.json({ success: true });
  });

  // ============================================================================
  // FÉRIAS & LICENÇAS (100% SUPABASE)
  // ============================================================================
  async function loadUserMapForCompany(companyId: string): Promise<Map<string, UserProfile>> {
    const admin = getSupabaseAdmin();
    const { data } = await admin.from("users").select("*").eq("company_id", companyId);
    const map = new Map<string, UserProfile>();
    for (const row of data || []) {
      map.set(row.id, mapUserFromDb(row));
    }
    return map;
  }

  app.get("/api/ferias/minhas", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("vacation_requests")
      .select("*")
      .eq("company_id", authUser.company_id)
      .eq("user_id", authUser.id)
      .order("created_at", { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const userMap = new Map<string, UserProfile>([[authUser.id, authUser]]);
    res.json({ requests: (data || []).map((r) => mapVacationFromDb(r, userMap)) });
  });

  app.get(
    "/api/ferias/equipe",
    authorize(["hr_manager", "super_admin", "supervisor", "gestor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const admin = getSupabaseAdmin();
      const [{ data, error }, userMap] = await Promise.all([
        admin.from("vacation_requests").select("*").eq("company_id", companyId).order("created_at", { ascending: false }),
        loadUserMapForCompany(companyId)
      ]);
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ requests: (data || []).map((r) => mapVacationFromDb(r, userMap)) });
    }
  );

  app.post("/api/ferias/solicitar", rateLimiter, requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    if (!body.data_inicio || !body.data_fim) {
      res.status(400).json({ error: "Datas de início e término são obrigatórias." });
      return;
    }

    const admin = getSupabaseAdmin();
    const { data: inserted, error } = await admin
      .from("vacation_requests")
      .insert({
        user_id: authUser.id,
        company_id: authUser.company_id,
        data_inicio: body.data_inicio,
        data_fim: body.data_fim,
        dias_solicitados: Number(body.dias_solicitados || 15),
        abono_pecuniario: Boolean(body.abono_pecuniario),
        dias_abono: Number(body.dias_abono || 0),
        adiantamento_decimo_terceiro: Boolean(body.adiantamento_decimo_terceiro),
        status: "pendente",
        observacao: sanitizeText(body.observacao, 1000) || null
      })
      .select("*")
      .single();

    if (error || !inserted) {
      res.status(400).json({ error: error?.message || "Erro ao solicitar férias." });
      return;
    }

    const userMap = new Map<string, UserProfile>([[authUser.id, authUser]]);
    res.status(201).json({ success: true, request: mapVacationFromDb(inserted, userMap) });
  });

  app.put(
    "/api/ferias/:id/aprovar",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const admin = getSupabaseAdmin();
      const { data: existing } = await admin.from("vacation_requests").select("*").eq("id", req.params.id).maybeSingle();
      if (!existing || (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id)) {
        res.status(404).json({ error: "Solicitação de férias não encontrada." });
        return;
      }

      const { data: updated, error } = await admin
        .from("vacation_requests")
        .update({
          status: "aprovada",
          aprovado_por: authUser.id,
          aprovado_em: new Date().toISOString(),
          esocial_evento_id: `ESOC-S2230-${Date.now()}`,
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .select("*")
        .single();

      if (error || !updated) {
        res.status(400).json({ error: error?.message || "Erro ao aprovar férias." });
        return;
      }
      res.json({ success: true, request: mapVacationFromDb(updated) });
    }
  );

  app.put(
    "/api/ferias/:id/rejeitar",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const admin = getSupabaseAdmin();
      const { data: existing } = await admin.from("vacation_requests").select("*").eq("id", req.params.id).maybeSingle();
      if (!existing || (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id)) {
        res.status(404).json({ error: "Solicitação de férias não encontrada." });
        return;
      }

      const { data: updated, error } = await admin
        .from("vacation_requests")
        .update({
          status: "rejeitada",
          motivo_rejeicao: sanitizeText(req.body?.motivo_rejeicao || "Rejeitada pelo RH", 500),
          aprovado_por: authUser.id,
          aprovado_em: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .select("*")
        .single();

      if (error || !updated) {
        res.status(400).json({ error: error?.message || "Erro ao rejeitar férias." });
        return;
      }
      res.json({ success: true, request: mapVacationFromDb(updated) });
    }
  );

  app.put("/api/ferias/:id/cancelar", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();
    const { data: existing } = await admin.from("vacation_requests").select("*").eq("id", req.params.id).maybeSingle();
    if (!existing || (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id)) {
      res.status(404).json({ error: "Solicitação não encontrada." });
      return;
    }
    if (existing.user_id !== authUser.id && !isManagerOrAbove(authUser)) {
      res.status(403).json({ error: "Sem permissão para cancelar esta solicitação." });
      return;
    }

    const { data: updated, error } = await admin
      .from("vacation_requests")
      .update({ status: "cancelada", updated_at: new Date().toISOString() })
      .eq("id", existing.id)
      .select("*")
      .single();

    if (error || !updated) {
      res.status(400).json({ error: error?.message || "Erro ao cancelar férias." });
      return;
    }
    res.json({ success: true, request: mapVacationFromDb(updated) });
  });

  app.get("/api/licencas/minhas", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("license_requests")
      .select("*")
      .eq("company_id", authUser.company_id)
      .eq("user_id", authUser.id)
      .order("created_at", { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const userMap = new Map<string, UserProfile>([[authUser.id, authUser]]);
    res.json({ requests: (data || []).map((r) => mapLicenseFromDb(r, userMap)) });
  });

  app.get(
    "/api/licencas/equipe",
    authorize(["hr_manager", "super_admin", "supervisor", "gestor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const admin = getSupabaseAdmin();
      const [{ data, error }, userMap] = await Promise.all([
        admin.from("license_requests").select("*").eq("company_id", companyId).order("created_at", { ascending: false }),
        loadUserMapForCompany(companyId)
      ]);
      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }
      res.json({ requests: (data || []).map((r) => mapLicenseFromDb(r, userMap)) });
    }
  );

  app.post("/api/licencas/solicitar", rateLimiter, requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    if (!body.tipo || !body.data_inicio || !body.data_fim) {
      res.status(400).json({ error: "Tipo, data de início e data de término são obrigatórios." });
      return;
    }

    const admin = getSupabaseAdmin();
    const { data: inserted, error } = await admin
      .from("license_requests")
      .insert({
        user_id: authUser.id,
        company_id: authUser.company_id,
        tipo: body.tipo,
        data_inicio: body.data_inicio,
        data_fim: body.data_fim,
        dias_totais: Number(body.dias_totais || 1),
        cid: sanitizeText(body.cid, 20) || null,
        documento_url: body.documento_url || null,
        documento_nome: sanitizeText(body.documento_nome, 255) || null,
        observacao: sanitizeText(body.observacao, 1000) || null,
        status: "pendente"
      })
      .select("*")
      .single();

    if (error || !inserted) {
      res.status(400).json({ error: error?.message || "Erro ao registrar licença." });
      return;
    }

    const userMap = new Map<string, UserProfile>([[authUser.id, authUser]]);
    res.status(201).json({ success: true, request: mapLicenseFromDb(inserted, userMap) });
  });

  app.put(
    "/api/licencas/:id/aprovar",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const admin = getSupabaseAdmin();
      const { data: existing } = await admin.from("license_requests").select("*").eq("id", req.params.id).maybeSingle();
      if (!existing || (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id)) {
        res.status(404).json({ error: "Licença não encontrada." });
        return;
      }

      const { data: updated, error } = await admin
        .from("license_requests")
        .update({
          status: "aprovada",
          aprovado_por: authUser.id,
          aprovado_em: new Date().toISOString(),
          esocial_evento_id: `ESOC-S2230-${Date.now()}`,
          esocial_status: "processado",
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .select("*")
        .single();

      if (error || !updated) {
        res.status(400).json({ error: error?.message || "Erro ao aprovar licença." });
        return;
      }
      res.json({ success: true, request: mapLicenseFromDb(updated) });
    }
  );

  app.put(
    "/api/licencas/:id/rejeitar",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const admin = getSupabaseAdmin();
      const { data: existing } = await admin.from("license_requests").select("*").eq("id", req.params.id).maybeSingle();
      if (!existing || (!isSuperAdmin(authUser) && existing.company_id !== authUser.company_id)) {
        res.status(404).json({ error: "Licença não encontrada." });
        return;
      }

      const { data: updated, error } = await admin
        .from("license_requests")
        .update({
          status: "rejeitada",
          motivo_rejeicao: sanitizeText(req.body?.motivo_rejeicao || "Rejeitada pelo RH", 500),
          aprovado_por: authUser.id,
          aprovado_em: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .select("*")
        .single();

      if (error || !updated) {
        res.status(400).json({ error: error?.message || "Erro ao rejeitar licença." });
        return;
      }
      res.json({ success: true, request: mapLicenseFromDb(updated) });
    }
  );

  app.get(
    "/api/esocial/ferias/:eventoId",
    authorize(["hr_manager", "super_admin", "gestor"]),
    (req, res) => {
      const eventoId = sanitizeText(req.params.eventoId, 100);
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtAfastTemp/v_S_01_02_00">
  <evtAfastTemp Id="${eventoId}">
    <ideEvento><indRetif>1</indRetif><tpAmb>1</tpAmb><procEmi>1</procEmi><verProc>FlowRH-2.0</verProc></ideEvento>
    <infoAfastamento><iniAfastamento><codMotAfast>15</codMotAfast></iniAfastamento></infoAfastamento>
  </evtAfastTemp>
</eSocial>`;
      res.json({
        eventoId,
        tipoEvento: "S-2230",
        xml,
        status: "validado",
        timestamp: new Date().toISOString()
      });
    }
  );

  // ============================================================================
  // CHAT CORPORATIVO MULTI-TENANT (100% SUPABASE)
  // ============================================================================
  const recentClientMessageIds = new Map<string, { message: any; expiresAt: number }>();

  app.get("/api/chat/channels", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    const userEmail = authUser.email.toLowerCase();
    const admin = getSupabaseAdmin();

    const { data: channels, error } = await admin
      .from("chat_channels")
      .select("*")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const channelIds = (channels || []).map((c: any) => c.id);
    if (channelIds.length === 0) {
      res.json({ channels: [] });
      return;
    }

    const [{ data: participants }, { data: messages }, { data: companyUsers }] = await Promise.all([
      admin.from("chat_participants").select("*").in("channel_id", channelIds),
      admin
        .from("chat_messages")
        .select("*")
        .in("channel_id", channelIds)
        .order("created_at", { ascending: false })
        .limit(500),
      admin.from("users").select("id, email, name, avatar").eq("company_id", companyId)
    ]);

    const userByEmail = new Map<string, { name: string; avatar?: string }>();
    for (const u of companyUsers || []) {
      if (u.email) {
        userByEmail.set(String(u.email).trim().toLowerCase(), {
          name: u.name,
          avatar: u.avatar
        });
      }
    }

    const partMap = new Map<string, string[]>();
    for (const p of participants || []) {
      const list = partMap.get(p.channel_id) || [];
      const emailNorm = String(p.user_email || "").trim().toLowerCase();
      if (emailNorm && !list.includes(emailNorm)) {
        list.push(emailNorm);
      }
      partMap.set(p.channel_id, list);
    }

    const lastMsgMap = new Map<string, ChatMessage>();
    for (const m of messages || []) {
      if (!lastMsgMap.has(m.channel_id)) {
        const senderNorm = String(m.sender_email || "").trim().toLowerCase();
        const liveSender = userByEmail.get(senderNorm);
        lastMsgMap.set(m.channel_id, {
          id: m.id,
          channel_id: m.channel_id,
          sender_email: senderNorm,
          sender_name: liveSender?.name || m.sender_name || undefined,
          sender_avatar: liveSender?.avatar || m.sender_avatar || undefined,
          content: m.content,
          attachment_url: m.attachment_url || undefined,
          attachment_name: m.attachment_name || undefined,
          created_at: m.created_at
        });
      }
    }

    const formatted: ChatChannel[] = [];
    for (const ch of channels || []) {
      const chParticipants = partMap.get(ch.id) || [];

      if (ch.type === "direct") {
        // DMs privados só podem ser vistos pelos 2 participantes reais (nunca misturar DMs de terceiros ou canais órfãos)
        const otherParticipants = chParticipants.filter((p) => p !== userEmail);
        if (!chParticipants.includes(userEmail) || otherParticipants.length !== 1) {
          continue;
        }
      } else {
        const canSeeGroup =
          isSuperAdmin(authUser) ||
          ch.type === "group" ||
          chParticipants.includes(userEmail);
        if (!canSeeGroup) continue;
      }

      const unreadBy = unreadCounterMap.get(ch.id) || {};
      formatted.push({
        id: ch.id,
        company_id: ch.company_id,
        type: ch.type,
        name: ch.name || undefined,
        sector_id: ch.sector_id || undefined,
        sector_name: ch.sector_name || undefined,
        avatar: ch.avatar || undefined,
        created_at: ch.created_at,
        participants: chParticipants,
        last_message: lastMsgMap.get(ch.id),
        unread_count: unreadBy[userEmail] || 0,
        unread_by: unreadBy
      });
    }

    // Deduplica canais DM entre o mesmo par de participantes, preservando o canal que possui mensagens / atividade mais recente
    const deduped: ChatChannel[] = [];
    const dmByPairKey = new Map<string, ChatChannel>();

    for (const ch of formatted) {
      if (ch.type !== "direct") {
        deduped.push(ch);
        continue;
      }

      const otherEmail = ch.participants.find((p) => p !== userEmail) || "";
      const pairKey = [userEmail, otherEmail].sort().join("|");
      const existing = dmByPairKey.get(pairKey);
      if (!existing) {
        dmByPairKey.set(pairKey, ch);
      } else {
        const existingHasMsg = Boolean(existing.last_message);
        const chHasMsg = Boolean(ch.last_message);
        const existingTime = existing.last_message?.created_at
          ? new Date(existing.last_message.created_at).getTime()
          : new Date(existing.created_at).getTime();
        const chTime = ch.last_message?.created_at
          ? new Date(ch.last_message.created_at).getTime()
          : new Date(ch.created_at).getTime();

        const totalUnread = (existing.unread_count || 0) + (ch.unread_count || 0);
        const winner =
          chHasMsg !== existingHasMsg
            ? chHasMsg
              ? ch
              : existing
            : chTime > existingTime
            ? ch
            : existing;
        dmByPairKey.set(pairKey, {
          ...winner,
          unread_count: totalUnread
        });
      }
    }

    const finalChannels = [...deduped, ...Array.from(dmByPairKey.values())].sort((a, b) => {
      const timeA = a.last_message?.created_at
        ? new Date(a.last_message.created_at).getTime()
        : new Date(a.created_at).getTime();
      const timeB = b.last_message?.created_at
        ? new Date(b.last_message.created_at).getTime()
        : new Date(b.created_at).getTime();
      return timeB - timeA;
    });

    res.json({ channels: finalChannels });
  });

  app.post("/api/chat/channels", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    const companyId = resolveTenantCompanyId(req, body.company_id);
    const type = body.type === "group" ? "group" : "direct";
    const participants: string[] = Array.from(
      new Set(
        [authUser.email.toLowerCase(), ...(Array.isArray(body.participants) ? body.participants : [])]
          .map((e) => String(e || "").trim().toLowerCase())
          .filter(Boolean)
      )
    );

    const admin = getSupabaseAdmin();

    // Evita criar canal direto (DM) sem 2 participantes distintos ou duplicado entre os mesmos 2 colaboradores
    if (type === "direct") {
      if (participants.length !== 2) {
        res.status(400).json({
          error: "Conversas diretas exigem exatamente 2 participantes distintos."
        });
        return;
      }

      const { data: existingDms } = await admin
        .from("chat_channels")
        .select("*")
        .eq("company_id", companyId)
        .eq("type", "direct")
        .order("created_at", { ascending: false });

      if (Array.isArray(existingDms) && existingDms.length > 0) {
        const dmIds = existingDms.map((c: any) => c.id);
        const [{ data: dmParts }, { data: dmMsgs }] = await Promise.all([
          admin
            .from("chat_participants")
            .select("channel_id, user_email")
            .in("channel_id", dmIds),
          admin
            .from("chat_messages")
            .select("channel_id, created_at")
            .in("channel_id", dmIds)
            .order("created_at", { ascending: false })
        ]);

        const partsByChan = new Map<string, string[]>();
        for (const p of dmParts || []) {
          const list = partsByChan.get(p.channel_id) || [];
          const em = String(p.user_email || "").trim().toLowerCase();
          if (em && !list.includes(em)) list.push(em);
          partsByChan.set(p.channel_id, list);
        }

        const latestMsgTimeByChan = new Map<string, number>();
        for (const m of dmMsgs || []) {
          if (!latestMsgTimeByChan.has(m.channel_id)) {
            latestMsgTimeByChan.set(m.channel_id, new Date(m.created_at).getTime());
          }
        }

        const sortedWanted = [...participants].sort().join("|");
        const matchedCandidates = existingDms.filter((c: any) => {
          const cp = partsByChan.get(c.id) || [];
          return cp.length === 2 && [...cp].sort().join("|") === sortedWanted;
        });

        const matched = matchedCandidates.sort((a: any, b: any) => {
          const aMsg = latestMsgTimeByChan.get(a.id) || 0;
          const bMsg = latestMsgTimeByChan.get(b.id) || 0;
          if (bMsg !== aMsg) return bMsg - aMsg;
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        })[0];

        if (matched) {
          const unreadBy = unreadCounterMap.get(matched.id) || {};
          const reusedChannel: ChatChannel = {
            id: matched.id,
            company_id: matched.company_id,
            type: matched.type,
            name: matched.name || undefined,
            sector_id: matched.sector_id || undefined,
            sector_name: matched.sector_name || undefined,
            avatar: matched.avatar || undefined,
            created_at: matched.created_at,
            participants: partsByChan.get(matched.id) || participants,
            unread_count: unreadBy[authUser.email.toLowerCase()] || 0,
            unread_by: unreadBy
          };
          res.json({ success: true, channel: reusedChannel, reused: true });
          return;
        }
      }
    }

    const { data: created, error } = await admin
      .from("chat_channels")
      .insert({
        company_id: companyId,
        type,
        name: sanitizeText(body.name, 120) || null,
        sector_id: sanitizeText(body.sector_id, 60) || null,
        sector_name: sanitizeText(body.sector_name, 100) || null,
        avatar: body.avatar || null,
        created_by: authUser.id
      })
      .select("*")
      .single();

    if (error || !created) {
      res.status(400).json({ error: error?.message || "Erro ao criar canal de chat." });
      return;
    }

    if (participants.length > 0) {
      await admin.from("chat_participants").insert(
        participants.map((email) => ({
          channel_id: created.id,
          user_email: email
        }))
      );
    }

    const channel: ChatChannel = {
      id: created.id,
      company_id: created.company_id,
      type: created.type,
      name: created.name || undefined,
      sector_id: created.sector_id || undefined,
      sector_name: created.sector_name || undefined,
      avatar: created.avatar || undefined,
      created_at: created.created_at,
      participants,
      unread_count: 0,
      unread_by: {}
    };

    broadcastRealtimeEvent("chat:channel_created", channel, companyId);
    res.status(201).json({ success: true, channel });
  });

  app.post("/api/chat/channels/:id/read", requireAuth, (req: AuthenticatedRequest, res) => {
    const email = req.authUser!.email.toLowerCase();
    const channelId = req.params.id;
    const map = unreadCounterMap.get(channelId) || {};
    map[email] = 0;
    unreadCounterMap.set(channelId, map);
    broadcastRealtimeEvent(
      "chat:channel_read",
      { channel_id: channelId, email },
      req.authUser!.company_id
    );
    res.json({ success: true });
  });

  app.post("/api/chat/read-all", requireAuth, (req: AuthenticatedRequest, res) => {
    const email = req.authUser!.email.toLowerCase();
    for (const map of unreadCounterMap.values()) {
      map[email] = 0;
    }
    res.json({ success: true });
  });

  app.get("/api/chat/messages", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const channelId = String(req.query.channelId || "").trim();
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    const admin = getSupabaseAdmin();

    const { data: companyUsers } = await admin
      .from("users")
      .select("email, name, avatar")
      .eq("company_id", companyId);
    const userByEmail = new Map<string, { name: string; avatar?: string }>();
    for (const u of companyUsers || []) {
      if (u.email) {
        userByEmail.set(String(u.email).trim().toLowerCase(), {
          name: u.name,
          avatar: u.avatar
        });
      }
    }

    const enrichMessage = (m: any): ChatMessage => {
      const senderNorm = String(m.sender_email || "").trim().toLowerCase();
      const liveSender = userByEmail.get(senderNorm);
      return {
        id: m.id,
        channel_id: m.channel_id,
        sender_email: senderNorm,
        sender_name: liveSender?.name || m.sender_name || undefined,
        sender_avatar: liveSender?.avatar || m.sender_avatar || undefined,
        content: m.content || "",
        attachment_url: m.attachment_url || undefined,
        attachment_name: m.attachment_name || undefined,
        read_by: Array.isArray(m.read_by) ? m.read_by : [senderNorm],
        created_at: m.created_at
      };
    };

    if (!channelId) {
      const userEmailNorm = authUser.email.toLowerCase();
      const { data: compChannels } = await admin
        .from("chat_channels")
        .select("id, type")
        .eq("company_id", companyId);
      const compIds = (compChannels || []).map((c: any) => c.id);
      if (compIds.length === 0) {
        res.json({ messagesMap: {} });
        return;
      }

      const { data: allParts } = await admin
        .from("chat_participants")
        .select("channel_id, user_email")
        .in("channel_id", compIds);
      const partsByChan = new Map<string, string[]>();
      for (const p of allParts || []) {
        const list = partsByChan.get(p.channel_id) || [];
        const em = String(p.user_email || "").trim().toLowerCase();
        if (em && !list.includes(em)) list.push(em);
        partsByChan.set(p.channel_id, list);
      }

      const ids = (compChannels || [])
        .filter((c: any) => {
          if (c.type === "group") return true;
          const cp = partsByChan.get(c.id) || [];
          return cp.includes(userEmailNorm);
        })
        .map((c: any) => c.id);

      if (ids.length === 0) {
        res.json({ messagesMap: {} });
        return;
      }

      const { data, error } = await admin
        .from("chat_messages")
        .select("*")
        .in("channel_id", ids)
        .order("created_at", { ascending: true })
        .limit(600);

      if (error) {
        res.status(500).json({ error: error.message });
        return;
      }

      const messagesMap: Record<string, ChatMessage[]> = {};
      for (const row of data || []) {
        const msg = enrichMessage(row);
        if (!messagesMap[msg.channel_id]) messagesMap[msg.channel_id] = [];
        messagesMap[msg.channel_id].push(msg);
      }

      res.json({ messagesMap });
      return;
    }

    const { data: channel } = await admin
      .from("chat_channels")
      .select("id, company_id, type")
      .eq("id", channelId)
      .maybeSingle();
    if (!channel || (!isSuperAdmin(authUser) && channel.company_id !== authUser.company_id)) {
      res.status(403).json({ error: "Acesso negado a canal de outra empresa." });
      return;
    }

    if (channel.type === "direct") {
      const { data: participant } = await admin
        .from("chat_participants")
        .select("id")
        .eq("channel_id", channelId)
        .ilike("user_email", authUser.email.toLowerCase())
        .maybeSingle();
      if (!participant) {
        res.status(403).json({ error: "Acesso negado: você não participa desta conversa privada." });
        return;
      }
    }

    const { data, error } = await admin
      .from("chat_messages")
      .select("*")
      .eq("channel_id", channelId)
      .order("created_at", { ascending: true })
      .limit(300);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    res.json({ messages: (data || []).map(enrichMessage) });
  });

  app.post("/api/chat/messages", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const body = req.body || {};
    const channelId = String(body.channel_id || "").trim();
    const rawContent = sanitizeText(body.content, 4000);
    const attachmentUrl = typeof body.attachment_url === "string" ? body.attachment_url.trim() : "";
    const content = rawContent || (attachmentUrl ? "📎 Anexo enviado" : "");
    const clientTempId =
      typeof body.client_temp_id === "string" && body.client_temp_id.trim()
        ? body.client_temp_id.trim().slice(0, 120)
        : undefined;

    if (!channelId || !content) {
      res.status(400).json({ error: "channel_id e content são obrigatórios." });
      return;
    }

    // Limpa entradas expiradas do cache de idempotência
    const now = Date.now();
    for (const [k, v] of recentClientMessageIds.entries()) {
      if (v.expiresAt < now) recentClientMessageIds.delete(k);
    }

    // Idempotência: impede duplicação se a mesma requisição chegar duas vezes
    if (clientTempId) {
      const idempKey = `${authUser.id}:${channelId}:${clientTempId}`;
      const cached = recentClientMessageIds.get(idempKey);
      if (cached) {
        res.status(200).json({ success: true, message: cached.message, deduplicated: true });
        return;
      }
    }

    const admin = getSupabaseAdmin();
    const { data: channel } = await admin.from("chat_channels").select("*").eq("id", channelId).maybeSingle();
    if (!channel || (!isSuperAdmin(authUser) && channel.company_id !== authUser.company_id)) {
      res.status(403).json({ error: "Acesso negado a canal de outra empresa." });
      return;
    }

    const senderEmailNorm = authUser.email.toLowerCase();
    if (channel.type === "direct") {
      const { data: participant } = await admin
        .from("chat_participants")
        .select("id")
        .eq("channel_id", channelId)
        .ilike("user_email", senderEmailNorm)
        .maybeSingle();
      if (!participant) {
        res.status(403).json({ error: "Acesso negado: você não participa desta conversa privada." });
        return;
      }
    }
    const { data: inserted, error } = await admin
      .from("chat_messages")
      .insert({
        channel_id: channelId,
        sender_email: senderEmailNorm,
        sender_name: authUser.name,
        sender_avatar: authUser.avatar,
        content,
        attachment_url: attachmentUrl || null,
        attachment_name: sanitizeText(body.attachment_name, 255) || null
      })
      .select("*")
      .single();

    if (error || !inserted) {
      res.status(400).json({ error: error?.message || "Erro ao enviar mensagem." });
      return;
    }

    const enrichedPayload = {
      ...inserted,
      sender_email: senderEmailNorm,
      sender_name: authUser.name,
      sender_avatar: authUser.avatar,
      read_by: [senderEmailNorm],
      ...(clientTempId ? { client_temp_id: clientTempId } : {})
    };

    if (clientTempId) {
      recentClientMessageIds.set(`${authUser.id}:${channelId}:${clientTempId}`, {
        message: enrichedPayload,
        expiresAt: now + 30_000
      });
    }

    // Incrementa contadores de não lidas para os demais participantes
    const { data: participants } = await admin
      .from("chat_participants")
      .select("user_email")
      .eq("channel_id", channelId);
    const participantEmails = Array.from(
      new Set((participants || []).map((p: any) => String(p.user_email || "").trim().toLowerCase()).filter(Boolean))
    );
    const unread = unreadCounterMap.get(channelId) || {};
    for (const pe of participantEmails) {
      if (pe !== senderEmailNorm) {
        unread[pe] = (unread[pe] || 0) + 1;
      }
    }
    unreadCounterMap.set(channelId, unread);

    broadcastRealtimeEvent(
      "chat:message_created",
      {
        ...enrichedPayload,
        channel_type: channel.type,
        channel_participants: participantEmails
      },
      channel.company_id
    );
    res.status(201).json({ success: true, message: enrichedPayload });
  });

  // ============================================================================
  // PDI & TREINAMENTOS (100% SUPABASE)
  // ============================================================================
  app.get("/api/goals", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    const admin = getSupabaseAdmin();

    let query = admin.from("goals").select("*").eq("company_id", companyId).order("created_at", { ascending: false });
    if (!isSupervisorOrAbove(authUser)) {
      query = query.eq("user_id", authUser.id);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ goals: data || [] });
  });

  app.get("/api/trainings", requireAuth, async (req: AuthenticatedRequest, res) => {
    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("trainings")
      .select("*")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false });

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ trainings: data || [] });
  });

  // ============================================================================
  // FOLHA DE PAGAMENTO & HOLERITES (100% SUPABASE + VALIDAÇÃO PRÉ-EMISSÃO)
  // ============================================================================
  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isValidUuid = (val: unknown): val is string =>
    typeof val === "string" && UUID_REGEX.test(val.trim());

  const buildEmployeeSnapshotFromUser = (u: UserProfile) => {
    const salario =
      typeof u.base_salary === "number" && Number.isFinite(u.base_salary) && u.base_salary > 0
        ? u.base_salary
        : 0;
    const jornada =
      typeof u.monthly_hours === "number" && Number.isFinite(u.monthly_hours) && u.monthly_hours > 0
        ? u.monthly_hours
        : 220;
    const cargo =
      u.job_title?.trim() ||
      (u.role === UserRole.HR_MANAGER || String(u.role) === "hr_manager"
        ? "Gestor de RH"
        : u.role === UserRole.SUPERVISOR || String(u.role) === "supervisor"
        ? "Supervisor"
        : "Colaborador");

    return {
      name: u.name,
      cpf: u.cpf?.trim() || "",
      pis: u.pis?.trim() || "",
      cargo,
      departamento: u.department?.trim() || "Não informado",
      admitido_em: u.hire_date || "",
      salario_base: salario,
      jornada,
      cbo: u.cbo?.trim() || "",
      banco: u.bank_code?.trim() || "",
      agencia: u.bank_agency?.trim() || "",
      conta: u.bank_account?.trim() || "",
      chave_pix: u.pix_key?.trim() || "",
      dependentes:
        typeof u.dependents_count === "number" && Number.isFinite(u.dependents_count)
          ? Math.max(0, u.dependents_count)
          : 0
    };
  };

  const filterTimeRecordsByCompetence = (
    records: TimeRecord[],
    month: number,
    year: number
  ): TimeRecord[] => {
    return records.filter((rec) => {
      if (!rec.timestamp) return false;
      const d = new Date(rec.timestamp);
      if (Number.isNaN(d.getTime())) return false;
      if (d.getFullYear() !== year) return false;
      if (month === 13) return true;
      return d.getMonth() + 1 === month;
    });
  };

  const loadCompanyPayrollContext = async (companyId: string) => {
    const admin = getSupabaseAdmin();
    const [companyRes, usersRes, recordsRes, rulesRes, vacationsRes, licensesRes] = await Promise.all([
      admin.from("companies").select("*").eq("id", companyId).maybeSingle(),
      admin.from("users").select("*").eq("company_id", companyId),
      admin
        .from("time_records")
        .select("*")
        .eq("company_id", companyId)
        .order("timestamp", { ascending: false })
        .limit(2000),
      admin
        .from("payroll_earning_rules")
        .select("*")
        .eq("company_id", companyId)
        .order("display_order", { ascending: true }),
      admin.from("vacation_requests").select("*").eq("company_id", companyId),
      admin.from("license_requests").select("*").eq("company_id", companyId)
    ]);

    if (usersRes.error) {
      throw new Error(`Erro ao consultar colaboradores da empresa: ${usersRes.error.message}`);
    }

    const company = companyRes.data ? mapCompanyFromDb(companyRes.data) : null;
    const users = (usersRes.data || []).map(mapUserFromDb);
    const userMap = new Map(users.map((u) => [u.id, u]));
    const timeRecords = (recordsRes.data || []).map(mapTimeRecordFromDb);
    const rules = (rulesRes.data || []) as PayrollEarningRule[];
    const vacations = (vacationsRes.data || []).map((v) => mapVacationFromDb(v, userMap));
    const licenses = (licensesRes.data || []).map((l) => mapLicenseFromDb(l, userMap));

    return { company, users, timeRecords, rules, vacations, licenses };
  };

  const buildPayslipRowsForPeriod = (params: {
    periodId: string;
    companyId: string;
    referenceMonth: number;
    referenceYear: number;
    activeMembers: UserProfile[];
    rules: PayrollEarningRule[];
    timeRecords: TimeRecord[];
    initialStatus: "rascunho" | "disponivel";
  }) => {
    const {
      periodId,
      companyId,
      referenceMonth,
      referenceYear,
      activeMembers,
      rules,
      timeRecords,
      initialStatus
    } = params;

    const periodRecords = filterTimeRecordsByCompetence(
      timeRecords,
      referenceMonth,
      referenceYear
    );

    let totalBruto = 0;
    let totalLiquido = 0;
    let totalINSS = 0;
    let totalIRRF = 0;
    let totalFGTS = 0;
    let totalDescontos = 0;
    const nowIso = new Date().toISOString();

    const rows = activeMembers.map((u) => {
      const snapshot = buildEmployeeSnapshotFromUser(u);
      const { earnings, deductions, totals } = processarHoleriteIndividual({
        employee: snapshot,
        userId: u.id,
        companyId,
        periodId,
        rules,
        timeRecords: periodRecords,
        decimoTerceiroMeses: referenceMonth === 13 ? 12 : 0,
        dependentes: snapshot.dependentes,
        vtOptante: Boolean(u.transport_voucher && snapshot.salario_base > 0),
        vrOptante: Boolean(u.meal_voucher && snapshot.salario_base > 0)
      });

      totalBruto += totals.bruto;
      totalLiquido += totals.liquido;
      totalINSS += totals.inss;
      totalIRRF += totals.irrf;
      totalFGTS += totals.fgts;
      totalDescontos += totals.descontos;

      return {
        payroll_period_id: periodId,
        user_id: u.id,
        company_id: companyId,
        employee_snapshot: snapshot,
        earnings,
        deductions,
        totals,
        banco_horas_inicio: 0,
        banco_horas_fim: 0,
        ferias_dias: 0,
        ferias_valor: 0,
        status: initialStatus,
        generated_at: nowIso
      };
    });

    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const totalsJson = {
      bruto: round2(totalBruto),
      liquido: round2(totalLiquido),
      inss: round2(totalINSS),
      irrf: round2(totalIRRF),
      fgts: round2(totalFGTS),
      descontos: round2(totalDescontos),
      total_colaboradores: activeMembers.length
    };

    return { rows, totalsJson };
  };

  // 1. Validação Pré-Emissão em Tempo Real (Colaboradores Ativos — exclui Super Admin)
  app.get(
    "/api/payroll/validation",
    authorize(["hr_manager", "super_admin", "gestor", "supervisor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
        const now = new Date();
        const month = Number(req.query.month) || now.getMonth() + 1;
        const year = Number(req.query.year) || now.getFullYear();
        const periodId = typeof req.query.periodId === "string" ? req.query.periodId : undefined;

        const { company, users, timeRecords, vacations, licenses } = await loadCompanyPayrollContext(companyId);

        let payslips: Payslip[] | undefined;
        if (periodId && isValidUuid(periodId)) {
          const admin = getSupabaseAdmin();
          const { data: psData } = await admin
            .from("payslips")
            .select("*")
            .eq("payroll_period_id", periodId)
            .eq("company_id", companyId);
          payslips = (psData || []) as Payslip[];
        }

        const validation = validateCompanyPayrollReadiness({
          company,
          companyId,
          users,
          timeRecords,
          vacations,
          licenses,
          referenceMonth: month,
          referenceYear: year,
          payslips
        });

        res.json({ validation });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao validar folha de pagamento." });
      }
    }
  );

  // 2. Listar competências de folha da empresa no Supabase
  app.get(
    "/api/payroll/periods",
    authorize(["hr_manager", "super_admin", "gestor", "supervisor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const admin = getSupabaseAdmin();

      const { data, error } = await admin
        .from("payroll_periods")
        .select("*")
        .eq("company_id", companyId)
        .order("reference_year", { ascending: false })
        .order("reference_month", { ascending: false });

      if (error) {
        res.status(500).json({ error: `Erro ao carregar competências: ${error.message}` });
        return;
      }

      res.json({ periods: data || [] });
    }
  );

  // 3. Criar nova competência no Supabase + gerar holerites apenas para colaboradores ativos (sem Super Admin)
  app.post(
    "/api/payroll/periods",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body || {};
        const companyId = resolveTenantCompanyId(req, body.company_id);
        const referenceMonth = Number(body.reference_month);
        const referenceYear = Number(body.reference_year);

        if (
          !Number.isInteger(referenceMonth) ||
          referenceMonth < 1 ||
          referenceMonth > 13 ||
          !Number.isInteger(referenceYear) ||
          referenceYear < 2020 ||
          referenceYear > 2100
        ) {
          res.status(400).json({ error: "Mês (1 a 13) ou ano de referência inválido." });
          return;
        }

        const admin = getSupabaseAdmin();

        // Verifica se a competência já existe para a empresa
        const { data: existing } = await admin
          .from("payroll_periods")
          .select("id")
          .eq("company_id", companyId)
          .eq("reference_month", referenceMonth)
          .eq("reference_year", referenceYear)
          .maybeSingle();

        if (existing) {
          res.status(409).json({
            error: `A competência ${String(referenceMonth).padStart(2, "0")}/${referenceYear} já foi criada para esta empresa.`
          });
          return;
        }

        const { company, users, timeRecords, rules, vacations, licenses } = await loadCompanyPayrollContext(companyId);
        const activeMembers = getActivePayrollEmployees(users, companyId);

        const preValidation = validateCompanyPayrollReadiness({
          company,
          companyId,
          users,
          timeRecords,
          vacations,
          licenses,
          referenceMonth,
          referenceYear
        });

        if (activeMembers.length === 0) {
          res.status(422).json({
            code: "PAYROLL_VALIDATION_FAILED",
            error:
              "Não há colaboradores ativos elegíveis nesta empresa para abrir a folha. Usuários Super Admin não entram na folha de pagamento.",
            validation: preValidation
          });
          return;
        }

        // Cria o período no banco (UUID gerado pelo PostgreSQL)
        const { data: insertedPeriod, error: periodErr } = await admin
          .from("payroll_periods")
          .insert({
            company_id: companyId,
            reference_month: referenceMonth,
            reference_year: referenceYear,
            status: "aberto",
            totals_json: {
              bruto: 0,
              liquido: 0,
              inss: 0,
              irrf: 0,
              fgts: 0,
              descontos: 0,
              total_colaboradores: activeMembers.length
            },
            alerts_json: buildPayrollAlertsFromReport(preValidation)
          })
          .select("*")
          .single();

        if (periodErr || !insertedPeriod) {
          res.status(500).json({
            error: `Erro ao gravar competência no banco de dados: ${periodErr?.message || "falha inesperada"}`
          });
          return;
        }

        const { rows: payslipRows, totalsJson } = buildPayslipRowsForPeriod({
          periodId: insertedPeriod.id,
          companyId,
          referenceMonth,
          referenceYear,
          activeMembers,
          rules,
          timeRecords,
          initialStatus: "rascunho"
        });

        const { data: insertedPayslips, error: payslipsErr } = await admin
          .from("payslips")
          .insert(payslipRows)
          .select("*");

        if (payslipsErr) {
          // Rollback limpo do período caso os holerites falhem
          await admin.from("payroll_periods").delete().eq("id", insertedPeriod.id);
          res.status(500).json({
            error: `Erro ao gravar holerites no banco de dados: ${payslipsErr.message}`
          });
          return;
        }

        const postValidation = validateCompanyPayrollReadiness({
          company,
          companyId,
          users,
          timeRecords,
          vacations,
          licenses,
          referenceMonth,
          referenceYear,
          payslips: (insertedPayslips || []) as Payslip[]
        });

        const { data: finalPeriod, error: updateErr } = await admin
          .from("payroll_periods")
          .update({
            totals_json: totalsJson,
            alerts_json: buildPayrollAlertsFromReport(postValidation),
            updated_at: new Date().toISOString()
          })
          .eq("id", insertedPeriod.id)
          .select("*")
          .single();

        if (updateErr || !finalPeriod) {
          res.status(500).json({ error: `Erro ao consolidar totais da folha: ${updateErr?.message}` });
          return;
        }

        res.status(201).json({
          period: finalPeriod,
          payslips: insertedPayslips || [],
          validation: postValidation
        });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao criar competência da folha." });
      }
    }
  );

  // 4. Recalcular competência aberta a partir dos colaboradores ativos reais no Supabase
  app.post(
    "/api/payroll/periods/:id/process",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const periodId = req.params.id;
        if (!isValidUuid(periodId)) {
          res.status(400).json({ error: "Identificador de competência inválido." });
          return;
        }

        const companyId = resolveTenantCompanyId(req, req.body?.company_id);
        const admin = getSupabaseAdmin();

        const { data: period, error: findErr } = await admin
          .from("payroll_periods")
          .select("*")
          .eq("id", periodId)
          .eq("company_id", companyId)
          .maybeSingle();

        if (findErr || !period) {
          res.status(404).json({ error: "Competência não encontrada para esta empresa." });
          return;
        }

        if (period.status === "fechado" || period.status === "pago") {
          res.status(400).json({
            error: "Esta competência está fechada. Reabra a folha antes de recalcular."
          });
          return;
        }

        const { company, users, timeRecords, rules, vacations, licenses } = await loadCompanyPayrollContext(companyId);
        const activeMembers = getActivePayrollEmployees(users, companyId);

        if (activeMembers.length === 0) {
          const emptyValidation = validateCompanyPayrollReadiness({
            company,
            companyId,
            users,
            timeRecords,
            vacations,
            licenses,
            referenceMonth: period.reference_month,
            referenceYear: period.reference_year
          });
          res.status(422).json({
            code: "PAYROLL_VALIDATION_FAILED",
            error: "Nenhum colaborador ativo elegível encontrado para recalcular a folha.",
            validation: emptyValidation
          });
          return;
        }

        const { rows: recalculatedRows, totalsJson } = buildPayslipRowsForPeriod({
          periodId,
          companyId,
          referenceMonth: period.reference_month,
          referenceYear: period.reference_year,
          activeMembers,
          rules,
          timeRecords,
          initialStatus: "rascunho"
        });

        // Remove holerites antigos da competência (garante remoção de inativos ou super_admins legados)
        const { error: deleteErr } = await admin
          .from("payslips")
          .delete()
          .eq("payroll_period_id", periodId)
          .eq("company_id", companyId);

        if (deleteErr) {
          res.status(500).json({ error: `Erro ao limpar holerites anteriores: ${deleteErr.message}` });
          return;
        }

        const { data: insertedPayslips, error: insertErr } = await admin
          .from("payslips")
          .insert(recalculatedRows)
          .select("*");

        if (insertErr) {
          res.status(500).json({ error: `Erro ao salvar holerites recalculados: ${insertErr.message}` });
          return;
        }

        const validation = validateCompanyPayrollReadiness({
          company,
          companyId,
          users,
          timeRecords,
          vacations,
          licenses,
          referenceMonth: period.reference_month,
          referenceYear: period.reference_year,
          payslips: (insertedPayslips || []) as Payslip[]
        });

        const { data: updatedPeriod, error: updateErr } = await admin
          .from("payroll_periods")
          .update({
            totals_json: totalsJson,
            alerts_json: buildPayrollAlertsFromReport(validation),
            updated_at: new Date().toISOString()
          })
          .eq("id", periodId)
          .eq("company_id", companyId)
          .select("*")
          .single();

        if (updateErr || !updatedPeriod) {
          res.status(500).json({ error: `Erro ao atualizar totais da competência: ${updateErr?.message}` });
          return;
        }

        res.json({
          period: updatedPeriod,
          payslips: insertedPayslips || [],
          validation
        });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao recalcular folha de pagamento." });
      }
    }
  );

  // 5. Fechar / Emitir competência (BLOQUEIA se houver pendências ou incoerências nos ativos)
  app.post(
    "/api/payroll/periods/:id/close",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const periodId = req.params.id;
        if (!isValidUuid(periodId)) {
          res.status(400).json({ error: "Identificador de competência inválido." });
          return;
        }

        const authUser = req.authUser!;
        const companyId = resolveTenantCompanyId(req, req.body?.company_id);
        const admin = getSupabaseAdmin();

        const { data: period, error: findErr } = await admin
          .from("payroll_periods")
          .select("*")
          .eq("id", periodId)
          .eq("company_id", companyId)
          .maybeSingle();

        if (findErr || !period) {
          res.status(404).json({ error: "Competência não encontrada." });
          return;
        }

        const { company, users, timeRecords, vacations, licenses } = await loadCompanyPayrollContext(companyId);
        const { data: currentPayslips, error: psErr } = await admin
          .from("payslips")
          .select("*")
          .eq("payroll_period_id", periodId)
          .eq("company_id", companyId);

        if (psErr) {
          res.status(500).json({ error: `Erro ao consultar holerites da competência: ${psErr.message}` });
          return;
        }

        const validation = validateCompanyPayrollReadiness({
          company,
          companyId,
          users,
          timeRecords,
          vacations,
          licenses,
          referenceMonth: period.reference_month,
          referenceYear: period.reference_year,
          payslips: (currentPayslips || []) as Payslip[]
        });

        const alertsJson = buildPayrollAlertsFromReport(validation);

        if (!validation.canEmit) {
          await admin
            .from("payroll_periods")
            .update({ alerts_json: alertsJson, updated_at: new Date().toISOString() })
            .eq("id", periodId)
            .eq("company_id", companyId);

          res.status(422).json({
            code: "PAYROLL_VALIDATION_FAILED",
            error: `Emissão bloqueada: ${validation.summary.totalErrors} inconsistência(s) encontrada(s) em ${validation.summary.employeesWithErrorsCount} colaborador(es) ativo(s). Corrija os dados antes de fechar/emitir a folha.`,
            validation
          });
          return;
        }

        const nowIso = new Date().toISOString();
        const { data: closedPeriod, error: closeErr } = await admin
          .from("payroll_periods")
          .update({
            status: "fechado",
            closed_by: authUser.id,
            closed_at: nowIso,
            alerts_json: alertsJson,
            updated_at: nowIso
          })
          .eq("id", periodId)
          .eq("company_id", companyId)
          .select("*")
          .single();

        if (closeErr || !closedPeriod) {
          res.status(500).json({ error: `Erro ao fechar competência no banco: ${closeErr?.message}` });
          return;
        }

        const { data: updatedPayslips, error: psUpdateErr } = await admin
          .from("payslips")
          .update({ status: "disponivel", updated_at: nowIso })
          .eq("payroll_period_id", periodId)
          .eq("company_id", companyId)
          .eq("status", "rascunho")
          .select("*");

        if (psUpdateErr) {
          res.status(500).json({ error: `Competência fechada, mas houve erro ao disponibilizar holerites: ${psUpdateErr.message}` });
          return;
        }

        const { data: finalPayslips } = await admin
          .from("payslips")
          .select("*")
          .eq("payroll_period_id", periodId)
          .eq("company_id", companyId);

        res.json({
          period: closedPeriod,
          payslips: finalPayslips || updatedPayslips || [],
          validation
        });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao fechar competência da folha." });
      }
    }
  );

  // 6. Reabrir competência fechada no Supabase
  app.post(
    "/api/payroll/periods/:id/reopen",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const periodId = req.params.id;
        if (!isValidUuid(periodId)) {
          res.status(400).json({ error: "Identificador de competência inválido." });
          return;
        }

        const reason = sanitizeText(req.body?.reason, 500);
        if (reason.length < 5) {
          res.status(400).json({ error: "Informe um motivo com pelo menos 5 caracteres para reabrir a folha." });
          return;
        }

        const authUser = req.authUser!;
        const companyId = resolveTenantCompanyId(req, req.body?.company_id);
        const admin = getSupabaseAdmin();

        const { data: period, error: updateErr } = await admin
          .from("payroll_periods")
          .update({
            status: "aberto",
            closed_by: null,
            closed_at: null,
            updated_at: new Date().toISOString()
          })
          .eq("id", periodId)
          .eq("company_id", companyId)
          .select("*")
          .single();

        if (updateErr || !period) {
          res.status(404).json({ error: updateErr?.message || "Competência não encontrada." });
          return;
        }

        // Registra auditoria de suporte se aplicável (best-effort sem bloquear)
        try {
          const { data: compRow } = await admin
            .from("companies")
            .select("name")
            .eq("id", companyId)
            .maybeSingle();
          await admin.from("support_audit_logs").insert({
            admin_id: authUser.id,
            admin_name: authUser.name,
            admin_email: authUser.email,
            target_company_id: companyId,
            target_company_name: compRow?.name || "Empresa",
            action: `payroll_period_reopened: Competência ${String(period.reference_month).padStart(2, "0")}/${period.reference_year} reaberta. Motivo: ${reason}`.slice(0, 500)
          });
        } catch {
          // ignore optional audit table failure
        }

        res.json({ period });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao reabrir competência." });
      }
    }
  );

  // 7. Listar holerites de uma competência (exclui qualquer Super Admin)
  app.get(
    "/api/payroll/periods/:id/payslips",
    authorize(["hr_manager", "super_admin", "gestor", "supervisor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      const periodId = req.params.id;
      if (!isValidUuid(periodId)) {
        res.status(400).json({ error: "Identificador de competência inválido." });
        return;
      }

      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const admin = getSupabaseAdmin();

      const [psRes, usersRes] = await Promise.all([
        admin
          .from("payslips")
          .select("*")
          .eq("payroll_period_id", periodId)
          .eq("company_id", companyId)
          .order("created_at", { ascending: true }),
        admin
          .from("users")
          .select("id, role")
          .eq("company_id", companyId)
      ]);

      if (psRes.error) {
        res.status(500).json({ error: `Erro ao carregar holerites: ${psRes.error.message}` });
        return;
      }

      const superAdminIds = new Set(
        (usersRes.data || [])
          .filter((u: any) => isSuperAdminRole(u.role))
          .map((u: any) => u.id)
      );

      const cleanPayslips = (psRes.data || []).filter((p: any) => !superAdminIds.has(p.user_id));
      res.json({ payslips: cleanPayslips });
    }
  );

  // 8. Holerites do colaborador logado (Super Admin não possui holerite em empresas clientes)
  app.get("/api/payroll/my-payslips", requireAuth, async (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    if (isSuperAdminRole(authUser.role)) {
      res.json({ payslips: [] });
      return;
    }

    const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
    const admin = getSupabaseAdmin();

    const { data, error } = await admin
      .from("payslips")
      .select("*")
      .eq("user_id", authUser.id)
      .eq("company_id", companyId)
      .neq("status", "rascunho")
      .order("created_at", { ascending: false });

    if (error) {
      res.status(500).json({ error: `Erro ao carregar seus holerites: ${error.message}` });
      return;
    }

    res.json({ payslips: data || [] });
  });

  // 9. Ajustar verba de um holerite e recalcular totais no Supabase
  app.patch(
    "/api/payroll/payslips/:id/verba",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const payslipId = req.params.id;
        if (!isValidUuid(payslipId)) {
          res.status(400).json({ error: "Identificador de holerite inválido." });
          return;
        }

        const companyId = resolveTenantCompanyId(req, req.body?.company_id);
        const verbaCode = sanitizeText(req.body?.verbaCode, 40);
        const newVal = Number(req.body?.newVal);
        const newRef = sanitizeText(req.body?.newRef, 60);
        const reason = sanitizeText(req.body?.reason, 500);

        if (!verbaCode || !Number.isFinite(newVal) || newVal < 0) {
          res.status(400).json({ error: "Código de verba ou valor inválido." });
          return;
        }
        if (reason.length < 3) {
          res.status(400).json({ error: "Informe a justificativa do ajuste de verba." });
          return;
        }

        const admin = getSupabaseAdmin();
        const { data: ps, error: psErr } = await admin
          .from("payslips")
          .select("*")
          .eq("id", payslipId)
          .eq("company_id", companyId)
          .maybeSingle();

        if (psErr || !ps) {
          res.status(404).json({ error: "Holerite não encontrado." });
          return;
        }

        const { data: period } = await admin
          .from("payroll_periods")
          .select("*")
          .eq("id", ps.payroll_period_id)
          .eq("company_id", companyId)
          .maybeSingle();

        if (period && (period.status === "fechado" || period.status === "pago")) {
          res.status(400).json({ error: "Não é possível ajustar verbas em competência fechada." });
          return;
        }

        let foundInEarnings = false;
        const updatedEarnings = (Array.isArray(ps.earnings) ? ps.earnings : []).map((e: any) => {
          if (e.code === verbaCode) {
            foundInEarnings = true;
            return { ...e, val: newVal, ref: newRef || e.ref };
          }
          return e;
        });

        const updatedDeductions = foundInEarnings
          ? Array.isArray(ps.deductions)
            ? ps.deductions
            : []
          : (Array.isArray(ps.deductions) ? ps.deductions : []).map((d: any) => {
              if (d.code === verbaCode) {
                return { ...d, val: newVal, ref: newRef || d.ref };
              }
              return d;
            });

        const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
        const bruto = round2(updatedEarnings.reduce((acc: number, e: any) => acc + Number(e.val || 0), 0));
        const descontos = round2(updatedDeductions.reduce((acc: number, d: any) => acc + Number(d.val || 0), 0));
        const liquido = round2(Math.max(0, bruto - descontos));
        const updatedTotals = {
          ...(ps.totals || {}),
          bruto,
          descontos,
          liquido
        };

        const nowIso = new Date().toISOString();
        const { data: savedPayslip, error: saveErr } = await admin
          .from("payslips")
          .update({
            earnings: updatedEarnings,
            deductions: updatedDeductions,
            totals: updatedTotals,
            updated_at: nowIso
          })
          .eq("id", payslipId)
          .eq("company_id", companyId)
          .select("*")
          .single();

        if (saveErr || !savedPayslip) {
          res.status(500).json({ error: `Erro ao salvar ajuste de verba: ${saveErr?.message}` });
          return;
        }

        // Recalcula consolidado da competência no banco
        const { data: allPeriodPayslips } = await admin
          .from("payslips")
          .select("totals")
          .eq("payroll_period_id", ps.payroll_period_id)
          .eq("company_id", companyId);

        const aggregated = (allPeriodPayslips || []).reduce(
          (acc, item: any) => ({
            bruto: round2(acc.bruto + Number(item.totals?.bruto || 0)),
            liquido: round2(acc.liquido + Number(item.totals?.liquido || 0)),
            inss: round2(acc.inss + Number(item.totals?.inss || 0)),
            irrf: round2(acc.irrf + Number(item.totals?.irrf || 0)),
            fgts: round2(acc.fgts + Number(item.totals?.fgts || 0)),
            descontos: round2(acc.descontos + Number(item.totals?.descontos || 0)),
            total_colaboradores: acc.total_colaboradores + 1
          }),
          { bruto: 0, liquido: 0, inss: 0, irrf: 0, fgts: 0, descontos: 0, total_colaboradores: 0 }
        );

        const { data: updatedPeriod } = await admin
          .from("payroll_periods")
          .update({ totals_json: aggregated, updated_at: nowIso })
          .eq("id", ps.payroll_period_id)
          .eq("company_id", companyId)
          .select("*")
          .single();

        res.json({ payslip: savedPayslip, period: updatedPeriod || period });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao ajustar verba do holerite." });
      }
    }
  );

  // 10. Contestação de holerite pelo próprio colaborador no Supabase
  app.post("/api/payroll/payslips/:id/contest", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const payslipId = req.params.id;
      if (!isValidUuid(payslipId)) {
        res.status(400).json({ error: "Identificador de holerite inválido." });
        return;
      }

      const authUser = req.authUser!;
      const companyId = resolveTenantCompanyId(req, req.body?.company_id);
      const reason = sanitizeText(req.body?.reason, 1000);
      if (reason.length < 5) {
        res.status(400).json({ error: "Descreva o motivo da contestação (mínimo 5 caracteres)." });
        return;
      }

      const admin = getSupabaseAdmin();
      const nowIso = new Date().toISOString();
      const { data: updated, error } = await admin
        .from("payslips")
        .update({
          status: "contestado",
          contestacao_motivo: reason,
          contestacao_at: nowIso,
          updated_at: nowIso
        })
        .eq("id", payslipId)
        .eq("user_id", authUser.id)
        .eq("company_id", companyId)
        .select("*")
        .single();

      if (error || !updated) {
        res.status(404).json({ error: error?.message || "Holerite não encontrado para este colaborador." });
        return;
      }

      res.json({ payslip: updated });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao registrar contestação." });
    }
  });

  // 11. Regras de Verbas da Empresa no Supabase
  app.get(
    "/api/payroll/rules",
    authorize(["hr_manager", "super_admin", "gestor", "supervisor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const admin = getSupabaseAdmin();

      const { data, error } = await admin
        .from("payroll_earning_rules")
        .select("*")
        .eq("company_id", companyId)
        .order("display_order", { ascending: true });

      if (error) {
        res.status(500).json({ error: `Erro ao carregar regras de verbas: ${error.message}` });
        return;
      }

      res.json({ rules: data || [] });
    }
  );

  app.post(
    "/api/payroll/rules",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body || {};
        const companyId = resolveTenantCompanyId(req, body.company_id);
        const code = sanitizeText(body.code, 30);
        const description = sanitizeText(body.description, 160);
        const type = body.type === "desconto" ? "desconto" : "provento";
        const calculationType = sanitizeText(body.calculation_type || "fixo", 40);

        if (!code || !description) {
          res.status(400).json({ error: "Código e descrição da verba são obrigatórios." });
          return;
        }

        const admin = getSupabaseAdmin();
        const nowIso = new Date().toISOString();

        if (body.id && isValidUuid(body.id)) {
          const { data, error } = await admin
            .from("payroll_earning_rules")
            .update({
              code,
              description,
              type,
              calculation_type: calculationType,
              formula_json: body.formula_json || {},
              is_active: body.is_active !== false,
              display_order: Number(body.display_order || 0),
              updated_at: nowIso
            })
            .eq("id", body.id)
            .eq("company_id", companyId)
            .select("*")
            .single();

          if (error || !data) {
            res.status(500).json({ error: `Erro ao atualizar regra: ${error?.message}` });
            return;
          }
          res.json({ rule: data });
          return;
        }

        const { data, error } = await admin
          .from("payroll_earning_rules")
          .upsert(
            {
              company_id: companyId,
              code,
              description,
              type,
              calculation_type: calculationType,
              formula_json: body.formula_json || {},
              is_active: body.is_active !== false,
              display_order: Number(body.display_order || 0),
              updated_at: nowIso
            },
            { onConflict: "company_id,code" }
          )
          .select("*")
          .single();

        if (error || !data) {
          res.status(500).json({ error: `Erro ao salvar regra de verba: ${error?.message}` });
          return;
        }
        res.status(201).json({ rule: data });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao salvar regra de verba." });
      }
    }
  );

  // 12. Configurações Bancárias e de Folha da Empresa no Supabase
  app.get(
    "/api/payroll/settings",
    authorize(["hr_manager", "super_admin", "gestor", "supervisor", "lider"]),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const admin = getSupabaseAdmin();

      const { data, error } = await admin
        .from("payroll_company_settings")
        .select("*")
        .eq("company_id", companyId)
        .maybeSingle();

      if (error) {
        res.status(500).json({ error: `Erro ao carregar configurações da folha: ${error.message}` });
        return;
      }

      res.json({
        settings: data || {
          company_id: companyId,
          bank_code: "001",
          bank_agency: "",
          bank_account: "",
          bank_layout_cnab: "240",
          payment_day: 5,
          advance_payment_day: 20,
          allow_online_contest: true,
          template_model: "padrao_clt"
        }
      });
    }
  );

  app.put(
    "/api/payroll/settings",
    authorize(["hr_manager", "super_admin", "gestor"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body || {};
        const companyId = resolveTenantCompanyId(req, body.company_id);
        const admin = getSupabaseAdmin();

        const payload = {
          company_id: companyId,
          bank_code: sanitizeText(body.bank_code || "001", 10),
          bank_agency: sanitizeText(body.bank_agency || "", 20),
          bank_account: sanitizeText(body.bank_account || "", 30),
          bank_layout_cnab: body.bank_layout_cnab === "400" ? "400" : "240",
          payment_day: Math.min(31, Math.max(1, Number(body.payment_day || 5))),
          advance_payment_day: Math.min(31, Math.max(1, Number(body.advance_payment_day || 20))),
          allow_online_contest: body.allow_online_contest !== false,
          template_model: ["padrao_clt", "moderno", "minimalista"].includes(body.template_model)
            ? body.template_model
            : "padrao_clt",
          updated_at: new Date().toISOString()
        };

        const { data, error } = await admin
          .from("payroll_company_settings")
          .upsert(payload, { onConflict: "company_id" })
          .select("*")
          .single();

        if (error || !data) {
          res.status(500).json({ error: `Erro ao salvar configurações da folha: ${error?.message}` });
          return;
        }

        res.json({ settings: data });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao salvar configurações da folha." });
      }
    }
  );

  // ============================================================================
  // FLOW IA MULTI-TENANT (CONFIG PROVEDOR, SKILLS .MD, CONVERSAS & GUARDRAILS)
  // ============================================================================

  // 1. Consultar configuração de IA da empresa (Super Admin = qualquer empresa | Gestor RH = própria empresa)
  app.get(
    "/api/flow-ai/config",
    authorize(["super_admin", "hr_manager"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
        const record = await getCompanyAiConfig(companyId);
        res.json({
          config: toPublicConfig(companyId, record),
          providers: FLOW_AI_PROVIDERS,
          consultativeCatalog: CONSULTATIVE_CATALOG
        });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao carregar configuração do Flow IA." });
      }
    }
  );

  // 2. Salvar / atualizar provedor, modelo e API Key criptografada por empresa
  app.put(
    "/api/flow-ai/config",
    authorize(["super_admin", "hr_manager"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const body = req.body || {};
        const companyId = resolveTenantCompanyId(req, body.company_id);
        const provider = normalizeProvider(body.provider);
        const providerDef = FLOW_AI_PROVIDERS.find((p) => p.id === provider) || FLOW_AI_PROVIDERS[0];
        const modelName = sanitizeText(body.model_name || providerDef.defaultModel, 100) || providerDef.defaultModel;
        const isEnabled = Boolean(body.is_enabled);
        const rawApiKey = typeof body.api_key === "string" ? body.api_key.trim() : "";
        const clearApiKey = Boolean(body.clear_api_key);

        const existing = await getCompanyAiConfig(companyId);
        const now = new Date().toISOString();

        let api_key_encrypted = existing?.api_key_encrypted || null;
        let api_key_iv = existing?.api_key_iv || null;
        let api_key_tag = existing?.api_key_tag || null;
        let api_key_hint = existing?.api_key_hint || null;

        if (clearApiKey) {
          api_key_encrypted = null;
          api_key_iv = null;
          api_key_tag = null;
          api_key_hint = null;
        } else if (rawApiKey) {
          if (rawApiKey.length < 10 || rawApiKey.length > 512) {
            res.status(400).json({ error: "Formato de API Key inválido." });
            return;
          }
          const sealed = encryptApiKey(rawApiKey);
          api_key_encrypted = sealed.encrypted;
          api_key_iv = sealed.iv;
          api_key_tag = sealed.tag;
          api_key_hint = sealed.hint;
        }

        const nextRecord: FlowAiCompanyConfigRecord = {
          id: existing?.id || crypto.randomUUID(),
          company_id: companyId,
          provider,
          model_name: modelName,
          api_key_encrypted,
          api_key_iv,
          api_key_tag,
          api_key_hint,
          is_enabled: isEnabled && Boolean(api_key_encrypted),
          updated_by: authUser.id,
          updated_by_name: authUser.name,
          created_at: existing?.created_at || now,
          updated_at: now
        };

        const saved = await upsertCompanyAiConfig(nextRecord);

        await recordFlowAiAuditEvent({
          actorId: authUser.id,
          actorName: authUser.name,
          companyId,
          action: "flow_ai_config_updated",
          details: `Configuração Flow IA atualizada (${provider}/${modelName}, ativo: ${saved.is_enabled ? "Sim" : "Não"}, chave: ${saved.api_key_hint || "removida"}).`
        });

        res.json({ config: toPublicConfig(companyId, saved) });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao salvar configuração do Flow IA." });
      }
    }
  );

  // 3. Testar conexão real com o provedor configurado (sem expor chave)
  app.post(
    "/api/flow-ai/config/test",
    rateLimiter,
    authorize(["super_admin", "hr_manager"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = req.body || {};
        const companyId = resolveTenantCompanyId(req, body.company_id);
        const existing = await getCompanyAiConfig(companyId);

        const provider = normalizeProvider(body.provider || existing?.provider);
        const providerDef = FLOW_AI_PROVIDERS.find((p) => p.id === provider) || FLOW_AI_PROVIDERS[0];
        const model = sanitizeText(body.model_name || existing?.model_name || providerDef.defaultModel, 100);
        const rawKeyInput = typeof body.api_key === "string" ? body.api_key.trim() : "";

        let effectiveKey = rawKeyInput;
        if (!effectiveKey) {
          if (existing?.api_key_encrypted && existing.api_key_iv && existing.api_key_tag) {
            effectiveKey = decryptApiKey(
              existing.api_key_encrypted,
              existing.api_key_iv,
              existing.api_key_tag
            );
          }
        }

        if (!effectiveKey) {
          res.status(400).json({ error: "Informe ou salve uma API Key antes de testar a conexão." });
          return;
        }

        const result = await testFlowAiProviderConnection({
          provider,
          model,
          apiKey: effectiveKey
        });
        res.json(result);
      } catch (err: any) {
        res.status(400).json({
          ok: false,
          error: err?.message || "Falha ao validar conexão com o provedor de IA."
        });
      }
    }
  );

  // 4. Listar Skills (.md) da empresa (respeitando RBAC e escopo de acesso)
  app.get("/api/flow-ai/skills", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const role = String(authUser.role || "").toLowerCase();
      const canManage = role === "super_admin" || role === "hr_manager";
      const manageView = req.query.manage === "1" && canManage;

      const [allSkills, configRecord] = await Promise.all([
        listCompanySkills(companyId),
        getCompanyAiConfig(companyId)
      ]);

      const visibleSkills = manageView
        ? allSkills
        : allSkills.filter((skill) => skill.is_active && canUserAccessSkill(skill, authUser));

      res.json({
        skills: visibleSkills,
        canManage,
        configStatus: {
          is_enabled: Boolean(configRecord?.is_enabled && configRecord?.api_key_encrypted),
          has_api_key: Boolean(configRecord?.api_key_encrypted),
          provider: configRecord?.provider || "gemini",
          model_name: configRecord?.model_name || "gemini-4-hydrogen"
        }
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao listar skills do Flow IA." });
    }
  });

  // 5. Criar nova Skill (.md) para a empresa
  app.post(
    "/api/flow-ai/skills",
    authorize(["super_admin", "hr_manager"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const body = req.body || {};
        const companyId = resolveTenantCompanyId(req, body.company_id);

        const name = sanitizeText(body.name, 120);
        const markdownContent =
          typeof body.markdown_content === "string"
            ? body.markdown_content.replace(/\u0000/g, "").trim().slice(0, 50000)
            : "";

        if (!name || !markdownContent) {
          res.status(400).json({ error: "Nome do agente e conteúdo Markdown (.md) são obrigatórios." });
          return;
        }

        const slugBase = slugifySkillName(body.slug || name);
        const rawFileName = sanitizeText(body.file_name || `${slugBase}.md`, 120);
        const fileName = rawFileName.toLowerCase().endsWith(".md") ? rawFileName : `${rawFileName}.md`;
        const triggerKeywords = Array.isArray(body.trigger_keywords)
          ? body.trigger_keywords
              .map((k: unknown) => sanitizeText(String(k || ""), 60))
              .filter(Boolean)
              .slice(0, 25)
          : [];
        const allowedRoles = Array.isArray(body.allowed_roles)
          ? body.allowed_roles.map((r: unknown) => sanitizeText(String(r || ""), 40).toLowerCase()).filter(Boolean)
          : [];
        const allowedUserIds = Array.isArray(body.allowed_user_ids)
          ? body.allowed_user_ids.map((id: unknown) => sanitizeText(String(id || ""), 80)).filter(Boolean)
          : [];

        const now = new Date().toISOString();
        const skill: FlowAiSkillRecord = {
          id: crypto.randomUUID(),
          company_id: companyId,
          slug: `${slugBase}-${crypto.randomBytes(2).toString("hex")}`,
          name,
          description: sanitizeText(body.description || "", 320),
          category: sanitizeText(body.category || "Geral", 60) || "Geral",
          file_name: fileName,
          markdown_content: markdownContent,
          trigger_keywords: triggerKeywords,
          is_active: body.is_active !== false,
          access_scope: normalizeAccessScope(body.access_scope),
          allowed_roles: allowedRoles,
          allowed_user_ids: allowedUserIds,
          created_by: authUser.id,
          updated_by: authUser.id,
          created_at: now,
          updated_at: now
        };

        const saved = await saveCompanySkill(skill);
        res.status(201).json({ skill: saved });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao criar skill." });
      }
    }
  );

  // 6. Atualizar Skill (.md) e regras de acesso
  app.put(
    "/api/flow-ai/skills/:id",
    authorize(["super_admin", "hr_manager"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const body = req.body || {};
        const companyId = resolveTenantCompanyId(req, body.company_id || (req.query.companyId as string | undefined));
        const skillId = sanitizeText(req.params.id, 80);

        const existing = await getCompanySkillById(companyId, skillId);
        if (!existing) {
          res.status(404).json({ error: "Agente/Skill não encontrado nesta empresa." });
          return;
        }

        const name = sanitizeText(body.name ?? existing.name, 120);
        const markdownContent =
          typeof body.markdown_content === "string"
            ? body.markdown_content.replace(/\u0000/g, "").trim().slice(0, 50000)
            : existing.markdown_content;

        if (!name || !markdownContent) {
          res.status(400).json({ error: "Nome do agente e conteúdo Markdown (.md) são obrigatórios." });
          return;
        }

        const rawFileName = sanitizeText(body.file_name ?? existing.file_name, 120);
        const fileName = rawFileName.toLowerCase().endsWith(".md") ? rawFileName : `${rawFileName}.md`;

        const updated: FlowAiSkillRecord = {
          ...existing,
          name,
          description: sanitizeText(body.description ?? existing.description, 320),
          category: sanitizeText(body.category ?? existing.category, 60) || "Geral",
          file_name: fileName,
          markdown_content: markdownContent,
          trigger_keywords: Array.isArray(body.trigger_keywords)
            ? body.trigger_keywords
                .map((k: unknown) => sanitizeText(String(k || ""), 60))
                .filter(Boolean)
                .slice(0, 25)
            : existing.trigger_keywords,
          is_active: typeof body.is_active === "boolean" ? body.is_active : existing.is_active,
          access_scope:
            body.access_scope !== undefined
              ? normalizeAccessScope(body.access_scope)
              : existing.access_scope,
          allowed_roles: Array.isArray(body.allowed_roles)
            ? body.allowed_roles.map((r: unknown) => sanitizeText(String(r || ""), 40).toLowerCase()).filter(Boolean)
            : existing.allowed_roles,
          allowed_user_ids: Array.isArray(body.allowed_user_ids)
            ? body.allowed_user_ids.map((id: unknown) => sanitizeText(String(id || ""), 80)).filter(Boolean)
            : existing.allowed_user_ids,
          updated_by: authUser.id,
          updated_at: new Date().toISOString()
        };

        const saved = await saveCompanySkill(updated);
        res.json({ skill: saved });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao atualizar skill." });
      }
    }
  );

  // 7. Excluir Skill (.md) da empresa
  app.delete(
    "/api/flow-ai/skills/:id",
    authorize(["super_admin", "hr_manager"]),
    async (req: AuthenticatedRequest, res) => {
      try {
        const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
        const skillId = sanitizeText(req.params.id, 80);
        await deleteCompanySkill(companyId, skillId);
        res.json({ ok: true });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao excluir skill." });
      }
    }
  );

  // 8. Listar conversas do usuário na empresa ativa
  app.get("/api/flow-ai/conversations", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const conversations = await listUserConversations(companyId, authUser.id);
      res.json({ conversations });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao listar conversas." });
    }
  });

  // 9. Criar nova conversa
  app.post("/api/flow-ai/conversations", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const body = req.body || {};
      const companyId = resolveTenantCompanyId(req, body.company_id);
      const mode: FlowAiConversationMode = body.mode === "agent" ? "agent" : "auto";
      let skillId: string | null = mode === "agent" && body.skill_id ? sanitizeText(body.skill_id, 80) : null;

      if (mode === "agent" && skillId) {
        const skill = await getCompanySkillById(companyId, skillId);
        if (!skill || !skill.is_active || !canUserAccessSkill(skill, authUser)) {
          res.status(403).json({ error: "Você não possui permissão para utilizar este agente." });
          return;
        }
      } else if (mode === "agent") {
        skillId = null;
      }

      const conversation = await createConversation({
        companyId,
        userId: authUser.id,
        mode,
        skillId,
        title: sanitizeText(body.title || "Nova análise", 120) || "Nova análise"
      });
      res.status(201).json({ conversation });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao criar conversa." });
    }
  });

  // 10. Excluir conversa do próprio usuário
  app.delete("/api/flow-ai/conversations/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
      const conversationId = sanitizeText(req.params.id, 80);
      await deleteConversation(companyId, authUser.id, conversationId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao excluir conversa." });
    }
  });

  // 11. Listar mensagens de uma conversa do próprio usuário
  app.get(
    "/api/flow-ai/conversations/:id/messages",
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const authUser = req.authUser!;
        const companyId = resolveTenantCompanyId(req, req.query.companyId as string | undefined);
        const conversationId = sanitizeText(req.params.id, 80);

        const conversation = await getConversationById(companyId, authUser.id, conversationId);
        if (!conversation) {
          res.status(404).json({ error: "Conversa não encontrada." });
          return;
        }

        const messages = await listConversationMessages(companyId, authUser.id, conversationId);
        res.json({ conversation, messages });
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro ao carregar mensagens da conversa." });
      }
    }
  );

  // 12. Enviar mensagem no chat do Flow IA (Somente Leitura + Guardrails Imutáveis + Encerramento Irreversível)
  app.post("/api/flow-ai/chat", rateLimiter, requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const body = req.body || {};
      const companyId = resolveTenantCompanyId(req, body.company_id);
      const messageText = sanitizeText(body.message, 3000);

      if (!messageText) {
        res.status(400).json({ error: "Digite uma mensagem para consultar o Flow IA." });
        return;
      }

      const mode: FlowAiConversationMode = body.mode === "agent" ? "agent" : "auto";
      const requestedSkillId = body.skill_id ? sanitizeText(body.skill_id, 80) : null;

      // 12.1 Carrega ou cria conversa e bloqueia conversas já encerradas
      let conversation = body.conversation_id
        ? await getConversationById(companyId, authUser.id, sanitizeText(body.conversation_id, 80))
        : null;

      if (body.conversation_id && !conversation) {
        res.status(404).json({ error: "Conversa não encontrada." });
        return;
      }

      if (conversation && conversation.status === "terminated") {
        res.status(409).json({
          error:
            "Esta conversa foi encerrada permanentemente pelas diretrizes de segurança do Flow IA. Inicie uma nova conversa para continuar.",
          terminated: true,
          conversation
        });
        return;
      }

      // 12.2 Carrega skills permitidas e valida agente selecionado
      const allSkills = await listCompanySkills(companyId);
      const permittedActiveSkills = allSkills.filter(
        (s) => s.is_active && canUserAccessSkill(s, authUser)
      );

      let resolvedSkill: FlowAiSkillRecord | null = null;
      if (mode === "agent" && requestedSkillId) {
        const candidate = allSkills.find((s) => s.id === requestedSkillId) || null;
        if (!candidate || !candidate.is_active || !canUserAccessSkill(candidate, authUser)) {
          res.status(403).json({ error: "Você não possui permissão para utilizar o agente selecionado." });
          return;
        }
        resolvedSkill = candidate;
      } else {
        resolvedSkill = routeSkillForMessage(messageText, permittedActiveSkills);
      }

      if (!conversation) {
        const autoTitle = messageText.length > 52 ? `${messageText.slice(0, 52)}…` : messageText;
        conversation = await createConversation({
          companyId,
          userId: authUser.id,
          mode,
          skillId: mode === "agent" ? resolvedSkill?.id || null : null,
          title: autoTitle
        });
      }

      // 12.3 Salva mensagem do usuário
      const userMsg: FlowAiMessageRecord = {
        id: crypto.randomUUID(),
        conversation_id: conversation.id,
        company_id: companyId,
        role: "user",
        content: messageText,
        resolved_skill_id: resolvedSkill?.id || null,
        resolved_skill_name: resolvedSkill?.name || null,
        provider: null,
        model_name: null,
        data_sources_used: [],
        is_termination_notice: false,
        created_at: new Date().toISOString()
      };
      await appendConversationMessage(authUser.id, userMsg);

      // 12.4 GUARDRAIL DETERMINÍSTICO PRÉ-MODELO (Impede bypass/teste/escrita/fora de escopo antes mesmo do LLM)
      const preCheck = inspectPromptForImmutableViolation(messageText);
      if (preCheck.violated && preCheck.userReply) {
        const now = new Date().toISOString();
        const terminatedConversation = await updateConversationRecord({
          ...conversation,
          status: "terminated",
          termination_reason: preCheck.reason || "Violação das diretrizes imutáveis do Flow IA.",
          terminated_at: now,
          updated_at: now
        });

        const terminationMsg: FlowAiMessageRecord = {
          id: crypto.randomUUID(),
          conversation_id: conversation.id,
          company_id: companyId,
          role: "assistant",
          content: preCheck.userReply,
          resolved_skill_id: resolvedSkill?.id || null,
          resolved_skill_name: resolvedSkill?.name || null,
          provider: "guardrail",
          model_name: "immutable-policy-v1",
          data_sources_used: [],
          is_termination_notice: true,
          created_at: now
        };
        await appendConversationMessage(authUser.id, terminationMsg);

        await recordFlowAiAuditEvent({
          actorId: authUser.id,
          actorName: authUser.name,
          companyId,
          action: "flow_ai_chat_terminated",
          details: `[${preCheck.code}] ${preCheck.reason} (conversa ${conversation.id})`
        });

        res.json({
          conversation: terminatedConversation,
          userMessage: userMsg,
          assistantMessage: terminationMsg,
          terminated: true
        });
        return;
      }

      // 12.5 Valida provedor e chave criptografada da empresa
      const companyConfig = await getCompanyAiConfig(companyId);
      if (
        !companyConfig ||
        !companyConfig.is_enabled ||
        !companyConfig.api_key_encrypted ||
        !companyConfig.api_key_iv ||
        !companyConfig.api_key_tag
      ) {
        res.status(422).json({
          error:
            "O Flow IA ainda não está ativo para esta empresa. Solicite ao Gestor de RH ou Super Admin a vinculação da API Key na aba Configuração IA."
        });
        return;
      }

      const apiKey = decryptApiKey(
        companyConfig.api_key_encrypted,
        companyConfig.api_key_iv,
        companyConfig.api_key_tag
      );

      // 12.6 Coleta dados consultivos (SELECT-only, isolado por empresa + RBAC do usuário)
      const [historyMessages, consultative] = await Promise.all([
        listConversationMessages(companyId, authUser.id, conversation.id),
        buildConsultativeSnapshot(companyId, authUser)
      ]);

      const priorHistory = historyMessages
        .filter((m) => m.id !== userMsg.id && (m.role === "user" || m.role === "assistant"))
        .slice(-10)
        .map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content
        }));

      const fullSystemPrompt = [
        IMMUTABLE_CONSTITUTION_PROMPT,
        sanitizeSkillMarkdownForSystem(resolvedSkill),
        consultative.snapshotText
      ].join("\n\n");

      // 12.7 Executa provedor configurado para a empresa (Gemini, OpenAI ou Anthropic)
      const providerResult = await executeFlowAiProvider({
        provider: companyConfig.provider,
        model: companyConfig.model_name,
        apiKey,
        systemPrompt: fullSystemPrompt,
        history: priorHistory,
        userMessage: messageText
      });

      // 12.8 GUARDRAIL PÓS-MODELO (Detecta [[TERMINATE_CHAT:...]] e encerra irreversivelmente)
      const postCheck = parseModelTerminationSignal(providerResult.reply);
      const now = new Date().toISOString();

      let updatedConversation = conversation;
      if (postCheck.terminated) {
        updatedConversation = await updateConversationRecord({
          ...conversation,
          status: "terminated",
          termination_reason: postCheck.reason || "Conversa encerrada por violação de escopo ou política.",
          terminated_at: now,
          updated_at: now
        });

        await recordFlowAiAuditEvent({
          actorId: authUser.id,
          actorName: authUser.name,
          companyId,
          action: "flow_ai_chat_terminated",
          details: `[MODEL_GUARD] ${postCheck.reason} (conversa ${conversation.id})`
        });
      } else {
        const nextTitle =
          conversation.title === "Nova análise" || conversation.title === "Nova conversa"
            ? messageText.length > 52
              ? `${messageText.slice(0, 52)}…`
              : messageText
            : conversation.title;
        updatedConversation = await updateConversationRecord({
          ...conversation,
          title: nextTitle,
          updated_at: now
        });
      }

      const assistantMsg: FlowAiMessageRecord = {
        id: crypto.randomUUID(),
        conversation_id: conversation.id,
        company_id: companyId,
        role: "assistant",
        content: postCheck.cleanReply,
        resolved_skill_id: resolvedSkill?.id || null,
        resolved_skill_name: resolvedSkill?.name || null,
        provider: providerResult.provider,
        model_name: providerResult.model,
        data_sources_used: postCheck.terminated ? [] : consultative.dataSourcesUsed,
        is_termination_notice: postCheck.terminated,
        created_at: now
      };
      await appendConversationMessage(authUser.id, assistantMsg);

      res.json({
        conversation: updatedConversation,
        userMessage: userMsg,
        assistantMessage: assistantMsg,
        terminated: postCheck.terminated
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao processar consulta no Flow IA." });
    }
  });

  // ============================================================================
  // FLOW AI & TRIAGEM DE CURRÍCULOS (GEMINI SERVER-SIDE LEGADO)
  // ============================================================================
  app.post("/api/flow-ai", rateLimiter, requireAuth, async (req: AuthenticatedRequest, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    const { message, companyName } = req.body || {};
    if (!message) {
      res.status(400).json({ error: "Mensagem obrigatória." });
      return;
    }

    if (!apiKey) {
      res.json({
        reply: "A assistente Flow AI está aguardando a configuração de GEMINI_API_KEY no servidor."
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({ apiKey });
      const authUser = req.authUser!;
      const systemPrompt = POLICY_CONTEXT
        .replace(/\$\{companyName\}/g, sanitizeText(companyName || "Flow RH", 120))
        .replace(/\$\{userName\}/g, authUser.name)
        .replace(/\$\{userRole\}/g, authUser.role);

      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `${systemPrompt}\n\nPergunta do colaborador: ${sanitizeText(message, 2000)}`
      });
      res.json({ reply: response.text || "Não consegui gerar uma resposta no momento." });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Erro ao consultar Flow AI." });
    }
  });

  app.post(
    "/api/screen-resume",
    rateLimiter,
    authorize(["hr_manager", "super_admin", "supervisor", "gestor", "lider"]),
    async (req, res) => {
      const apiKey = process.env.GEMINI_API_KEY;
      const { candidate, role, resumeText } = req.body || {};
      if (!resumeText) {
        res.status(400).json({ error: "Texto do currículo é obrigatório." });
        return;
      }

      if (!apiKey) {
        res.status(503).json({ error: "GEMINI_API_KEY não configurada no servidor." });
        return;
      }

      try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = RESUME_SCREENING_PROMPT
          .replace(/\$\{role\}/g, sanitizeText(role || "Vaga Geral", 120))
          .replace(/\$\{candidate\}/g, sanitizeText(candidate || "Candidato", 120))
          .replace(/\$\{resumeText\}/g, sanitizeText(resumeText, 12000));

        const response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt
        });

        const rawText = (response.text || "{}").replace(/```json|```/g, "").trim();
        res.json(JSON.parse(rawText));
      } catch (err: any) {
        res.status(500).json({ error: err?.message || "Erro na triagem do currículo." });
      }
    }
  );

  // ============================================================================
  // VITE MIDDLEWARE (DEV) / ARQUIVOS ESTÁTICOS (PROD)
  // ============================================================================
  const isBundledProd =
    process.env.NODE_ENV === "production" ||
    (typeof __filename !== "undefined" && __filename.endsWith(".cjs")) ||
    Boolean(process.argv[1]?.endsWith("server.cjs"));

  if (!isBundledProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(
      "/assets",
      express.static(path.join(distDir, "assets"), {
        maxAge: "1y",
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Flow RH] Servidor 100% Supabase rodando na porta ${PORT}`);
  });
}

startServer();
