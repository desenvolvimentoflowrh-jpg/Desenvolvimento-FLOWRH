import React, { useMemo, useState, useEffect } from "react";
import {
  FileDown,
  Printer,
  Calendar,
  Clock,
  CheckCircle2,
  AlertTriangle,
  User,
  Building2,
  ShieldCheck,
  RefreshCw,
  FileText
} from "lucide-react";
import { Modal } from "./Modal";
import { Company, PontoAuditLog, TimeRecord, UserProfile } from "../types";
import { canManagePontoFull } from "../utils/rbac";
import {
  buildMonthlyTimesheetData,
  downloadMonthlyTimesheetPDF,
  printMonthlyTimesheetPDF,
  formatMinutesToHHMM
} from "../utils/timesheetPdfGenerator";
import {
  getTimesheetEligibleEmployees,
  isSuperAdminRole
} from "../utils/payrollValidation";

interface ExportTimesheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserProfile;
  users?: UserProfile[];
  timeRecords: TimeRecord[];
  activeCompany?: Company;
  activeCompanyId: string;
  auditLogs?: PontoAuditLog[];
  defaultYear?: number;
  defaultMonth?: number; // 1..12
}

export const ExportTimesheetModal: React.FC<ExportTimesheetModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  users = [],
  timeRecords,
  activeCompany,
  activeCompanyId,
  auditLogs = [],
  defaultYear,
  defaultMonth
}) => {
  const now = new Date();
  const initialYear = defaultYear ?? now.getFullYear();
  const initialMonth = defaultMonth ?? now.getMonth() + 1;

  const [selectedMonthValue, setSelectedMonthValue] = useState(
    `${initialYear}-${String(initialMonth).padStart(2, "0")}`
  );
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(currentUser.id);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const isHRManager = canManagePontoFull(currentUser);

  // Colaboradores disponíveis respeitando isolamento multi-tenant (company_id), ativos e excluindo Super Admins
  const selectableEmployees = useMemo(() => {
    if (!isHRManager) {
      return isSuperAdminRole(currentUser.role) ? [] : [currentUser];
    }
    const eligible = getTimesheetEligibleEmployees(users, activeCompanyId, false);
    if (eligible.length > 0) return eligible;
    return isSuperAdminRole(currentUser.role) ? [] : [currentUser];
  }, [isHRManager, users, activeCompanyId, currentUser]);

  const excludedSuperAdminCount = useMemo(
    () =>
      users.filter(
        (u) => u.company_id === activeCompanyId && isSuperAdminRole(u.role)
      ).length,
    [users, activeCompanyId]
  );

  useEffect(() => {
    if (isOpen) {
      const y = defaultYear ?? new Date().getFullYear();
      const m = defaultMonth ?? new Date().getMonth() + 1;
      setSelectedMonthValue(`${y}-${String(m).padStart(2, "0")}`);
      const defaultEmp =
        selectableEmployees.find((u) => u.id === currentUser.id) ||
        selectableEmployees[0];
      setSelectedEmployeeId(defaultEmp?.id || "");
      setFeedback(null);
      setExporting(false);
    }
  }, [isOpen, defaultYear, defaultMonth, currentUser.id, selectableEmployees]);

  const targetEmployee = useMemo(() => {
    if (!isHRManager) {
      return isSuperAdminRole(currentUser.role) ? null : currentUser;
    }
    return (
      selectableEmployees.find((u) => u.id === selectedEmployeeId) ||
      selectableEmployees[0] ||
      null
    );
  }, [isHRManager, selectableEmployees, selectedEmployeeId, currentUser]);

  const [parsedYear, parsedMonth] = useMemo(() => {
    const parts = selectedMonthValue.split("-");
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (!Number.isNaN(y) && !Number.isNaN(m) && m >= 1 && m <= 12) {
      return [y, m];
    }
    const fallback = new Date();
    return [fallback.getFullYear(), fallback.getMonth() + 1];
  }, [selectedMonthValue]);

  const timesheetData = useMemo(
    () =>
      targetEmployee
        ? buildMonthlyTimesheetData({
            employee: targetEmployee,
            timeRecords,
            year: parsedYear,
            month: parsedMonth,
            company: activeCompany,
            auditLogs,
            expectedDailyMinutes: 480
          })
        : null,
    [targetEmployee, timeRecords, parsedYear, parsedMonth, activeCompany, auditLogs]
  );

  const setCurrentMonth = () => {
    const d = new Date();
    setSelectedMonthValue(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    setFeedback(null);
  };

  const setPreviousMonth = () => {
    const d = new Date();
    const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    setSelectedMonthValue(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`);
    setFeedback(null);
  };

  const handleDownload = () => {
    if (!timesheetData) return;
    setExporting(true);
    setFeedback(null);
    setTimeout(() => {
      const ok = downloadMonthlyTimesheetPDF(timesheetData);
      setExporting(false);
      if (ok) {
        setFeedback({
          type: "success",
          text: `Espelho de Ponto (${timesheetData.competencia}) exportado em PDF com sucesso!`
        });
      } else {
        setFeedback({
          type: "error",
          text: "Não foi possível iniciar o download do PDF. Tente novamente ou use a opção Imprimir."
        });
      }
    }, 150);
  };

  const handlePrint = () => {
    if (!timesheetData) return;
    setFeedback(null);
    const ok = printMonthlyTimesheetPDF(timesheetData);
    if (!ok) {
      setFeedback({
        type: "error",
        text: "Não foi possível abrir a janela de impressão. Utilize o botão Baixar PDF."
      });
    }
  };

  const summary = timesheetData?.summary;
  const hasPayrollWarnings = Boolean(summary && (summary.incompleteDays > 0 || summary.absentDays > 0));

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Exportar Espelho de Ponto Mensal (PDF)"
      maxWidth="max-w-xl"
    >
      <div className="space-y-5">
        {/* Banner explicativo para Folha de Pagamento */}
        <div className="bg-purple-50/80 dark:bg-purple-950/40 border border-purple-200/80 dark:border-purple-800/70 rounded-2xl p-3.5 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#8B5CF6] text-white flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
            <FileText className="w-4 h-4" />
          </div>
          <div className="text-xs text-purple-950 dark:text-purple-100 space-y-0.5">
            <div className="font-bold">Relatório Oficial para Departamento Pessoal / Folha</div>
            <p className="text-[11px] text-purple-800/85 dark:text-purple-200/80 leading-relaxed">
              Gera o cartão de ponto mensal completo em formato A4 (Portaria MTP nº 671/2021) com
              batidas diárias, feriados nacionais, horas extras (50% e 100%), banco de horas, protocolo
              digital e campos de assinatura.
            </p>
          </div>
        </div>

        {/* Filtros de Competência e Colaborador (RH) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#8B5CF6]" />
              Mês de Competência
            </label>
            <input
              type="month"
              value={selectedMonthValue}
              onChange={(e) => {
                setSelectedMonthValue(e.target.value);
                setFeedback(null);
              }}
              className="w-full text-xs font-bold border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/30"
            />
            <div className="flex items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={setCurrentMonth}
                className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-purple-100 dark:hover:bg-purple-900/50 text-slate-600 dark:text-slate-300 hover:text-purple-700 dark:hover:text-purple-300 transition cursor-pointer"
              >
                Este Mês
              </button>
              <button
                type="button"
                onClick={setPreviousMonth}
                className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-purple-100 dark:hover:bg-purple-900/50 text-slate-600 dark:text-slate-300 hover:text-purple-700 dark:hover:text-purple-300 transition cursor-pointer"
              >
                Mês Anterior (Fechamento)
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-[#8B5CF6]" />
              Colaborador
            </label>
            {isHRManager && selectableEmployees.length > 0 ? (
              <select
                value={targetEmployee?.id || ""}
                onChange={(e) => {
                  setSelectedEmployeeId(e.target.value);
                  setFeedback(null);
                }}
                className="w-full text-xs font-bold border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/30 cursor-pointer"
              >
                {selectableEmployees.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} {u.id === currentUser.id ? "(Você)" : `— ${u.department}`}
                  </option>
                ))}
              </select>
            ) : targetEmployee ? (
              <div className="w-full text-xs font-bold border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 truncate">
                {targetEmployee.name}
              </div>
            ) : (
              <div className="w-full text-xs font-semibold border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2.5 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200">
                Nenhum colaborador ativo disponível
              </div>
            )}
            <div className="text-[10px] text-slate-400 dark:text-slate-500 flex items-center gap-1 truncate pt-0.5">
              <Building2 className="w-3 h-3 shrink-0" />
              <span className="truncate">
                {timesheetData?.company.razaoSocial || activeCompany?.name || "Empresa"}
              </span>
            </div>
            {isHRManager && excludedSuperAdminCount > 0 && (
              <p className="text-[10px] text-slate-400 dark:text-slate-500 leading-snug">
                {excludedSuperAdminCount} Super Admin(s) de suporte excluído(s) da folha de ponto.
              </p>
            )}
          </div>
        </div>

        {/* Prévia dos Totalizadores da Competência */}
        {timesheetData && summary ? (
        <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wide flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#8B5CF6]" />
              Prévia da Apuração — {timesheetData.monthNameDisplay} / {timesheetData.year}
            </span>
            <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400">
              {timesheetData.periodStart} a {timesheetData.periodEnd}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-xl p-2.5">
              <span className="text-[9px] font-bold uppercase text-slate-400 block">Trabalhado</span>
              <span className="text-sm font-black font-mono text-slate-800 dark:text-slate-100">
                {formatMinutesToHHMM(summary.workedMinutesTotal)}
              </span>
              <span className="text-[9px] text-slate-400 block">
                {summary.workedDays} dia(s) com registro
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-xl p-2.5">
              <span className="text-[9px] font-bold uppercase text-slate-400 block">Previsto (Per.)</span>
              <span className="text-sm font-black font-mono text-slate-700 dark:text-slate-200">
                {formatMinutesToHHMM(summary.expectedMinutesElapsed)}
              </span>
              <span className="text-[9px] text-slate-400 block">
                {summary.workDaysElapsed}/{summary.workDaysInMonth} dias úteis
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-xl p-2.5">
              <span className="text-[9px] font-bold uppercase text-slate-400 block">Extras (50%/100%)</span>
              <span className="text-sm font-black font-mono text-emerald-600 dark:text-emerald-400">
                +{formatMinutesToHHMM(summary.overtime50Minutes + summary.overtime100Minutes)}
              </span>
              <span className="text-[9px] text-slate-400 block">
                100%: {formatMinutesToHHMM(summary.overtime100Minutes)}
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-xl p-2.5">
              <span className="text-[9px] font-bold uppercase text-slate-400 block">Saldo do Mês</span>
              <span
                className={`text-sm font-black font-mono ${
                  summary.netBalanceMinutes >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatMinutesToHHMM(summary.netBalanceMinutes, true)}
              </span>
              <span className="text-[9px] text-slate-400 block">
                Banco: {summary.accumulatedBankFormatted}
              </span>
            </div>
          </div>

          {hasPayrollWarnings && (
            <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/60 rounded-xl p-2.5 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Atenção antes do envio à Folha:</span>{" "}
                {summary.incompleteDays > 0 && (
                  <span>{summary.incompleteDays} dia(s) com marcação incompleta. </span>
                )}
                {summary.absentDays > 0 && (
                  <span>{summary.absentDays} dia(s) úteis sem registro de ponto.</span>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-200/70 dark:border-slate-700/60">
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Protocolo: <strong className="font-mono text-slate-600 dark:text-slate-300">{timesheetData.protocolHash}</strong>
            </span>
            <span>{summary.totalCalendarDays} dias no relatório</span>
          </div>
        </div>
        ) : (
          <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 text-xs text-amber-800 dark:text-amber-200">
            Não há colaboradores ativos vinculados a esta empresa para gerar folha de ponto. Usuários Super Admin possuem acesso exclusivo de suporte e não constam na folha.
          </div>
        )}

        {/* Mensagem de Feedback */}
        {feedback && (
          <div
            className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 border ${
              feedback.type === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
            }`}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Ações do Modal */}
        <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            Fechar
          </button>

          <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handlePrint}
              disabled={exporting || !timesheetData}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Imprimir
            </button>

            <button
              type="button"
              onClick={handleDownload}
              disabled={exporting || !timesheetData}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold bg-[#8B5CF6] hover:bg-purple-700 disabled:opacity-50 text-white shadow-md shadow-purple-500/20 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {exporting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Gerando PDF...
                </>
              ) : (
                <>
                  <FileDown className="w-4 h-4" />
                  Baixar Relatório Mensal (PDF)
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
