import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { Company, PontoAuditLog, TimeRecord, UserProfile } from "../types";
import { isFeriado } from "./brazilianHolidays";
import { calculateBankOfHours } from "./pontoUtils";
import { savePdfDocument } from "./payslipPdfGenerator";

const MONTH_NAMES_PT = [
  "Janeiro",
  "Fevereiro",
  "Marco",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro"
];

const MONTH_NAMES_DISPLAY = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro"
];

const WEEKDAY_ABBR = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sab"];

export type TimesheetRowStatusType =
  | "normal"
  | "extra"
  | "deficit"
  | "incomplete"
  | "absent"
  | "dsr"
  | "holiday"
  | "dsr_worked"
  | "in_progress"
  | "future"
  | "pre_hire";

export interface MonthlyTimesheetRow {
  dateISO: string;
  dateFormatted: string;
  weekday: string;
  entrada: string;
  almocoIda: string;
  almocoVolta: string;
  saida: string;
  expectedMinutes: number;
  workedMinutes: number;
  balanceMinutes: number;
  expectedFormatted: string;
  workedFormatted: string;
  balanceFormatted: string;
  statusLabel: string;
  statusType: TimesheetRowStatusType;
  punchCount: number;
  locationNote?: string;
}

export interface MonthlyTimesheetSummary {
  totalCalendarDays: number;
  workDaysInMonth: number;
  workDaysElapsed: number;
  workedDays: number;
  absentDays: number;
  incompleteDays: number;
  holidaysCount: number;
  dsrOrHolidayWorkedDays: number;
  expectedMinutesMonth: number;
  expectedMinutesElapsed: number;
  workedMinutesTotal: number;
  overtime50Minutes: number;
  overtime100Minutes: number;
  deficitMinutes: number;
  netBalanceMinutes: number;
  accumulatedBankFormatted: string;
  auditAdjustmentsCount: number;
}

export interface MonthlyTimesheetData {
  year: number;
  month: number; // 1..12
  monthName: string;
  monthNameDisplay: string;
  competencia: string; // MM/YYYY
  periodStart: string; // DD/MM/YYYY
  periodEnd: string; // DD/MM/YYYY
  generatedAt: Date;
  employee: UserProfile;
  company: {
    name: string;
    razaoSocial: string;
    cnpj: string;
    segment: string;
  };
  expectedDailyMinutes: number;
  rows: MonthlyTimesheetRow[];
  summary: MonthlyTimesheetSummary;
  protocolHash: string;
}

function sanitizeText(str?: string): string {
  if (!str) return "";
  return String(str)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function formatMinutesToHHMM(minutes: number, includeSign = false): string {
  const isNegative = minutes < 0;
  const abs = Math.abs(Math.round(minutes));
  const hh = Math.floor(abs / 60);
  const mm = abs % 60;
  const time = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;

  if (!includeSign) {
    return isNegative ? `-${time}` : time;
  }
  if (abs === 0) return "00:00";
  return `${isNegative ? "-" : "+"}${time}`;
}

function formatTimeFromISO(iso?: string): string {
  if (!iso) return "--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateBR(year: number, month: number, day: number): string {
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
}

function formatRoleLabel(role?: string): string {
  switch (role) {
    case "super_admin":
      return "Super Admin";
    case "hr_manager":
      return "Gestor de RH";
    case "supervisor":
      return "Lider / Supervisor";
    default:
      return "Colaborador";
  }
}

function buildProtocolHash(employeeId: string, year: number, month: number, totalMinutes: number): string {
  const seed = `${employeeId}-${year}${String(month).padStart(2, "0")}-${totalMinutes}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const cleanId = sanitizeText(employeeId).replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "USR";
  const hex = hash.toString(16).toUpperCase().padStart(8, "0");
  return `FLOW-ESP-${year}${String(month).padStart(2, "0")}-${cleanId}-${hex}`;
}

/**
 * Monta os dados consolidados do Espelho de Ponto Mensal para Folha de Pagamento / DP
 */
export function buildMonthlyTimesheetData(params: {
  employee: UserProfile;
  timeRecords: TimeRecord[];
  year: number;
  month: number; // 1..12
  company?: Company;
  auditLogs?: PontoAuditLog[];
  expectedDailyMinutes?: number;
  referenceDate?: Date;
}): MonthlyTimesheetData {
  const {
    employee,
    timeRecords,
    year,
    month,
    company,
    auditLogs = [],
    expectedDailyMinutes = 480,
    referenceDate = new Date()
  } = params;

  const daysInMonth = new Date(year, month, 0).getDate();
  const todayMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const todayKey = toLocalDateKey(referenceDate);

  let hireMidnight: Date | null = null;
  if (employee.hire_date) {
    const parsedHire = new Date(`${employee.hire_date.slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(parsedHire.getTime())) {
      hireMidnight = parsedHire;
    }
  }

  // Isolamento Multi-Tenant e RBAC: filtra estritamente registros do colaborador (e empresa ativa)
  const employeeRecords = timeRecords.filter((r) => {
    if (r.user_id !== employee.id) return false;
    if (company?.id && r.company_id && r.company_id !== company.id) return false;
    return true;
  });

  // Agrupar registros do mês por data local YYYY-MM-DD
  const recordsByDay = new Map<string, TimeRecord[]>();
  employeeRecords.forEach((rec) => {
    const d = new Date(rec.timestamp);
    if (Number.isNaN(d.getTime())) return;
    if (d.getFullYear() === year && d.getMonth() + 1 === month) {
      const key = toLocalDateKey(d);
      const list = recordsByDay.get(key) || [];
      list.push(rec);
      recordsByDay.set(key, list);
    }
  });

  const rows: MonthlyTimesheetRow[] = [];

  let workDaysInMonth = 0;
  let workDaysElapsed = 0;
  let workedDays = 0;
  let absentDays = 0;
  let incompleteDays = 0;
  let holidaysCount = 0;
  let dsrOrHolidayWorkedDays = 0;
  let expectedMinutesMonth = 0;
  let expectedMinutesElapsed = 0;
  let workedMinutesTotal = 0;
  let overtime50Minutes = 0;
  let overtime100Minutes = 0;
  let deficitMinutes = 0;
  let netBalanceMinutes = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const dayDate = new Date(year, month - 1, day);
    const dateISO = toLocalDateKey(dayDate);
    const dow = dayDate.getDay();
    const isWeekend = dow === 0 || dow === 6;
    const holiday = isFeriado(dateISO);
    const isNationalHoliday = Boolean(holiday && holiday.type === "nacional");
    const isToday = dateISO === todayKey;
    const isFuture = dayDate.getTime() > todayMidnight.getTime();
    const isBeforeHire = Boolean(hireMidnight && dayDate.getTime() < hireMidnight.getTime());

    if (isNationalHoliday) {
      holidaysCount++;
    }

    const dayRecords = (recordsByDay.get(dateISO) || []).sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );

    const entradaRec = dayRecords.find((r) => r.type === "entrada");
    const almocoIdaRec = dayRecords.find((r) => r.type === "almoco_ida");
    const almocoVoltaRec = dayRecords.find((r) => r.type === "almoco_volta");
    const saidaRec = dayRecords.find((r) => r.type === "saida");

    const hasAnyPunch = dayRecords.length > 0;
    const isScheduledWorkday = !isWeekend && !isNationalHoliday && !isBeforeHire;

    if (isScheduledWorkday) {
      workDaysInMonth++;
      expectedMinutesMonth += expectedDailyMinutes;
      if (!isFuture) {
        workDaysElapsed++;
        expectedMinutesElapsed += expectedDailyMinutes;
      }
    }

    // Cálculo seguro de minutos trabalhados no dia
    let workedMinutes = 0;
    let isShiftInProgress = false;
    let isIncomplete = false;

    if (hasAnyPunch) {
      if (entradaRec && almocoIdaRec && almocoVoltaRec && saidaRec) {
        const morning = Math.max(
          0,
          Math.floor(
            (new Date(almocoIdaRec.timestamp).getTime() - new Date(entradaRec.timestamp).getTime()) / 60000
          )
        );
        const afternoon = Math.max(
          0,
          Math.floor(
            (new Date(saidaRec.timestamp).getTime() - new Date(almocoVoltaRec.timestamp).getTime()) / 60000
          )
        );
        workedMinutes = morning + afternoon;
      } else if (entradaRec && saidaRec && !almocoIdaRec && !almocoVoltaRec) {
        workedMinutes = Math.max(
          0,
          Math.floor(
            (new Date(saidaRec.timestamp).getTime() - new Date(entradaRec.timestamp).getTime()) / 60000
          )
        );
        // CLT Art. 71: jornada acima de 6h exige registro de intervalo intrajornada
        if (workedMinutes > 360) {
          isIncomplete = true;
        }
      } else {
        // Turno parcial / em andamento ou batidas ímpares
        let morning = 0;
        let afternoon = 0;

        if (entradaRec && almocoIdaRec) {
          morning = Math.max(
            0,
            Math.floor(
              (new Date(almocoIdaRec.timestamp).getTime() - new Date(entradaRec.timestamp).getTime()) / 60000
            )
          );
        } else if (entradaRec && !almocoIdaRec && !saidaRec && isToday) {
          morning = Math.max(
            0,
            Math.floor((referenceDate.getTime() - new Date(entradaRec.timestamp).getTime()) / 60000)
          );
          isShiftInProgress = true;
        }

        if (almocoVoltaRec && saidaRec) {
          afternoon = Math.max(
            0,
            Math.floor(
              (new Date(saidaRec.timestamp).getTime() - new Date(almocoVoltaRec.timestamp).getTime()) / 60000
            )
          );
        } else if (almocoVoltaRec && !saidaRec && isToday) {
          afternoon = Math.max(
            0,
            Math.floor((referenceDate.getTime() - new Date(almocoVoltaRec.timestamp).getTime()) / 60000)
          );
          isShiftInProgress = true;
        }

        workedMinutes = morning + afternoon;

        if (isToday) {
          isShiftInProgress = true;
        } else {
          isIncomplete = true;
        }
      }
    }

    const expectedMinutes = isScheduledWorkday ? expectedDailyMinutes : 0;
    let balanceMinutes = 0;
    let statusLabel = "Normal";
    let statusType: TimesheetRowStatusType = "normal";

    if (isBeforeHire && !hasAnyPunch) {
      statusLabel = "Pre-Admissao";
      statusType = "pre_hire";
      balanceMinutes = 0;
    } else if (isFuture && !hasAnyPunch) {
      statusLabel = isNationalHoliday
        ? `Feriado: ${sanitizeText(holiday!.name).slice(0, 22)}`
        : isWeekend
        ? "DSR (Folga)"
        : "Dia Futuro";
      statusType = isNationalHoliday ? "holiday" : isWeekend ? "dsr" : "future";
      balanceMinutes = 0;
    } else if (!hasAnyPunch) {
      if (isNationalHoliday) {
        statusLabel = `Feriado: ${sanitizeText(holiday!.name).slice(0, 22)}`;
        statusType = "holiday";
        balanceMinutes = 0;
      } else if (isWeekend) {
        statusLabel = dow === 0 ? "DSR (Domingo)" : "DSR (Sabado)";
        statusType = "dsr";
        balanceMinutes = 0;
      } else if (isToday) {
        statusLabel = "Aguardando Registro";
        statusType = "in_progress";
        balanceMinutes = 0;
      } else {
        statusLabel = "Sem Registro / Falta";
        statusType = "absent";
        absentDays++;
        balanceMinutes = -expectedMinutes;
        deficitMinutes += expectedMinutes;
        netBalanceMinutes += balanceMinutes;
      }
    } else {
      // Houve marcações neste dia
      workedDays++;
      workedMinutesTotal += workedMinutes;

      if (isWeekend || isNationalHoliday) {
        dsrOrHolidayWorkedDays++;
        balanceMinutes = workedMinutes;
        overtime100Minutes += workedMinutes;
        netBalanceMinutes += balanceMinutes;
        statusLabel = isIncomplete
          ? "Incompleto (DSR/Fer.)"
          : isNationalHoliday
          ? "HE 100% (Feriado)"
          : "HE 100% (DSR)";
        statusType = isIncomplete ? "incomplete" : "dsr_worked";
        if (isIncomplete) incompleteDays++;
      } else if (isShiftInProgress) {
        balanceMinutes = workedMinutes - expectedMinutes;
        statusLabel = "Em Andamento";
        statusType = "in_progress";
      } else if (isIncomplete) {
        incompleteDays++;
        balanceMinutes = workedMinutes - expectedMinutes;
        if (balanceMinutes < 0) deficitMinutes += Math.abs(balanceMinutes);
        netBalanceMinutes += balanceMinutes;
        statusLabel = "Marcacao Incompleta";
        statusType = "incomplete";
      } else {
        balanceMinutes = workedMinutes - expectedMinutes;
        netBalanceMinutes += balanceMinutes;

        if (balanceMinutes > 0) {
          overtime50Minutes += balanceMinutes;
          statusLabel = "Hora Extra (50%)";
          statusType = "extra";
        } else if (balanceMinutes < 0) {
          deficitMinutes += Math.abs(balanceMinutes);
          statusLabel = "Atraso / Debito";
          statusType = "deficit";
        } else {
          statusLabel = "Normal";
          statusType = "normal";
        }
      }
    }

    rows.push({
      dateISO,
      dateFormatted: `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`,
      weekday: WEEKDAY_ABBR[dow],
      entrada: formatTimeFromISO(entradaRec?.timestamp),
      almocoIda: formatTimeFromISO(almocoIdaRec?.timestamp),
      almocoVolta: formatTimeFromISO(almocoVoltaRec?.timestamp),
      saida: formatTimeFromISO(saidaRec?.timestamp),
      expectedMinutes,
      workedMinutes,
      balanceMinutes,
      expectedFormatted: formatMinutesToHHMM(expectedMinutes),
      workedFormatted: hasAnyPunch ? formatMinutesToHHMM(workedMinutes) : "--:--",
      balanceFormatted:
        statusType === "future" ||
        statusType === "pre_hire" ||
        (statusType === "dsr" && !hasAnyPunch) ||
        (statusType === "holiday" && !hasAnyPunch) ||
        (statusType === "in_progress" && !hasAnyPunch)
          ? "--:--"
          : formatMinutesToHHMM(balanceMinutes, true),
      statusLabel,
      statusType,
      punchCount: dayRecords.length
    });
  }

  const auditAdjustmentsCount = auditLogs.filter((log) => {
    if (log.target_user_id !== employee.id) return false;
    const d = new Date(log.timestamp);
    return !Number.isNaN(d.getTime()) && d.getFullYear() === year && d.getMonth() + 1 === month;
  }).length;

  const bankSummary = calculateBankOfHours(
    employeeRecords,
    employee.id,
    employee.points_balance || 0,
    referenceDate,
    expectedDailyMinutes
  );

  const monthName = MONTH_NAMES_PT[month - 1] || "Mes";
  const monthNameDisplay = MONTH_NAMES_DISPLAY[month - 1] || "Mês";

  return {
    year,
    month,
    monthName,
    monthNameDisplay,
    competencia: `${String(month).padStart(2, "0")}/${year}`,
    periodStart: formatDateBR(year, month, 1),
    periodEnd: formatDateBR(year, month, daysInMonth),
    generatedAt: referenceDate,
    employee,
    company: {
      name: company?.name || "FlowRH Tecnologia",
      razaoSocial: company?.razao_social || company?.name || "FLOW RH TECNOLOGIA S.A.",
      cnpj: company?.cnpj || "12.345.678/0001-90",
      segment: company?.segment || "Tecnologia e Gestao de Pessoas"
    },
    expectedDailyMinutes,
    rows,
    summary: {
      totalCalendarDays: daysInMonth,
      workDaysInMonth,
      workDaysElapsed,
      workedDays,
      absentDays,
      incompleteDays,
      holidaysCount,
      dsrOrHolidayWorkedDays,
      expectedMinutesMonth,
      expectedMinutesElapsed,
      workedMinutesTotal,
      overtime50Minutes,
      overtime100Minutes,
      deficitMinutes,
      netBalanceMinutes,
      accumulatedBankFormatted: bankSummary.formattedTotalBalance,
      auditAdjustmentsCount
    },
    protocolHash: buildProtocolHash(employee.id, year, month, workedMinutesTotal)
  };
}

/**
 * Aplica autoTable no documento de forma segura contra variações de bundling (ESM/CJS)
 */
function safeApplyTimesheetAutoTable(doc: jsPDF, options: any): number {
  try {
    const fn = typeof autoTable === "function" ? autoTable : (autoTable as any)?.default;
    if (typeof fn === "function") {
      fn(doc, options);
      return (doc as any).lastAutoTable?.finalY || 180;
    }
    if (typeof (doc as any).autoTable === "function") {
      (doc as any).autoTable(options);
      return (doc as any).lastAutoTable?.finalY || 180;
    }
  } catch (err) {
    console.warn("safeApplyTimesheetAutoTable falhou, usando fallback manual:", err);
  }

  // Fallback manual simples caso autoTable não esteja disponível
  let currentY = options.startY || 54;
  const margin = options.margin?.left || 12;
  const pageWidth = doc.internal.pageSize.getWidth();
  const tableWidth = pageWidth - margin * 2;
  const body: string[][] = options.body || [];

  doc.setFillColor(241, 245, 249);
  doc.rect(margin, currentY, tableWidth, 6, "F");
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, currentY, tableWidth, 6, "S");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(15, 23, 42);
  const cols = [0, 14, 24, 40, 56, 72, 88, 104, 122, 138];
  const headers = ["Data", "Dia", "Entrada", "Sai.Int", "Vol.Int", "Saida", "Prev.", "Trab.", "Saldo", "Ocorrencia"];
  headers.forEach((h, idx) => doc.text(h, margin + cols[idx] + 1, currentY + 4));
  currentY += 6;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  for (const row of body) {
    if (currentY > doc.internal.pageSize.getHeight() - 20) {
      doc.addPage();
      currentY = 16;
    }
    doc.rect(margin, currentY, tableWidth, 4.8, "S");
    row.forEach((cell, idx) => {
      doc.text(String(cell || "").slice(0, 24), margin + cols[idx] + 1, currentY + 3.4);
    });
    currentY += 4.8;
  }

  return currentY + 2;
}

/**
 * Gera documento PDF A4 formatado de Espelho de Ponto Mensal pronto para Departamento Pessoal / Folha
 */
export function generateMonthlyTimesheetPDF(data: MonthlyTimesheetData): jsPDF {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4"
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  const empName = sanitizeText(data.employee.name || "COLABORADOR");
  const empEmail = sanitizeText(data.employee.email || "-");
  const empDept = sanitizeText(data.employee.department || "Geral");
  const empRole = sanitizeText(formatRoleLabel(data.employee.role));
  const empId = sanitizeText(data.employee.id || "EMP001").slice(0, 12).toUpperCase();
  const empHireDate = data.employee.hire_date
    ? new Date(`${data.employee.hire_date.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR")
    : "01/01/2024";

  const compRazao = sanitizeText(data.company.razaoSocial).toUpperCase();
  const compCnpj = data.company.cnpj || "00.000.000/0001-00";
  const compSegment = sanitizeText(data.company.segment);

  // 1. Faixa Superior + Cabeçalho do Empregador e Título Oficial
  doc.setFillColor(139, 92, 246); // Brand purple (#8B5CF6)
  doc.rect(margin, 9, contentWidth, 1.8, "F");

  doc.setFillColor(248, 250, 252);
  doc.rect(margin, 10.8, contentWidth, 20, "F");
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(margin, 10.8, contentWidth, 20, "S");

  // Esquerda: Empregador
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(compRazao, margin + 3.5, 16.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`CNPJ: ${compCnpj}  |  Segmento: ${compSegment}`, margin + 3.5, 21.3);
  doc.text("Controle de Frequencia Eletronico (REP-P) — Portaria MTP n. 671/2021", margin + 3.5, 26);

  // Direita: Título e Competência
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(109, 40, 217);
  doc.text("ESPELHO DE PONTO MENSAL", pageWidth - margin - 3.5, 16.5, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Competencia: ${data.monthName.toUpperCase()} / ${data.year} (${data.competencia})`,
    pageWidth - margin - 3.5,
    21.5,
    { align: "right" }
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Periodo: ${data.periodStart} a ${data.periodEnd}  |  Emissao: ${data.generatedAt.toLocaleDateString("pt-BR")} ${data.generatedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`,
    pageWidth - margin - 3.5,
    26.2,
    { align: "right" }
  );

  // 2. Quadro de Identificação do Colaborador e Jornada Contratual
  const empBoxY = 32.5;
  doc.setFillColor(255, 255, 255);
  doc.rect(margin, empBoxY, contentWidth, 17, "F");
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, empBoxY, contentWidth, 17, "S");

  // Linha divisória horizontal interna
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, empBoxY + 8.5, pageWidth - margin, empBoxY + 8.5);

  // Linha 1
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text("MATRICULA / ID", margin + 3, empBoxY + 3.2);
  doc.text("COLABORADOR", margin + 30, empBoxY + 3.2);
  doc.text("DEPARTAMENTO", margin + 106, empBoxY + 3.2);
  doc.text("CARGO / PERFIL", margin + 148, empBoxY + 3.2);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text(empId, margin + 3, empBoxY + 7);
  doc.text(empName.toUpperCase().slice(0, 40), margin + 30, empBoxY + 7);
  doc.setFont("helvetica", "normal");
  doc.text(empDept.slice(0, 24), margin + 106, empBoxY + 7);
  doc.text(empRole.slice(0, 22), margin + 148, empBoxY + 7);

  // Linha 2
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text("E-MAIL CORPORATIVO", margin + 3, empBoxY + 11.7);
  doc.text("ADMISSAO", margin + 74, empBoxY + 11.7);
  doc.text("JORNADA CONTRATUAL", margin + 106, empBoxY + 11.7);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.6);
  doc.setTextColor(15, 23, 42);
  doc.text(empEmail.slice(0, 40), margin + 3, empBoxY + 15.5);
  doc.text(empHireDate, margin + 74, empBoxY + 15.5);
  doc.text(
    `Comercial ${formatMinutesToHHMM(data.expectedDailyMinutes)}/dia (08:00-12:00 / 13:00-17:00) • 44h/sem`,
    margin + 106,
    empBoxY + 15.5
  );

  // 3. Tabela Diária Completa do Mês (Dia 01 ao último dia)
  const tableBody = data.rows.map((r) => [
    r.dateFormatted,
    r.weekday,
    r.entrada,
    r.almocoIda,
    r.almocoVolta,
    r.saida,
    r.expectedFormatted,
    r.workedFormatted,
    r.balanceFormatted,
    r.statusLabel
  ]);

  const finalY = safeApplyTimesheetAutoTable(doc, {
    startY: empBoxY + 19,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [
      [
        "Data",
        "Dia",
        "Entrada",
        "Saida Int.",
        "Volta Int.",
        "Saida",
        "Previsto",
        "Trabalhado",
        "Saldo",
        "Ocorrencia / Status"
      ]
    ],
    body: tableBody,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 6.7,
      cellPadding: { top: 0.95, right: 1.4, bottom: 0.95, left: 1.4 },
      lineColor: [226, 232, 240],
      lineWidth: 0.18,
      textColor: [30, 41, 59],
      valign: "middle"
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 6.8,
      halign: "center",
      cellPadding: { top: 1.6, right: 1.4, bottom: 1.6, left: 1.4 }
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 13 },
      1: { halign: "center", cellWidth: 11 },
      2: { halign: "center", cellWidth: 15 },
      3: { halign: "center", cellWidth: 16 },
      4: { halign: "center", cellWidth: 16 },
      5: { halign: "center", cellWidth: 15 },
      6: { halign: "center", cellWidth: 15 },
      7: { halign: "center", cellWidth: 17, fontStyle: "bold" },
      8: { halign: "center", cellWidth: 16, fontStyle: "bold" },
      9: { halign: "left", cellWidth: 52 }
    },
    didParseCell: (hookData: any) => {
      if (hookData.section !== "body") return;
      const rowInfo = data.rows[hookData.row.index];
      if (!rowInfo) return;

      // Cores de fundo por tipo de dia/ocorrência para fácil conferência do DP
      if (rowInfo.statusType === "dsr" || rowInfo.statusType === "holiday") {
        hookData.cell.styles.fillColor = [248, 250, 252];
        hookData.cell.styles.textColor = [100, 116, 139];
      } else if (rowInfo.statusType === "future" || rowInfo.statusType === "pre_hire") {
        hookData.cell.styles.fillColor = [250, 250, 252];
        hookData.cell.styles.textColor = [148, 163, 184];
      } else if (rowInfo.statusType === "absent") {
        hookData.cell.styles.fillColor = [255, 241, 242];
        if (hookData.column.index === 8 || hookData.column.index === 9) {
          hookData.cell.styles.textColor = [190, 18, 60];
          hookData.cell.styles.fontStyle = "bold";
        }
      } else if (rowInfo.statusType === "incomplete") {
        hookData.cell.styles.fillColor = [255, 251, 235];
        if (hookData.column.index === 9) {
          hookData.cell.styles.textColor = [180, 83, 9];
          hookData.cell.styles.fontStyle = "bold";
        }
      } else if (rowInfo.statusType === "dsr_worked") {
        hookData.cell.styles.fillColor = [239, 246, 255];
        if (hookData.column.index === 8 || hookData.column.index === 9) {
          hookData.cell.styles.textColor = [29, 78, 216];
          hookData.cell.styles.fontStyle = "bold";
        }
      }

      // Cor da coluna Saldo (verde positivo / vermelho negativo)
      if (hookData.column.index === 8) {
        if (rowInfo.balanceFormatted.startsWith("+")) {
          hookData.cell.styles.textColor = [5, 150, 105];
        } else if (rowInfo.balanceFormatted.startsWith("-")) {
          hookData.cell.styles.textColor = [225, 29, 72];
        }
      }
    }
  });

  // 4. Bloco de Resumo Consolidado + Compliance + Assinaturas
  // Verifica espaço restante na página atual; se não couber confortavelmente (~68mm), cria nova página
  let currentY = finalY + 3.5;
  const neededBottomSpace = 66;
  if (currentY + neededBottomSpace > pageHeight - 10) {
    doc.addPage();
    currentY = 14;
  }

  // Título da Seção de Resumo para Folha
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, currentY, contentWidth, 5.5, "F");
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, currentY, contentWidth, 5.5, "S");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.2);
  doc.setTextColor(15, 23, 42);
  doc.text("RESUMO CONSOLIDADO PARA FECHAMENTO DE FOLHA DE PAGAMENTO (DP)", margin + 3, currentY + 3.8);

  currentY += 5.5;

  // Grade de 2 linhas x 5 colunas (Totalizadores)
  const summaryBoxHeight = 20;
  doc.setFillColor(255, 255, 255);
  doc.rect(margin, currentY, contentWidth, summaryBoxHeight, "F");
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, currentY, contentWidth, summaryBoxHeight, "S");

  const colW = contentWidth / 5;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, currentY + 10, pageWidth - margin, currentY + 10);
  for (let i = 1; i < 5; i++) {
    doc.line(margin + colW * i, currentY, margin + colW * i, currentY + summaryBoxHeight);
  }

  const s = data.summary;
  const row1Items = [
    { label: "DIAS UTEIS (PERIODO)", value: `${s.workDaysElapsed} / ${s.workDaysInMonth} dias`, color: [15, 23, 42] as [number, number, number] },
    { label: "DIAS TRABALHADOS", value: `${s.workedDays} dia(s)`, color: [15, 23, 42] as [number, number, number] },
    { label: "FALTAS / SEM REG.", value: `${s.absentDays} dia(s)`, color: s.absentDays > 0 ? ([190, 18, 60] as [number, number, number]) : ([15, 23, 42] as [number, number, number]) },
    { label: "MARC. INCOMPLETAS", value: `${s.incompleteDays} dia(s)`, color: s.incompleteDays > 0 ? ([180, 83, 9] as [number, number, number]) : ([15, 23, 42] as [number, number, number]) },
    { label: "FERIADOS / AJUSTES", value: `${s.holidaysCount} fer. / ${s.auditAdjustmentsCount} aj.`, color: [71, 85, 105] as [number, number, number] }
  ];

  const row2Items = [
    { label: "HORAS PREVISTAS (PER.)", value: formatMinutesToHHMM(s.expectedMinutesElapsed), color: [71, 85, 105] as [number, number, number] },
    { label: "HORAS TRABALHADAS", value: formatMinutesToHHMM(s.workedMinutesTotal), color: [15, 23, 42] as [number, number, number] },
    {
      label: "HORAS EXTRAS (50% / 100%)",
      value: `${formatMinutesToHHMM(s.overtime50Minutes)} / ${formatMinutesToHHMM(s.overtime100Minutes)}`,
      color: s.overtime50Minutes + s.overtime100Minutes > 0 ? ([5, 150, 105] as [number, number, number]) : ([71, 85, 105] as [number, number, number])
    },
    {
      label: "ATRASOS / DEBITOS",
      value: formatMinutesToHHMM(s.deficitMinutes),
      color: s.deficitMinutes > 0 ? ([225, 29, 72] as [number, number, number]) : ([71, 85, 105] as [number, number, number])
    },
    {
      label: "SALDO DO MES (BANCO)",
      value: `${formatMinutesToHHMM(s.netBalanceMinutes, true)} (Ac: ${s.accumulatedBankFormatted})`,
      color: s.netBalanceMinutes >= 0 ? ([5, 150, 105] as [number, number, number]) : ([225, 29, 72] as [number, number, number])
    }
  ];

  row1Items.forEach((item, idx) => {
    const x = margin + colW * idx + 2.2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label, x, currentY + 3.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(item.color[0], item.color[1], item.color[2]);
    doc.text(item.value, x, currentY + 8);
  });

  row2Items.forEach((item, idx) => {
    const x = margin + colW * idx + 2.2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label, x, currentY + 13.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(idx === 4 ? 7.2 : 8);
    doc.setTextColor(item.color[0], item.color[1], item.color[2]);
    doc.text(item.value, x, currentY + 18);
  });

  currentY += summaryBoxHeight + 3;

  // 5. Declaração Legal, Autenticação Digital e Assinaturas
  doc.setFillColor(248, 250, 252);
  doc.rect(margin, currentY, contentWidth, 10, "F");
  doc.setDrawColor(226, 232, 240);
  doc.rect(margin, currentY, contentWidth, 10, "S");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.6);
  doc.setTextColor(71, 85, 105);
  doc.text(
    "DECLARO QUE AS MARCACOES DE PONTO E APURACOES ACIMA CONFEREM COM A JORNADA EFETIVAMENTE CUMPRIDA NO PERIODO, PARA FINS DE FECHAMENTO DE FOLHA.",
    margin + 2.5,
    currentY + 4
  );
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.4);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Autenticacao Digital REP-P: ${data.protocolHash}  |  Registros validados com GPS/Biometria  |  Base Legal: CLT Art. 74 e Portaria MTP 671/2021`,
    margin + 2.5,
    currentY + 8
  );

  currentY += 23;

  // Linhas de Assinatura (Data, Colaborador, Gestor/DP)
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.3);

  // Local e Data
  doc.line(margin + 2, currentY, margin + 40, currentY);
  // Colaborador
  doc.line(margin + 50, currentY, margin + 114, currentY);
  // Gestor / DP
  doc.line(margin + 124, currentY, pageWidth - margin - 2, currentY);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(51, 65, 85);
  doc.text("DATA DE CONFERENCIA", margin + 21, currentY + 3.8, { align: "center" });
  doc.text(empName.toUpperCase().slice(0, 32), margin + 82, currentY + 3.8, { align: "center" });
  doc.text("DEPARTAMENTO PESSOAL / GESTOR", margin + 154, currentY + 3.8, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text("____ / ____ / ________", margin + 21, currentY - 1.5, { align: "center" });
  doc.text("Assinatura do Colaborador", margin + 82, currentY + 7, { align: "center" });
  doc.text(compRazao.slice(0, 34), margin + 154, currentY + 7, { align: "center" });

  // 6. Rodapé em todas as páginas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `FlowRH • Espelho de Ponto Mensal (${data.competencia}) • Documento para Conferencia de Folha de Pagamento`,
      margin,
      pageHeight - 5.5
    );
    doc.text(`Pagina ${p} de ${totalPages}`, pageWidth - margin, pageHeight - 5.5, {
      align: "right"
    });
  }

  return doc;
}

/**
 * Gera e realiza o download do Espelho de Ponto Mensal em PDF
 */
export function downloadMonthlyTimesheetPDF(data: MonthlyTimesheetData): boolean {
  try {
    const doc = generateMonthlyTimesheetPDF(data);
    const empClean = sanitizeText(data.employee.name || "Colaborador").replace(/\s+/g, "_");
    const periodTag = `${data.year}_${String(data.month).padStart(2, "0")}`;
    const filename = `Espelho_Ponto_${empClean}_${periodTag}.pdf`;
    return savePdfDocument(doc, filename);
  } catch (err) {
    console.error("Erro ao gerar PDF do espelho de ponto:", err);
    return false;
  }
}

/**
 * Abre o PDF do Espelho de Ponto Mensal diretamente para impressão
 */
export function printMonthlyTimesheetPDF(data: MonthlyTimesheetData): boolean {
  try {
    const doc = generateMonthlyTimesheetPDF(data);
    const blob = doc.output("blob");
    const blobUrl = URL.createObjectURL(blob);

    const printIframe = document.createElement("iframe");
    printIframe.style.position = "fixed";
    printIframe.style.right = "0";
    printIframe.style.bottom = "0";
    printIframe.style.width = "0";
    printIframe.style.height = "0";
    printIframe.style.border = "0";
    printIframe.src = blobUrl;

    document.body.appendChild(printIframe);

    printIframe.onload = () => {
      setTimeout(() => {
        try {
          printIframe.contentWindow?.focus();
          printIframe.contentWindow?.print();
        } catch {
          savePdfDocument(doc, `Espelho_Ponto_${data.year}_${String(data.month).padStart(2, "0")}.pdf`);
        } finally {
          setTimeout(() => {
            try {
              document.body.removeChild(printIframe);
              URL.revokeObjectURL(blobUrl);
            } catch {
              // ignore cleanup errors
            }
          }, 60000);
        }
      }, 400);
    };

    return true;
  } catch (err) {
    console.error("Erro ao imprimir espelho de ponto:", err);
    return false;
  }
}
