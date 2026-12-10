import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  Company,
  UserProfile,
  UserRole,
  TimeRecord,
  PontoAuditLog,
  Invitation,
  SupportAuditLog,
  Post,
  VacationRequest,
  LicenseRequest
} from "../src/types";

export interface SupabaseServerConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
}

export function getSupabaseServerConfig(): SupabaseServerConfig {
  const rawUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const url = rawUrl
    .trim()
    .replace(/\/rest\/v1\/?$/i, "")
    .replace(/\/+$/, "");
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  return { url, anonKey, serviceRoleKey };
}

let cachedAdminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (cachedAdminClient) return cachedAdminClient;
  const { url, serviceRoleKey } = getSupabaseServerConfig();
  if (!url || !serviceRoleKey) {
    throw new Error(
      "Supabase não configurado no servidor. Defina VITE_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no ambiente."
    );
  }
  cachedAdminClient = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
  return cachedAdminClient;
}

/**
 * Cria um cliente isolado (sem persistência compartilhada) para operações de
 * login (signInWithPassword) contra o Supabase Auth.
 */
export function createSupabaseAuthClient(): SupabaseClient {
  const { url, anonKey } = getSupabaseServerConfig();
  if (!url || !anonKey) {
    throw new Error(
      "Supabase Auth não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY."
    );
  }
  return createClient(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false
    }
  });
}

export const DEFAULT_AVATAR =
  "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80";

export const DEFAULT_COMPANY_LOGO =
  "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=150&auto=format&fit=crop&q=80";

export function normalizeDomain(raw?: string | null): string {
  if (!raw) return "";
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/^@/, "")
    .split("/")[0]
    .trim();
}

export function mapCompanyFromDb(row: any): Company {
  return {
    id: row.id,
    name: row.name,
    segment: row.segment || "Geral",
    logo_url: row.logo_url || DEFAULT_COMPANY_LOGO,
    domain: row.domain || undefined,
    cnpj: row.cnpj || undefined,
    razao_social: row.razao_social || undefined,
    created_at: row.created_at || undefined,
    active: row.active !== false,
    inactivationDate: row.inactivation_date || undefined,
    inactivationReason: row.inactivation_reason || undefined,
    planName: row.plan_name || "Enterprise",
    maxSeats: typeof row.max_seats === "number" ? row.max_seats : 50,
    restrictEmailDomain: Boolean(row.restrict_email_domain)
  };
}

const ADMISSION_MARKER_START = "\n__FLOW_ADMISSION_DATA__:";

export function parseOnboardingObservations(raw?: string | null): {
  notes?: string;
  admission: Record<string, any>;
} {
  if (!raw || typeof raw !== "string") {
    return { notes: undefined, admission: {} };
  }
  const idx = raw.indexOf(ADMISSION_MARKER_START);
  if (idx === -1) {
    return { notes: raw, admission: {} };
  }
  const notes = raw.slice(0, idx).trim() || undefined;
  const jsonPart = raw.slice(idx + ADMISSION_MARKER_START.length).trim();
  try {
    const parsed = JSON.parse(jsonPart);
    return {
      notes,
      admission: parsed && typeof parsed === "object" ? parsed : {}
    };
  } catch {
    return { notes, admission: {} };
  }
}

export function encodeOnboardingObservations(
  notes: string | undefined,
  admission: Record<string, any>
): string {
  const cleanNotes = (notes || "").trim();
  const hasAdmission = Object.keys(admission).some(
    (k) => admission[k] !== undefined && admission[k] !== null && admission[k] !== ""
  );
  if (!hasAdmission) return cleanNotes;
  return `${cleanNotes}${ADMISSION_MARKER_START}${JSON.stringify(admission)}`;
}

export function mapUserFromDb(row: any): UserProfile {
  const parsedObs = parseOnboardingObservations(row.onboarding_observations);
  const adm = parsedObs.admission || {};

  const pick = <T = any>(colVal: any, fallbackVal: any): T | undefined => {
    if (colVal !== undefined && colVal !== null && colVal !== "") return colVal as T;
    if (fallbackVal !== undefined && fallbackVal !== null && fallbackVal !== "") return fallbackVal as T;
    return undefined;
  };

  const baseSalaryRaw = row.base_salary ?? adm.base_salary;
  const monthlyHoursRaw = row.monthly_hours ?? adm.monthly_hours;
  const dependentsRaw = row.dependents_count ?? adm.dependents_count;
  const mealVoucherRaw = row.meal_voucher ?? adm.meal_voucher;
  const tasksRaw =
    Array.isArray(row.onboarding_tasks) && row.onboarding_tasks.length > 0
      ? row.onboarding_tasks
      : Array.isArray(adm.onboarding_tasks) && adm.onboarding_tasks.length > 0
      ? adm.onboarding_tasks
      : undefined;

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: (row.role || "collaborator") as UserRole,
    company_id: row.company_id,
    department: row.department || "Operações",
    hire_date: row.hire_date || new Date().toISOString().slice(0, 10),
    avatar: row.avatar || DEFAULT_AVATAR,
    points_balance: Number(row.points_balance ?? 0),
    active_streak: Number(row.active_streak ?? 0),
    birth_date: row.birth_date || undefined,
    active: row.active !== false,
    mustChangePassword: Boolean(row.must_change_password),
    last_login_at: row.last_login_at || undefined,
    locked_until: row.locked_until || undefined,
    onboardingStatus: row.onboarding_status || "pendente",
    contractStatus: row.contract_status || "ativo",
    onboardingStartDate: row.onboarding_start_date || undefined,
    onboardingEndDate: row.onboarding_end_date || undefined,
    onboardingObservations: parsedObs.notes,
    cpf: pick<string>(row.cpf, adm.cpf),
    rg: pick<string>(row.rg, adm.rg),
    pis: pick<string>(row.pis, adm.pis),
    phone: pick<string>(row.phone, adm.phone),
    address: pick<string>(row.address, adm.address),
    emergency_contact_name: pick<string>(row.emergency_contact_name, adm.emergency_contact_name),
    emergency_contact_phone: pick<string>(row.emergency_contact_phone, adm.emergency_contact_phone),
    job_title: pick<string>(row.job_title, adm.job_title),
    cbo: pick<string>(row.cbo, adm.cbo),
    contract_type: pick<UserProfile["contract_type"]>(row.contract_type, adm.contract_type),
    base_salary:
      baseSalaryRaw !== undefined && baseSalaryRaw !== null && baseSalaryRaw !== ""
        ? Number(baseSalaryRaw)
        : undefined,
    monthly_hours:
      monthlyHoursRaw !== undefined && monthlyHoursRaw !== null && monthlyHoursRaw !== ""
        ? Number(monthlyHoursRaw)
        : undefined,
    dependents_count:
      dependentsRaw !== undefined && dependentsRaw !== null && dependentsRaw !== ""
        ? Number(dependentsRaw)
        : undefined,
    transport_voucher:
      row.transport_voucher !== undefined && row.transport_voucher !== null
        ? Boolean(row.transport_voucher)
        : adm.transport_voucher !== undefined
        ? Boolean(adm.transport_voucher)
        : undefined,
    meal_voucher:
      mealVoucherRaw !== undefined && mealVoucherRaw !== null && mealVoucherRaw !== ""
        ? Number(mealVoucherRaw)
        : undefined,
    health_plan:
      row.health_plan !== undefined && row.health_plan !== null
        ? Boolean(row.health_plan)
        : adm.health_plan !== undefined
        ? Boolean(adm.health_plan)
        : undefined,
    bank_code: pick<string>(row.bank_code, adm.bank_code),
    bank_agency: pick<string>(row.bank_agency, adm.bank_agency),
    bank_account: pick<string>(row.bank_account, adm.bank_account),
    bank_account_type: pick<UserProfile["bank_account_type"]>(
      row.bank_account_type,
      adm.bank_account_type
    ),
    pix_key: pick<string>(row.pix_key, adm.pix_key),
    onboarding_tasks: tasksRaw
  };
}

export function mapTimeRecordFromDb(row: any): TimeRecord {
  const hasCoords = row.location_lat !== null && row.location_lat !== undefined && row.location_lng !== null && row.location_lng !== undefined;
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || "Colaborador",
    company_id: row.company_id,
    timestamp: row.timestamp,
    type: row.type,
    photo_url: row.photo_url || undefined,
    face_photo: row.face_photo || undefined,
    capture_method: row.capture_method || (row.face_photo ? "camera" : "manual"),
    photo_verified: Boolean(row.photo_verified ?? row.face_verified),
    photo_captured_at: row.photo_captured_at || undefined,
    location: hasCoords
      ? {
          lat: Number(row.location_lat),
          lng: Number(row.location_lng),
          address: row.location_address || "Localização registrada"
        }
      : row.location_address || "Localização registrada",
    status: row.status === "pending" ? "pending" : "approved"
  };
}

export function mapPontoAuditFromDb(row: any): PontoAuditLog {
  return {
    id: row.id,
    modified_by_id: row.modified_by_id || "",
    modified_by_name: row.modified_by_name || "Gestor",
    modified_by_avatar: row.modified_by_avatar || DEFAULT_AVATAR,
    modified_by_role: row.modified_by_role || "hr_manager",
    record_id: row.record_id || undefined,
    target_user_id: row.target_user_id,
    target_user_name: row.target_user_name || "Colaborador",
    action_type: row.action_type,
    record_type: row.record_type || undefined,
    original_value: row.original_value || undefined,
    new_value: row.new_value || undefined,
    justification: row.justification || "",
    timestamp: row.timestamp || new Date().toISOString()
  };
}

export function mapInvitationFromDb(row: any): Invitation {
  return {
    id: row.id,
    email: row.email,
    company_id: row.company_id,
    role: (row.role || "collaborator") as UserRole,
    department: row.department || "Operações",
    status: row.status || "pending",
    invited_by: row.invited_by || "Gestor de RH",
    sent_at: row.sent_at || row.created_at || new Date().toISOString(),
    expires_at: row.expires_at || undefined,
    accepted_at: row.accepted_at || undefined,
    token: row.token || undefined
  };
}

export function mapSupportAuditFromDb(row: any): SupportAuditLog {
  return {
    id: row.id,
    admin_id: row.admin_id,
    admin_name: row.admin_name,
    admin_email: row.admin_email,
    target_company_id: row.target_company_id,
    target_company_name: row.target_company_name,
    action: row.action,
    timestamp: row.timestamp
  };
}

export function mapPostFromDb(row: any): Post {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || "Colaborador",
    user_avatar: row.user_avatar || DEFAULT_AVATAR,
    user_role: row.user_role || "Colaborador",
    user_department: row.user_department || "Geral",
    company_id: row.company_id,
    content: row.content || "",
    category: row.category || "aviso",
    media_url: row.media_url || undefined,
    media_type: row.media_type || (row.media_url ? "image" : "none"),
    likes: Array.isArray(row.likes) ? row.likes : [],
    comments: Array.isArray(row.comments) ? row.comments : [],
    poll: row.poll || undefined,
    badge_award: row.badge_award || undefined,
    is_pinned: Boolean(row.is_pinned),
    is_edited: Boolean(row.is_edited),
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined
  };
}

export function mapVacationFromDb(row: any, userMap?: Map<string, UserProfile>): VacationRequest {
  const u = userMap?.get(row.user_id);
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: u?.name || "Colaborador",
    user_email: u?.email,
    user_department: u?.department || "Geral",
    user_avatar: u?.avatar || DEFAULT_AVATAR,
    company_id: row.company_id,
    period_id: row.period_id || undefined,
    data_inicio: row.data_inicio,
    data_fim: row.data_fim,
    dias_solicitados: Number(row.dias_solicitados || 0),
    abono_pecuniario: Boolean(row.abono_pecuniario),
    dias_abono: Number(row.dias_abono || 0),
    adiantamento_decimo_terceiro: Boolean(row.adiantamento_decimo_terceiro),
    status: row.status || "pendente",
    observacao: row.observacao || undefined,
    motivo_rejeicao: row.motivo_rejeicao || undefined,
    aprovado_por: row.aprovado_por || undefined,
    aprovado_em: row.aprovado_em || undefined,
    esocial_evento_id: row.esocial_evento_id || undefined,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined
  };
}

export function mapLicenseFromDb(row: any, userMap?: Map<string, UserProfile>): LicenseRequest {
  const u = userMap?.get(row.user_id);
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: u?.name || "Colaborador",
    user_email: u?.email,
    user_department: u?.department || "Geral",
    user_avatar: u?.avatar || DEFAULT_AVATAR,
    company_id: row.company_id,
    tipo: row.tipo,
    data_inicio: row.data_inicio,
    data_fim: row.data_fim,
    dias_totais: Number(row.dias_totais || 0),
    cid: row.cid || undefined,
    documento_url: row.documento_url || undefined,
    documento_nome: row.documento_nome || undefined,
    observacao: row.observacao || undefined,
    status: row.status || "pendente",
    motivo_rejeicao: row.motivo_rejeicao || undefined,
    aprovado_por: row.aprovado_por || undefined,
    aprovado_em: row.aprovado_em || undefined,
    esocial_evento_id: row.esocial_evento_id || undefined,
    esocial_status: row.esocial_status || "pendente_envio",
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined
  };
}

export function decodeJwtIatMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(payloadJson);
    if (typeof payload?.iat === "number") {
      return payload.iat * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

export function validateCameraPhotoPayload(
  rawPhoto: unknown
): { valid: true; dataUrl: string } | { valid: false; error: string } {
  if (typeof rawPhoto !== "string" || !rawPhoto.trim()) {
    return {
      valid: false,
      error: "Foto da câmera obrigatória! Capture uma imagem real pela câmera antes de registrar o ponto."
    };
  }
  const trimmed = rawPhoto.trim();
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      error: "Formato de foto inválido. Utilize a câmera do dispositivo para capturar a foto do ponto."
    };
  }

  const format = match[1].toLowerCase();
  const base64Body = match[2].replace(/\s+/g, "");
  let buf: Buffer;
  try {
    buf = Buffer.from(base64Body, "base64");
  } catch {
    return { valid: false, error: "Imagem da câmera corrompida. Capture novamente." };
  }

  if (buf.length < 1500) {
    return {
      valid: false,
      error: "Foto da câmera inválida ou vazia. Certifique-se de que a câmera esteja ativa e iluminada."
    };
  }
  if (buf.length > 5 * 1024 * 1024) {
    return {
      valid: false,
      error: "A foto excede o tamanho máximo permitido (5 MB)."
    };
  }

  // Magic-byte validation
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp =
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP";

  if (
    ((format === "jpeg" || format === "jpg") && !isJpeg) ||
    (format === "png" && !isPng) ||
    (format === "webp" && !isWebp)
  ) {
    return {
      valid: false,
      error: "Assinatura binária da foto inválida. Capture uma nova foto real pela câmera."
    };
  }

  return { valid: true, dataUrl: trimmed };
}
