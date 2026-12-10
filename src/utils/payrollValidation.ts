import {
  Company,
  LicenseRequest,
  PayrollAlert,
  Payslip,
  TimeRecord,
  UserProfile,
  UserRole,
  VacationRequest
} from "../types";
import { isFeriado } from "./brazilianHolidays";
import { isValidCBO, isValidCPF, isValidPIS } from "./esocialValidator";
import { SALARIO_MINIMO_2025 } from "./payrollCalculations";
import { getPunchTypeLabel } from "./pontoUtils";

export const STANDARD_SHIFT_START_MINUTES = 9 * 60; // 09:00
export const CLT_TOLERANCE_MINUTES = 10; // Art. 58 §1º CLT
export const RECURRING_LATENESS_MIN_DAYS = 3;

export interface PontoLateOccurrence {
  dateISO: string;
  dateLabel: string;
  clockInTime: string;
  delayMinutes: number;
}

export interface PontoPendingRecordItem {
  id: string;
  dateLabel: string;
  time: string;
  typeLabel: string;
  reason: string;
}

export interface EmployeePontoCrossCheck {
  userId: string;
  userName: string;
  userEmail: string;
  department: string;
  hireDate: string;
  workedDays: number;
  expectedBusinessDaysElapsed: number;
  unjustifiedAbsenceDates: string[];
  lateOccurrences: PontoLateOccurrence[];
  totalLateMinutes: number;
  isRecurringLateness: boolean;
  pendingApprovalRecords: PontoPendingRecordItem[];
  incompletePunchDates: string[];
  preHirePunchDates: string[];
  unverifiedPhotoRecordsCount: number;
  pendingLeaveRequestsCount: number;
  severity: "ok" | "warning" | "critical";
  hasUnjustifiedAbsences: boolean;
  hasPendingRecords: boolean;
  hasInconsistencies: boolean;
  reasons: string[];
}

export interface PontoOrphanAnomaly {
  id: string;
  userId: string;
  userName: string;
  reason: string;
  recordsCount: number;
  sampleDates: string[];
}

export interface PontoCadastroCrossCheckReport {
  hasInconsistencies: boolean;
  referenceMonth: number;
  referenceYear: number;
  analyzedAt: string;
  totals: {
    employeesAnalyzed: number;
    employeesWithInconsistencies: number;
    totalUnjustifiedAbsences: number;
    employeesWithUnjustifiedAbsences: number;
    totalRecurringLatenessEmployees: number;
    totalLateOccurrences: number;
    totalPendingRecords: number;
    employeesWithPendingRecords: number;
    totalIncompleteDays: number;
    totalPreHirePunches: number;
    totalOrphanAnomalies: number;
  };
  employeeChecks: EmployeePontoCrossCheck[];
  orphanAnomalies: PontoOrphanAnomaly[];
}

export type PayrollIssueSeverity = "error" | "warning";

export interface PayrollValidationIssue {
  id: string;
  code: string;
  field: string;
  severity: PayrollIssueSeverity;
  message: string;
  userId?: string;
  userName?: string;
}

export interface EmployeePayrollValidationSummary {
  userId: string;
  userName: string;
  userEmail: string;
  department: string;
  jobTitle?: string;
  role: string;
  status: "ready" | "warning" | "blocked";
  missingFields: string[];
  errors: PayrollValidationIssue[];
  warnings: PayrollValidationIssue[];
}

export interface PayrollPreEmissionReport {
  isValid: boolean;
  canEmit: boolean;
  referenceMonth: number;
  referenceYear: number;
  analyzedAt: string;
  summary: {
    totalCompanyUsers: number;
    activeEmployeesCount: number;
    readyEmployeesCount: number;
    employeesWithErrorsCount: number;
    employeesWithWarningsCount: number;
    excludedSuperAdminsCount: number;
    excludedInactiveCount: number;
    totalErrors: number;
    totalWarnings: number;
  };
  companyIssues: PayrollValidationIssue[];
  errors: PayrollValidationIssue[];
  warnings: PayrollValidationIssue[];
  employeeReports: EmployeePayrollValidationSummary[];
  excludedSuperAdmins: Array<{ id: string; name: string; email: string }>;
  excludedInactiveUsers: Array<{ id: string; name: string; email: string }>;
  pontoCrossCheck?: PontoCadastroCrossCheckReport;
}

/**
 * Identifica se o papel informado pertence a um Super Admin da plataforma.
 * Super Admins possuem acesso de suporte, treinamento e auditoria, mas NÃO são
 * membros da folha de ponto ou da folha de pagamento das empresas clientes.
 */
export function isSuperAdminRole(role?: UserRole | string | null): boolean {
  if (!role) return false;
  const normalized = String(role).trim().toLowerCase();
  return normalized === "super_admin" || normalized === String(UserRole.SUPER_ADMIN).toLowerCase();
}

/**
 * Retorna true apenas para membros reais da empresa (exclui Super Admins).
 */
export function isCompanyMember(user?: Pick<UserProfile, "role"> | null): boolean {
  if (!user) return false;
  return !isSuperAdminRole(user.role);
}

/**
 * Filtra exclusivamente colaboradores ATIVOS e membros reais da empresa informada
 * (exclui Super Admins e colaboradores inativos).
 */
export function getActivePayrollEmployees(
  users: UserProfile[],
  companyId?: string | null
): UserProfile[] {
  return users.filter((u) => {
    if (companyId && u.company_id !== companyId) return false;
    if (isSuperAdminRole(u.role)) return false;
    if (u.active === false) return false;
    return true;
  });
}

/**
 * Filtra colaboradores elegíveis para aparecer na Folha de Ponto / Espelho de Ponto da empresa.
 * Exclui Super Admins (acesso apenas suporte/treinamento) e colaboradores inativos por padrão.
 */
export function getTimesheetEligibleEmployees(
  users: UserProfile[],
  companyId?: string | null,
  includeInactive = false
): UserProfile[] {
  return users.filter((u) => {
    if (companyId && u.company_id !== companyId) return false;
    if (isSuperAdminRole(u.role)) return false;
    if (!includeInactive && u.active === false) return false;
    return true;
  });
}

function isValidDateString(value?: string | null): boolean {
  if (!value || !value.trim()) return false;
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return !Number.isNaN(parsed.getTime());
}

function getPeriodEndDate(month: number, year: number): Date {
  const effectiveMonth = month === 13 ? 12 : Math.min(12, Math.max(1, month));
  return new Date(year, effectiveMonth, 0, 23, 59, 59, 999);
}

function toLocalDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateISOToBR(dateISO: string): string {
  const [y, m, d] = dateISO.split("-");
  if (!y || !m || !d) return dateISO;
  return `${d}/${m}`;
}

function isDateWithinRange(dateISO: string, startISO?: string | null, endISO?: string | null): boolean {
  if (!startISO || !endISO) return false;
  const start = startISO.slice(0, 10);
  const end = endISO.slice(0, 10);
  return dateISO >= start && dateISO <= end;
}

function doesRangeOverlapMonth(
  startISO: string | undefined,
  endISO: string | undefined,
  monthStartISO: string,
  monthEndISO: string
): boolean {
  if (!startISO || !endISO) return false;
  const start = startISO.slice(0, 10);
  const end = endISO.slice(0, 10);
  return start <= monthEndISO && end >= monthStartISO;
}

/**
 * Cruzamento Ponto × Cadastro de Colaboradores Ativos (pré-emissão da folha).
 * Identifica faltas injustificadas, atrasos recorrentes e registros pendentes ou incoerentes.
 */
export function analyzePontoVsCadastro(params: {
  companyId: string;
  users: UserProfile[];
  timeRecords: TimeRecord[];
  referenceMonth: number;
  referenceYear: number;
  vacations?: VacationRequest[];
  licenses?: LicenseRequest[];
  now?: Date;
  expectedStartMinutes?: number;
  toleranceMinutes?: number;
  recurringLatenessThreshold?: number;
}): PontoCadastroCrossCheckReport {
  const {
    companyId,
    users,
    timeRecords = [],
    referenceMonth,
    referenceYear,
    vacations = [],
    licenses = [],
    now = new Date(),
    expectedStartMinutes = STANDARD_SHIFT_START_MINUTES,
    toleranceMinutes = CLT_TOLERANCE_MINUTES,
    recurringLatenessThreshold = RECURRING_LATENESS_MIN_DAYS
  } = params;

  const effectiveMonth =
    referenceMonth === 13 ? Math.min(12, now.getMonth() + 1) : Math.min(12, Math.max(1, referenceMonth));
  const daysInMonth = new Date(referenceYear, effectiveMonth, 0).getDate();
  const monthStartISO = `${referenceYear}-${String(effectiveMonth).padStart(2, "0")}-01`;
  const monthEndISO = `${referenceYear}-${String(effectiveMonth).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
  const todayISO = toLocalDateISO(now);

  const companyUsers = users.filter((u) => !companyId || u.company_id === companyId);
  const activeMembers = companyUsers.filter((u) => !isSuperAdminRole(u.role) && u.active !== false);
  const activeUserIds = new Set(activeMembers.map((u) => u.id));
  const superAdminIds = new Set(
    companyUsers.filter((u) => isSuperAdminRole(u.role)).map((u) => u.id)
  );
  const userById = new Map(companyUsers.map((u) => [u.id, u]));

  // Agrupa batidas da competência por usuário e data local (YYYY-MM-DD)
  const recordsByUser = new Map<string, TimeRecord[]>();
  const orphanRecordsByUser = new Map<string, TimeRecord[]>();

  timeRecords.forEach((rec) => {
    if (companyId && rec.company_id && rec.company_id !== companyId) return;
    if (!rec.timestamp) return;
    const d = new Date(rec.timestamp);
    if (Number.isNaN(d.getTime())) return;
    if (d.getFullYear() !== referenceYear || d.getMonth() + 1 !== effectiveMonth) return;

    if (superAdminIds.has(rec.user_id)) return;

    if (!activeUserIds.has(rec.user_id)) {
      orphanRecordsByUser.set(rec.user_id, [...(orphanRecordsByUser.get(rec.user_id) || []), rec]);
      return;
    }

    recordsByUser.set(rec.user_id, [...(recordsByUser.get(rec.user_id) || []), rec]);
  });

  // Anomalias de ponto de colaboradores inativos ou não encontrados no cadastro
  const orphanAnomalies: PontoOrphanAnomaly[] = [];
  orphanRecordsByUser.forEach((recs, userId) => {
    const matched = userById.get(userId);
    const sampleDates = Array.from(
      new Set(
        recs.map((r) => formatDateISOToBR(toLocalDateISO(new Date(r.timestamp))))
      )
    ).slice(0, 5);
    orphanAnomalies.push({
      id: `orphan_${userId}`,
      userId,
      userName: matched?.name || recs[0]?.user_name || "Colaborador não localizado",
      reason: matched
        ? "Colaborador está INATIVO no cadastro, mas possui registros de ponto nesta competência."
        : "Registros de ponto vinculados a um usuário ausente no cadastro ativo da empresa.",
      recordsCount: recs.length,
      sampleDates
    });
  });

  const employeeChecks: EmployeePontoCrossCheck[] = activeMembers.map((u) => {
    const userRecs = (recordsByUser.get(u.id) || []).sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );

    const byDate = new Map<string, TimeRecord[]>();
    userRecs.forEach((rec) => {
      const dateISO = toLocalDateISO(new Date(rec.timestamp));
      byDate.set(dateISO, [...(byDate.get(dateISO) || []), rec]);
    });

    const hireDateISO =
      u.hire_date && isValidDateString(u.hire_date) ? u.hire_date.slice(0, 10) : "";

    const approvedVacations = vacations.filter(
      (v) =>
        v.user_id === u.id &&
        (v.status === "aprovada" || v.status === "gozada")
    );
    const approvedLicenses = licenses.filter(
      (l) => l.user_id === u.id && l.status === "aprovada"
    );

    const pendingLeaveRequestsCount =
      vacations.filter(
        (v) =>
          v.user_id === u.id &&
          v.status === "pendente" &&
          doesRangeOverlapMonth(v.data_inicio, v.data_fim, monthStartISO, monthEndISO)
      ).length +
      licenses.filter(
        (l) =>
          l.user_id === u.id &&
          l.status === "pendente" &&
          doesRangeOverlapMonth(l.data_inicio, l.data_fim, monthStartISO, monthEndISO)
      ).length;

    const unjustifiedAbsenceDates: string[] = [];
    const lateOccurrences: PontoLateOccurrence[] = [];
    const pendingApprovalRecords: PontoPendingRecordItem[] = [];
    const incompletePunchDates: string[] = [];
    const preHirePunchDates: string[] = [];
    let unverifiedPhotoRecordsCount = 0;
    let totalLateMinutes = 0;
    let expectedBusinessDaysElapsed = 0;

    // 1. Checar registros pendentes de aprovação, foto não validada e batidas anteriores à admissão
    userRecs.forEach((rec) => {
      const d = new Date(rec.timestamp);
      const dateISO = toLocalDateISO(d);
      const dateLabel = formatDateISOToBR(dateISO);
      const timeStr = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

      if (rec.status === "pending") {
        pendingApprovalRecords.push({
          id: rec.id,
          dateLabel,
          time: timeStr,
          typeLabel: getPunchTypeLabel(rec.type),
          reason: "Marcação aguardando aprovação da liderança/RH"
        });
      }

      if (rec.capture_method === "camera" && rec.photo_verified === false) {
        unverifiedPhotoRecordsCount += 1;
        pendingApprovalRecords.push({
          id: `${rec.id}_photo`,
          dateLabel,
          time: timeStr,
          typeLabel: getPunchTypeLabel(rec.type),
          reason: "Registro de câmera pendente de validação fotográfica"
        });
      }

      if (hireDateISO && dateISO < hireDateISO) {
        if (!preHirePunchDates.includes(dateLabel)) {
          preHirePunchDates.push(dateLabel);
        }
      }
    });

    // 2. Percorrer cada dia do mês para cruzar dias úteis, faltas injustificadas, atrasos e batidas ímpares
    for (let day = 1; day <= daysInMonth; day++) {
      const currentDate = new Date(referenceYear, effectiveMonth - 1, day);
      const dateISO = toLocalDateISO(currentDate);
      const dateLabel = formatDateISOToBR(dateISO);
      const dayOfWeek = currentDate.getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const holiday = isFeriado(dateISO);
      const isNationalHoliday = holiday?.type === "nacional";
      const dayRecs = byDate.get(dateISO) || [];

      const isJustifiedByVacation = approvedVacations.some((v) =>
        isDateWithinRange(dateISO, v.data_inicio, v.data_fim)
      );
      const isJustifiedByLicense = approvedLicenses.some((l) =>
        isDateWithinRange(dateISO, l.data_inicio, l.data_fim)
      );
      const isBeforeHire = Boolean(hireDateISO && dateISO < hireDateISO);

      // Somente dias úteis já encerrados (anteriores a hoje) após a admissão entram na apuração de falta injustificada
      const isPastDay = dateISO < todayISO;
      const isPastOrToday = dateISO <= todayISO;

      if (
        !isWeekend &&
        !isNationalHoliday &&
        !isBeforeHire &&
        !isJustifiedByVacation &&
        !isJustifiedByLicense &&
        isPastDay
      ) {
        expectedBusinessDaysElapsed += 1;
        if (dayRecs.length === 0) {
          unjustifiedAbsenceDates.push(dateLabel);
        }
      }

      if (dayRecs.length > 0 && isPastOrToday) {
        // Batida incompleta / ímpar em dia já encerrado
        if (isPastDay && dayRecs.length % 2 !== 0) {
          incompletePunchDates.push(dateLabel);
        }

        // Avaliação de atraso na entrada em dia útil (desconsiderando feriados/fins de semana)
        if (!isWeekend && !isNationalHoliday) {
          const entradaRec =
            dayRecs.find((r) => r.type === "entrada") || dayRecs[0];
          if (entradaRec) {
            const entradaDate = new Date(entradaRec.timestamp);
            const clockInMinutes =
              entradaDate.getHours() * 60 + entradaDate.getMinutes();
            const delay = clockInMinutes - expectedStartMinutes;
            if (delay > toleranceMinutes) {
              totalLateMinutes += delay;
              lateOccurrences.push({
                dateISO,
                dateLabel,
                clockInTime: entradaDate.toLocaleTimeString("pt-BR", {
                  hour: "2-digit",
                  minute: "2-digit"
                }),
                delayMinutes: delay
              });
            }
          }
        }
      }
    }

    const effectiveThreshold =
      expectedBusinessDaysElapsed > 0 && expectedBusinessDaysElapsed < 10
        ? Math.min(2, recurringLatenessThreshold)
        : recurringLatenessThreshold;

    const isRecurringLateness =
      lateOccurrences.length >= effectiveThreshold || totalLateMinutes >= 60;

    const hasUnjustifiedAbsences = unjustifiedAbsenceDates.length > 0;
    const hasPendingRecords =
      pendingApprovalRecords.length > 0 ||
      incompletePunchDates.length > 0 ||
      preHirePunchDates.length > 0 ||
      pendingLeaveRequestsCount > 0;

    const reasons: string[] = [];
    if (hasUnjustifiedAbsences) {
      reasons.push(
        `${unjustifiedAbsenceDates.length} falta(s) injustificada(s) (${unjustifiedAbsenceDates.slice(0, 4).join(", ")}${unjustifiedAbsenceDates.length > 4 ? ` +${unjustifiedAbsenceDates.length - 4}` : ""})`
      );
    }
    if (isRecurringLateness) {
      reasons.push(
        `Atrasos recorrentes: ${lateOccurrences.length} ocorrência(s) totalizando ${totalLateMinutes} min`
      );
    }
    if (pendingApprovalRecords.length > 0) {
      reasons.push(`${pendingApprovalRecords.length} batida(s) pendente(s) de aprovação/validação`);
    }
    if (incompletePunchDates.length > 0) {
      reasons.push(
        `${incompletePunchDates.length} dia(s) com marcação incompleta/ímpar (${incompletePunchDates.slice(0, 4).join(", ")}${incompletePunchDates.length > 4 ? ` +${incompletePunchDates.length - 4}` : ""})`
      );
    }
    if (preHirePunchDates.length > 0) {
      reasons.push(
        `Ponto registrado antes da data de admissão (${preHirePunchDates.join(", ")})`
      );
    }
    if (pendingLeaveRequestsCount > 0) {
      reasons.push(
        `${pendingLeaveRequestsCount} solicitação(ões) de férias/licença pendente(s) no período`
      );
    }

    const hasInconsistencies = hasUnjustifiedAbsences || isRecurringLateness || hasPendingRecords;
    const severity: EmployeePontoCrossCheck["severity"] =
      hasPendingRecords || preHirePunchDates.length > 0 || unjustifiedAbsenceDates.length >= 3
        ? "critical"
        : hasInconsistencies
        ? "warning"
        : "ok";

    return {
      userId: u.id,
      userName: u.name,
      userEmail: u.email,
      department: u.department || "Não informado",
      hireDate: hireDateISO,
      workedDays: byDate.size,
      expectedBusinessDaysElapsed,
      unjustifiedAbsenceDates,
      lateOccurrences,
      totalLateMinutes,
      isRecurringLateness,
      pendingApprovalRecords,
      incompletePunchDates,
      preHirePunchDates,
      unverifiedPhotoRecordsCount,
      pendingLeaveRequestsCount,
      severity,
      hasUnjustifiedAbsences,
      hasPendingRecords,
      hasInconsistencies,
      reasons
    };
  });

  const employeesWithInconsistencies = employeeChecks.filter((c) => c.hasInconsistencies).length;
  const totalUnjustifiedAbsences = employeeChecks.reduce(
    (sum, c) => sum + c.unjustifiedAbsenceDates.length,
    0
  );
  const employeesWithUnjustifiedAbsences = employeeChecks.filter(
    (c) => c.hasUnjustifiedAbsences
  ).length;
  const totalRecurringLatenessEmployees = employeeChecks.filter(
    (c) => c.isRecurringLateness
  ).length;
  const totalLateOccurrences = employeeChecks.reduce(
    (sum, c) => sum + c.lateOccurrences.length,
    0
  );
  const totalIncompleteDays = employeeChecks.reduce(
    (sum, c) => sum + c.incompletePunchDates.length,
    0
  );
  const totalPreHirePunches = employeeChecks.reduce(
    (sum, c) => sum + c.preHirePunchDates.length,
    0
  );
  const totalPendingRecords = employeeChecks.reduce(
    (sum, c) =>
      sum +
      c.pendingApprovalRecords.length +
      c.incompletePunchDates.length +
      c.preHirePunchDates.length +
      c.pendingLeaveRequestsCount,
    0
  );
  const employeesWithPendingRecords = employeeChecks.filter(
    (c) => c.hasPendingRecords
  ).length;

  const hasInconsistencies =
    employeesWithInconsistencies > 0 || orphanAnomalies.length > 0;

  return {
    hasInconsistencies,
    referenceMonth,
    referenceYear,
    analyzedAt: new Date().toISOString(),
    totals: {
      employeesAnalyzed: activeMembers.length,
      employeesWithInconsistencies,
      totalUnjustifiedAbsences,
      employeesWithUnjustifiedAbsences,
      totalRecurringLatenessEmployees,
      totalLateOccurrences,
      totalPendingRecords,
      employeesWithPendingRecords,
      totalIncompleteDays,
      totalPreHirePunches,
      totalOrphanAnomalies: orphanAnomalies.length
    },
    employeeChecks,
    orphanAnomalies
  };
}

/**
 * Validação completa pré-emissão da Folha de Pagamento para colaboradores ativos.
 * Compartilhada entre Frontend e Backend (server.ts) para garantir regras idênticas.
 */
export function validateCompanyPayrollReadiness(params: {
  company?: Company | null;
  companyId: string;
  users: UserProfile[];
  timeRecords?: TimeRecord[];
  vacations?: VacationRequest[];
  licenses?: LicenseRequest[];
  referenceMonth: number;
  referenceYear: number;
  payslips?: Payslip[];
}): PayrollPreEmissionReport {
  const {
    company,
    companyId,
    users,
    timeRecords = [],
    vacations = [],
    licenses = [],
    referenceMonth,
    referenceYear,
    payslips
  } = params;

  const pontoCrossCheck = analyzePontoVsCadastro({
    companyId,
    users,
    timeRecords,
    referenceMonth,
    referenceYear,
    vacations,
    licenses
  });
  const pontoCheckByUserId = new Map(
    pontoCrossCheck.employeeChecks.map((c) => [c.userId, c])
  );

  const companyUsers = users.filter((u) => !companyId || u.company_id === companyId);
  const superAdminUsers = companyUsers.filter((u) => isSuperAdminRole(u.role));
  const inactiveUsers = companyUsers.filter((u) => !isSuperAdminRole(u.role) && u.active === false);
  const activeMembers = companyUsers.filter((u) => !isSuperAdminRole(u.role) && u.active !== false);

  const companyIssues: PayrollValidationIssue[] = [];
  const allErrors: PayrollValidationIssue[] = [];
  const allWarnings: PayrollValidationIssue[] = [];

  const pushCompanyIssue = (issue: PayrollValidationIssue) => {
    companyIssues.push(issue);
    if (issue.severity === "error") allErrors.push(issue);
    else allWarnings.push(issue);
  };

  // 1. Validações estruturais da empresa
  const cnpjDigits = String(company?.cnpj || "").replace(/\D/g, "");
  if (company && cnpjDigits.length !== 14) {
    pushCompanyIssue({
      id: "company_cnpj_invalid",
      code: "COMPANY_CNPJ_INVALID",
      field: "CNPJ da Empresa",
      severity: "error",
      message: `CNPJ da empresa "${company.name}" está ausente ou incompleto (${company.cnpj || "não informado"}). Configure os 14 dígitos antes da emissão.`
    });
  }

  if (activeMembers.length === 0) {
    pushCompanyIssue({
      id: "no_active_employees",
      code: "NO_ACTIVE_EMPLOYEES",
      field: "Quadro de Colaboradores",
      severity: "error",
      message:
        "Nenhum colaborador ativo elegível foi encontrado nesta empresa. Usuários Super Admin (suporte) e inativos não entram na folha."
    });
  }

  // Verificar colaboradores inativos com marcação de ponto na competência (incoerência operacional)
  if (referenceMonth !== 13 && timeRecords.length > 0) {
    inactiveUsers.forEach((inactiveUser) => {
      const hasRecordsInPeriod = timeRecords.some((rec) => {
        if (rec.user_id !== inactiveUser.id || !rec.timestamp) return false;
        const d = new Date(rec.timestamp);
        return (
          !Number.isNaN(d.getTime()) &&
          d.getFullYear() === referenceYear &&
          d.getMonth() + 1 === referenceMonth
        );
      });
      if (hasRecordsInPeriod) {
        pushCompanyIssue({
          id: `inactive_ponto_${inactiveUser.id}`,
          code: "INACTIVE_USER_HAS_PONTO",
          field: "Ponto de Inativo",
          severity: "warning",
          userId: inactiveUser.id,
          userName: inactiveUser.name,
          message: `O colaborador inativo "${inactiveUser.name}" possui registros de ponto em ${String(referenceMonth).padStart(2, "0")}/${referenceYear}. Verifique se há rescisão ou reativação pendente.`
        });
      }
    });
  }

  // Detectar duplicidades de CPF e PIS entre colaboradores ativos
  const cpfOwners = new Map<string, string[]>();
  const pisOwners = new Map<string, string[]>();
  activeMembers.forEach((u) => {
    const cleanCpf = String(u.cpf || "").replace(/\D/g, "");
    if (cleanCpf.length === 11) {
      cpfOwners.set(cleanCpf, [...(cpfOwners.get(cleanCpf) || []), u.name]);
    }
    const cleanPis = String(u.pis || "").replace(/\D/g, "");
    if (cleanPis.length === 11) {
      pisOwners.set(cleanPis, [...(pisOwners.get(cleanPis) || []), u.name]);
    }
  });

  const periodEndDate = getPeriodEndDate(referenceMonth, referenceYear);
  const payslipByUserId = new Map<string, Payslip>();
  if (Array.isArray(payslips)) {
    payslips.forEach((ps) => {
      payslipByUserId.set(ps.user_id, ps);
    });
  }

  // Verificar se existem holerites gerados para Super Admin ou colaboradores inativos
  if (Array.isArray(payslips) && payslips.length > 0) {
    const activeIds = new Set(activeMembers.map((u) => u.id));
    payslips.forEach((ps) => {
      if (!activeIds.has(ps.user_id)) {
        const matchedUser = companyUsers.find((u) => u.id === ps.user_id);
        const reasonText =
          matchedUser && isSuperAdminRole(matchedUser.role)
            ? "é um usuário Super Admin (suporte/plataforma)"
            : "está inativo ou não pertence mais ao quadro ativo da empresa";
        pushCompanyIssue({
          id: `ineligible_payslip_${ps.id}`,
          code: "NON_MEMBER_IN_PAYROLL",
          field: "Elegibilidade na Folha",
          severity: "error",
          userId: ps.user_id,
          userName: ps.employee_snapshot?.name || matchedUser?.name || "Usuário",
          message: `"${ps.employee_snapshot?.name || matchedUser?.name || "Usuário"}" consta nesta competência, mas ${reasonText}. Clique em "Recalcular Folha" para removê-lo.`
        });
      }
    });
  }

  // 2. Validação individual de cada colaborador ativo
  const employeeReports: EmployeePayrollValidationSummary[] = activeMembers.map((u) => {
    const empErrors: PayrollValidationIssue[] = [];
    const empWarnings: PayrollValidationIssue[] = [];
    const missingFields: string[] = [];

    const addIssue = (
      code: string,
      field: string,
      severity: PayrollIssueSeverity,
      message: string,
      missingLabel?: string
    ) => {
      const issue: PayrollValidationIssue = {
        id: `${code}_${u.id}`,
        code,
        field,
        severity,
        message,
        userId: u.id,
        userName: u.name
      };
      if (severity === "error") {
        empErrors.push(issue);
        allErrors.push(issue);
      } else {
        empWarnings.push(issue);
        allWarnings.push(issue);
      }
      if (missingLabel && !missingFields.includes(missingLabel)) {
        missingFields.push(missingLabel);
      }
    };

    const contractType = String(u.contract_type || "CLT").trim();
    const isEstagiario = contractType.toLowerCase().includes("estágio") || contractType.toLowerCase().includes("estagio");
    const isPJ = contractType.toLowerCase() === "pj";

    // Nome
    if (!u.name || u.name.trim().length < 3) {
      addIssue(
        "NAME_MISSING",
        "Nome Completo",
        "error",
        "Nome completo não informado ou inválido.",
        "Nome"
      );
    }

    // CPF
    const cleanCpf = String(u.cpf || "").replace(/\D/g, "");
    if (!cleanCpf) {
      addIssue(
        "CPF_MISSING",
        "CPF",
        "error",
        "CPF não informado no cadastro admissional/funcionário.",
        "CPF"
      );
    } else if (!isValidCPF(cleanCpf)) {
      addIssue(
        "CPF_INVALID",
        "CPF",
        "error",
        `CPF informado (${u.cpf}) possui formato ou dígitos verificadores inválidos (Módulo 11).`,
        "CPF válido"
      );
    } else if ((cpfOwners.get(cleanCpf)?.length || 0) > 1) {
      addIssue(
        "CPF_DUPLICATE",
        "CPF",
        "error",
        `CPF ${u.cpf} está duplicado entre os colaboradores ativos: ${cpfOwners.get(cleanCpf)?.join(", ")}.`,
        "CPF único"
      );
    }

    // PIS / PASEP (obrigatório para CLT / não-estagiário / não-PJ)
    const cleanPis = String(u.pis || "").replace(/\D/g, "");
    if (!isEstagiario && !isPJ) {
      if (!cleanPis) {
        addIssue(
          "PIS_MISSING",
          "PIS/PASEP",
          "error",
          "Número do PIS/PASEP não cadastrado (obrigatório para INSS, FGTS e eSocial S-1200).",
          "PIS/PASEP"
        );
      } else if (!isValidPIS(cleanPis)) {
        addIssue(
          "PIS_INVALID",
          "PIS/PASEP",
          "error",
          `PIS/PASEP informado (${u.pis}) possui dígito verificador inválido.`,
          "PIS válido"
        );
      } else if ((pisOwners.get(cleanPis)?.length || 0) > 1) {
        addIssue(
          "PIS_DUPLICATE",
          "PIS/PASEP",
          "error",
          `PIS/PASEP ${u.pis} está duplicado entre os colaboradores ativos: ${pisOwners.get(cleanPis)?.join(", ")}.`,
          "PIS único"
        );
      }
    }

    // Salário Base
    const salary = typeof u.base_salary === "number" ? u.base_salary : Number(u.base_salary || 0);
    if (!Number.isFinite(salary) || salary <= 0) {
      addIssue(
        "SALARY_MISSING",
        "Salário Base",
        "error",
        "Salário base não configurado ou igual a R$ 0,00.",
        "Salário Base"
      );
    } else if (
      !isEstagiario &&
      !isPJ &&
      (u.monthly_hours === undefined || u.monthly_hours === null || u.monthly_hours >= 200) &&
      salary < SALARIO_MINIMO_2025
    ) {
      addIssue(
        "SALARY_BELOW_MIN_WAGE",
        "Salário Base",
        "warning",
        `Salário base (R$ ${salary.toFixed(2)}) está abaixo do salário mínimo nacional vigente (R$ ${SALARIO_MINIMO_2025.toFixed(2)}) para jornada integral.`
      );
    }

    // Cargo
    if (!u.job_title || !u.job_title.trim()) {
      addIssue(
        "JOB_TITLE_MISSING",
        "Cargo",
        "error",
        "Cargo oficial não preenchido no cadastro do colaborador.",
        "Cargo"
      );
    }

    // Departamento
    if (!u.department || !u.department.trim()) {
      addIssue(
        "DEPARTMENT_MISSING",
        "Departamento",
        "warning",
        "Departamento / centro de custo não informado."
      );
    }

    // Jornada Mensal
    const monthlyHours =
      u.monthly_hours !== undefined && u.monthly_hours !== null
        ? Number(u.monthly_hours)
        : 220;
    if (!Number.isFinite(monthlyHours) || monthlyHours <= 0 || monthlyHours > 220) {
      addIssue(
        "MONTHLY_HOURS_INVALID",
        "Jornada Mensal",
        "error",
        `Jornada mensal (${u.monthly_hours}h) inconsistente. Informe um valor entre 1h e 220h.`,
        "Jornada Mensal"
      );
    }

    // Data de Admissão
    if (!u.hire_date || !isValidDateString(u.hire_date)) {
      addIssue(
        "HIRE_DATE_MISSING",
        "Data de Admissão",
        "error",
        "Data de admissão ausente ou inválida.",
        "Data de Admissão"
      );
    } else {
      const hireDate = new Date(
        u.hire_date.length === 10 ? `${u.hire_date}T00:00:00` : u.hire_date
      );
      if (hireDate > periodEndDate) {
        addIssue(
          "HIRE_DATE_AFTER_PERIOD",
          "Data de Admissão",
          "warning",
          `Data de admissão (${hireDate.toLocaleDateString("pt-BR")}) é posterior ao encerramento da competência ${String(referenceMonth).padStart(2, "0")}/${referenceYear}.`
        );
      }

      if (u.birth_date && isValidDateString(u.birth_date)) {
        const birthDate = new Date(
          u.birth_date.length === 10 ? `${u.birth_date}T00:00:00` : u.birth_date
        );
        if (birthDate >= hireDate) {
          addIssue(
            "BIRTH_DATE_INCONSISTENT",
            "Data de Nascimento",
            "error",
            "Inconsistência de datas: data de nascimento igual ou posterior à data de admissão.",
            "Data de Nascimento"
          );
        } else {
          const ageAtHire =
            (hireDate.getTime() - birthDate.getTime()) / (365.25 * 24 * 3600 * 1000);
          if (ageAtHire < 14) {
            addIssue(
              "BIRTH_DATE_UNDERAGE",
              "Data de Nascimento",
              "error",
              "Idade inferior a 14 anos na data de admissão (inconsistência trabalhista CLT/ECA).",
              "Data de Nascimento"
            );
          }
        }
      }
    }

    // Data de Nascimento (aviso se ausente)
    if (!u.birth_date || !isValidDateString(u.birth_date)) {
      addIssue(
        "BIRTH_DATE_MISSING",
        "Data de Nascimento",
        "warning",
        "Data de nascimento não informada (recomendado para eventos cadastrais S-2200)."
      );
    }

    // CBO
    if (!u.cbo || !u.cbo.trim()) {
      addIssue(
        "CBO_MISSING",
        "CBO",
        "warning",
        "Código CBO (Classificação Brasileira de Ocupações) não preenchido."
      );
    } else if (!isValidCBO(u.cbo)) {
      addIssue(
        "CBO_INVALID",
        "CBO",
        "error",
        `Código CBO informado (${u.cbo}) deve possuir exatamente 6 dígitos numéricos.`,
        "CBO válido"
      );
    }

    // Dados Bancários / PIX para pagamento
    const hasBankCode = Boolean(u.bank_code && u.bank_code.trim());
    const hasAgency = Boolean(u.bank_agency && u.bank_agency.trim());
    const hasAccount = Boolean(u.bank_account && u.bank_account.trim());
    const hasCompleteBank = hasBankCode && hasAgency && hasAccount;
    const hasPartialBank = (hasBankCode || hasAgency || hasAccount) && !hasCompleteBank;
    const hasPix = Boolean(u.pix_key && u.pix_key.trim());

    if (hasPartialBank) {
      addIssue(
        "BANK_DATA_PARTIAL",
        "Dados Bancários",
        "error",
        "Dados bancários preenchidos parcialmente. Informe Banco, Agência e Conta completos.",
        "Dados Bancários completos"
      );
    } else if (!hasCompleteBank && !hasPix) {
      addIssue(
        "PAYMENT_DATA_MISSING",
        "Dados Bancários / PIX",
        "error",
        "Sem conta bancária completa (Banco/Agência/Conta) nem chave PIX cadastrada para pagamento.",
        "Dados Bancários ou PIX"
      );
    }

    // Inconsistências de ponto na competência (cruzamento Ponto × Cadastro)
    const empPonto = pontoCheckByUserId.get(u.id);
    if (empPonto) {
      if (empPonto.unjustifiedAbsenceDates.length > 0) {
        addIssue(
          "PONTO_UNJUSTIFIED_ABSENCES",
          "Faltas Injustificadas",
          "warning",
          `${empPonto.unjustifiedAbsenceDates.length} dia(s) útil(eis) sem registro de ponto nem férias/licença aprovada: ${empPonto.unjustifiedAbsenceDates.slice(0, 5).join(", ")}${empPonto.unjustifiedAbsenceDates.length > 5 ? ` (+${empPonto.unjustifiedAbsenceDates.length - 5})` : ""}.`
        );
      }
      if (empPonto.isRecurringLateness) {
        addIssue(
          "PONTO_RECURRING_LATENESS",
          "Atrasos Recorrentes",
          "warning",
          `${empPonto.lateOccurrences.length} atraso(s) acima da tolerância CLT (10 min), somando ${empPonto.totalLateMinutes} minutos na competência.`
        );
      }
      if (empPonto.pendingApprovalRecords.length > 0) {
        addIssue(
          "PONTO_PENDING_APPROVAL",
          "Registros Pendentes",
          "warning",
          `${empPonto.pendingApprovalRecords.length} registro(s) de ponto aguardando aprovação ou validação fotográfica.`
        );
      }
      if (empPonto.incompletePunchDates.length > 0) {
        addIssue(
          "PONTO_INCOMPLETE_DAY",
          "Registros Pendentes",
          "warning",
          `Marcações de ponto ímpares/incompletas nos dias: ${empPonto.incompletePunchDates.slice(0, 5).join(", ")}${empPonto.incompletePunchDates.length > 5 ? ` (+${empPonto.incompletePunchDates.length - 5})` : ""}.`
        );
      }
      if (empPonto.preHirePunchDates.length > 0) {
        addIssue(
          "PONTO_BEFORE_HIRE_DATE",
          "Ponto × Admissão",
          "warning",
          `Existem batidas registradas antes da data de admissão cadastrada (${empPonto.preHirePunchDates.join(", ")}).`
        );
      }
    }

    // Validações dos holerites já processados (se enviados)
    if (Array.isArray(payslips)) {
      const ps = payslipByUserId.get(u.id);
      if (!ps) {
        addIssue(
          "MISSING_PAYSLIP_FOR_ACTIVE_USER",
          "Holerite da Competência",
          "error",
          "Colaborador ativo ainda não possui holerite processado nesta competência. Clique em 'Recalcular Folha'.",
          "Recálculo da Folha"
        );
      } else {
        const bruto = Number(ps.totals?.bruto ?? 0);
        const liquido = Number(ps.totals?.liquido ?? 0);
        if (bruto <= 0) {
          addIssue(
            "GROSS_SALARY_INVALID",
            "Cálculo Bruto",
            "error",
            `Holerite calculado com salário bruto inválido (R$ ${bruto.toFixed(2)}). Atualize o salário base e recalcule a folha.`
          );
        }
        if (liquido < 0) {
          addIssue(
            "NET_SALARY_NEGATIVE",
            "Salário Líquido",
            "error",
            `Holerite com salário líquido negativo (R$ ${liquido.toFixed(2)}), violando o Art. 462 da CLT.`
          );
        }
        if (ps.status === "contestado") {
          addIssue(
            "PAYSLIP_CONTESTED",
            "Contestação",
            "warning",
            `Holerite contestado pelo colaborador${ps.contestacao_motivo ? `: "${ps.contestacao_motivo}"` : "."}`
          );
        }
      }
    }

    const status: EmployeePayrollValidationSummary["status"] =
      empErrors.length > 0 ? "blocked" : empWarnings.length > 0 ? "warning" : "ready";

    return {
      userId: u.id,
      userName: u.name,
      userEmail: u.email,
      department: u.department || "Não informado",
      jobTitle: u.job_title,
      role: String(u.role),
      status,
      missingFields,
      errors: empErrors,
      warnings: empWarnings
    };
  });

  const employeesWithErrorsCount = employeeReports.filter((r) => r.status === "blocked").length;
  const employeesWithWarningsCount = employeeReports.filter((r) => r.status === "warning").length;
  const readyEmployeesCount = employeeReports.filter((r) => r.status === "ready").length;

  return {
    isValid: allErrors.length === 0,
    canEmit: allErrors.length === 0 && activeMembers.length > 0,
    referenceMonth,
    referenceYear,
    analyzedAt: new Date().toISOString(),
    summary: {
      totalCompanyUsers: companyUsers.length,
      activeEmployeesCount: activeMembers.length,
      readyEmployeesCount,
      employeesWithErrorsCount,
      employeesWithWarningsCount,
      excludedSuperAdminsCount: superAdminUsers.length,
      excludedInactiveCount: inactiveUsers.length,
      totalErrors: allErrors.length,
      totalWarnings: allWarnings.length
    },
    companyIssues,
    errors: allErrors,
    warnings: allWarnings,
    employeeReports,
    excludedSuperAdmins: superAdminUsers.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email
    })),
    excludedInactiveUsers: inactiveUsers.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email
    })),
    pontoCrossCheck
  };
}

/**
 * Converte o relatório de pré-emissão para o formato `alerts_json` salvo em `payroll_periods`.
 */
export function buildPayrollAlertsFromReport(report: PayrollPreEmissionReport): PayrollAlert[] {
  return [...report.errors, ...report.warnings].map((issue) => ({
    id: issue.id,
    code: issue.code,
    message: issue.userName ? `${issue.userName} (${issue.field}): ${issue.message}` : `${issue.field}: ${issue.message}`,
    severity: issue.severity,
    userId: issue.userId,
    userName: issue.userName
  }));
}
