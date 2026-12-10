import React, { useState } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Users,
  UserCheck,
  UserX,
  Edit3,
  ClipboardCheck,
  ChevronDown,
  ChevronUp,
  Info
} from "lucide-react";
import { UserProfile } from "../../types";
import { PayrollPreEmissionReport } from "../../utils/payrollValidation";

interface PayrollPreEmissionPanelProps {
  report: PayrollPreEmissionReport;
  allUsers: UserProfile[];
  onEditEmployee?: (user: UserProfile) => void;
  onOpenOnboarding?: (user: UserProfile) => void;
  compact?: boolean;
}

export const PayrollPreEmissionPanel: React.FC<PayrollPreEmissionPanelProps> = ({
  report,
  allUsers,
  onEditEmployee,
  onOpenOnboarding,
  compact = false
}) => {
  const [showOnlyIssues, setShowOnlyIssues] = useState(true);
  const [expanded, setExpanded] = useState(!report.canEmit || report.summary.totalWarnings > 0);

  const { summary } = report;
  const hasBlockingErrors = !report.canEmit;
  const hasWarnings = summary.totalWarnings > 0;

  const displayedEmployees = showOnlyIssues
    ? report.employeeReports.filter((emp) => emp.status !== "ready")
    : report.employeeReports;

  const findUserById = (userId: string) => allUsers.find((u) => u.id === userId);

  return (
    <div
      className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${
        hasBlockingErrors
          ? "border-rose-200"
          : hasWarnings
          ? "border-amber-200"
          : "border-emerald-200"
      }`}
    >
      {/* Cabeçalho do Validador Pré-Emissão */}
      <div
        className={`p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          hasBlockingErrors
            ? "bg-rose-50/70"
            : hasWarnings
            ? "bg-amber-50/70"
            : "bg-emerald-50/60"
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
              hasBlockingErrors
                ? "bg-rose-100 text-rose-700"
                : hasWarnings
                ? "bg-amber-100 text-amber-700"
                : "bg-emerald-100 text-emerald-700"
            }`}
          >
            {hasBlockingErrors ? (
              <ShieldAlert className="w-5 h-5" />
            ) : hasWarnings ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <ShieldCheck className="w-5 h-5" />
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-black text-slate-900">
                Auditoria Pré-Emissão — Colaboradores Ativos (
                {String(report.referenceMonth).padStart(2, "0")}/{report.referenceYear})
              </h3>
              {hasBlockingErrors ? (
                <span className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-rose-600 text-white uppercase">
                  Emissão Bloqueada ({summary.totalErrors} pendência
                  {summary.totalErrors === 1 ? "" : "s"})
                </span>
              ) : hasWarnings ? (
                <span className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-amber-500 text-white uppercase">
                  Apta com {summary.totalWarnings} alerta(s)
                </span>
              ) : (
                <span className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-emerald-600 text-white uppercase">
                  100% Apta para Emissão
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 mt-1">
              {hasBlockingErrors
                ? "Foram detectadas inconsistências ou dados obrigatórios ausentes nos colaboradores ativos. Regularize antes de fechar/emitir a folha."
                : hasWarnings
                ? "Todos os dados obrigatórios dos colaboradores ativos estão preenchidos, mas existem alertas cadastrais ou de ponto para conferência."
                : "Todos os colaboradores ativos possuem CPF, PIS, salário base, cargo e dados de pagamento validados para emissão."}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="self-start md:self-center text-xs font-bold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5 cursor-pointer shrink-0 shadow-2xs"
        >
          <span>{expanded ? "Ocultar detalhes" : "Ver diagnóstico completo"}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Faixa de Resumo Quantitativo */}
      <div className="px-5 py-3.5 bg-white border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#0043FF]" />
            <span className="text-slate-500">Ativos na folha:</span>
            <strong className="text-slate-900">{summary.activeEmployeesCount}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span className="text-slate-500">Aptos:</span>
            <strong className="text-emerald-700">{summary.readyEmployeesCount}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <UserX className="w-3.5 h-3.5 text-rose-600" />
            <span className="text-slate-500">Bloqueados:</span>
            <strong className="text-rose-700">{summary.employeesWithErrorsCount}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            <span className="text-slate-500">Alertas:</span>
            <strong className="text-amber-700">{summary.totalWarnings}</strong>
          </div>
        </div>

        {(summary.excludedSuperAdminsCount > 0 || summary.excludedInactiveCount > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {summary.excludedSuperAdminsCount > 0 && (
              <span>
                <strong>{summary.excludedSuperAdminsCount}</strong> Super Admin(s) de suporte
                excluído(s) automaticamente
              </span>
            )}
            {summary.excludedSuperAdminsCount > 0 && summary.excludedInactiveCount > 0 && (
              <span>•</span>
            )}
            {summary.excludedInactiveCount > 0 && (
              <span>
                <strong>{summary.excludedInactiveCount}</strong> inativo(s) ignorado(s)
              </span>
            )}
          </div>
        )}
      </div>

      {/* Corpo Detalhado */}
      {expanded && (
        <div className="p-5 pt-3 border-t border-slate-100 space-y-4">
          {/* Inconsistências de nível empresa */}
          {report.companyIssues.length > 0 && (
            <div className="space-y-2">
              {report.companyIssues.map((issue) => (
                <div
                  key={issue.id}
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                    issue.severity === "error"
                      ? "bg-rose-50 border-rose-200 text-rose-900"
                      : "bg-amber-50 border-amber-200 text-amber-900"
                  }`}
                >
                  {issue.severity === "error" ? (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-black">{issue.field}: </span>
                    <span>{issue.message}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Filtro rápido da lista de colaboradores */}
          {report.employeeReports.length > 0 && !compact && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Diagnóstico por Colaborador Ativo ({displayedEmployees.length}/
                {report.employeeReports.length})
              </span>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setShowOnlyIssues(true)}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    showOnlyIssues
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Somente com Pendências (
                  {summary.employeesWithErrorsCount + summary.employeesWithWarningsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setShowOnlyIssues(false)}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    !showOnlyIssues
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  Todos Ativos ({report.employeeReports.length})
                </button>
              </div>
            </div>
          )}

          {/* Lista por colaborador */}
          {displayedEmployees.length === 0 ? (
            <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {report.employeeReports.length === 0
                  ? "Nenhum colaborador ativo listado."
                  : "Nenhuma pendência ou inconsistência encontrada nos colaboradores ativos!"}
              </span>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {displayedEmployees.map((emp) => {
                const userObj = findUserById(emp.userId);
                return (
                  <div
                    key={emp.userId}
                    className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                      emp.status === "blocked"
                        ? "bg-rose-50/40 border-rose-200"
                        : emp.status === "warning"
                        ? "bg-amber-50/40 border-amber-200"
                        : "bg-emerald-50/30 border-emerald-200"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-black text-slate-900">{emp.userName}</span>
                          <span className="text-[10px] text-slate-500">
                            {emp.department}
                            {emp.jobTitle ? ` • ${emp.jobTitle}` : ""}
                          </span>
                          {emp.status === "blocked" ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                              {emp.errors.length} bloqueio(s)
                            </span>
                          ) : emp.status === "warning" ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                              {emp.warnings.length} alerta(s)
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200">
                              Apto
                            </span>
                          )}
                        </div>
                        {emp.missingFields.length > 0 && (
                          <div className="text-[11px] text-rose-700 font-semibold mt-0.5">
                            Faltando / inválido: {emp.missingFields.join(", ")}
                          </div>
                        )}
                      </div>

                      {userObj && emp.status !== "ready" && (onEditEmployee || onOpenOnboarding) && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onEditEmployee && (
                            <button
                              type="button"
                              onClick={() => onEditEmployee(userObj)}
                              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 font-bold text-[11px] flex items-center gap-1 cursor-pointer shadow-2xs"
                            >
                              <Edit3 className="w-3 h-3 text-[#0043FF]" />
                              <span>Completar Cadastro</span>
                            </button>
                          )}
                          {onOpenOnboarding && (
                            <button
                              type="button"
                              onClick={() => onOpenOnboarding(userObj)}
                              className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#0043FF] font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                            >
                              <ClipboardCheck className="w-3 h-3" />
                              <span>Onboarding</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {(emp.errors.length > 0 || emp.warnings.length > 0) && (
                      <ul className="space-y-1 pt-1 border-t border-slate-200/60">
                        {emp.errors.map((err) => (
                          <li
                            key={err.id}
                            className="text-[11px] text-rose-800 flex items-start gap-1.5"
                          >
                            <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                            <span>
                              <strong>{err.field}:</strong> {err.message}
                            </span>
                          </li>
                        ))}
                        {emp.warnings.map((warn) => (
                          <li
                            key={warn.id}
                            className="text-[11px] text-amber-800 flex items-start gap-1.5"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                            <span>
                              <strong>{warn.field}:</strong> {warn.message}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
