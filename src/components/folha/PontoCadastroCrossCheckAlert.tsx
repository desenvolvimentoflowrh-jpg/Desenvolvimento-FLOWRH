import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarX2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  FileClock,
  ShieldAlert,
  UserX,
  ArrowUpRight
} from "lucide-react";
import { UserProfile } from "../../types";
import {
  EmployeePontoCrossCheck,
  PontoCadastroCrossCheckReport
} from "../../utils/payrollValidation";

interface PontoCadastroCrossCheckAlertProps {
  report: PontoCadastroCrossCheckReport;
  allUsers: UserProfile[];
  onNavigateToPonto?: () => void;
  onEditEmployee?: (user: UserProfile) => void;
}

type CategoryFilter = "all" | "absences" | "lateness" | "pending";

export const PontoCadastroCrossCheckAlert: React.FC<PontoCadastroCrossCheckAlertProps> = ({
  report,
  allUsers,
  onNavigateToPonto,
  onEditEmployee
}) => {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [expanded, setExpanded] = useState<boolean>(report.hasInconsistencies);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  const periodLabel = `${String(report.referenceMonth).padStart(2, "0")}/${report.referenceYear}`;

  const inconsistentEmployees = useMemo(
    () =>
      report.employeeChecks
        .filter((emp) => emp.hasInconsistencies)
        .sort((a, b) => {
          const score = (e: EmployeePontoCrossCheck) =>
            (e.severity === "critical" ? 100 : 10) +
            e.unjustifiedAbsenceDates.length * 3 +
            e.pendingApprovalRecords.length * 4 +
            e.incompletePunchDates.length * 4 +
            (e.isRecurringLateness ? 5 : 0);
          return score(b) - score(a);
        }),
    [report.employeeChecks]
  );

  const filteredEmployees = useMemo(() => {
    if (categoryFilter === "absences") {
      return inconsistentEmployees.filter((e) => e.hasUnjustifiedAbsences);
    }
    if (categoryFilter === "lateness") {
      return inconsistentEmployees.filter((e) => e.isRecurringLateness);
    }
    if (categoryFilter === "pending") {
      return inconsistentEmployees.filter((e) => e.hasPendingRecords);
    }
    return inconsistentEmployees;
  }, [inconsistentEmployees, categoryFilter]);

  const toggleFilter = (next: CategoryFilter) => {
    setCategoryFilter((prev) => (prev === next ? "all" : next));
    setExpanded(true);
  };

  if (!report.hasInconsistencies) {
    return (
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-emerald-100 text-emerald-700 shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xs font-black text-emerald-950">
                Cruzamento Ponto × Cadastro Consistente ({periodLabel})
              </h3>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                0 inconsistências de ponto
              </span>
            </div>
            <p className="text-[11px] text-emerald-800/80 mt-0.5">
              {report.totals.employeesAnalyzed} colaborador(es) ativo(s) conferido(s): sem faltas injustificadas, atrasos recorrentes ou marcações pendentes.
            </p>
          </div>
        </div>
        {onNavigateToPonto && (
          <button
            type="button"
            onClick={onNavigateToPonto}
            className="text-[11px] font-bold text-emerald-800 hover:text-emerald-950 bg-white border border-emerald-200 px-3 py-1.5 rounded-xl transition flex items-center gap-1 cursor-pointer self-start sm:self-auto"
          >
            Ver Espelho de Ponto <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="bg-white rounded-2xl border-2 border-rose-300 shadow-sm overflow-hidden"
    >
      {/* Cabeçalho Principal do Alerta Visual "Dados Inconsistentes" */}
      <div className="bg-gradient-to-r from-rose-50 via-amber-50/70 to-rose-50 border-b border-rose-200 p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-2xl bg-rose-600 text-white shadow-sm shrink-0">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider shadow-2xs">
                  <AlertTriangle className="w-3 h-3" /> Dados Inconsistentes
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white text-rose-700 border border-rose-200">
                  Competência {periodLabel}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200">
                  {report.totals.employeesWithInconsistencies} de {report.totals.employeesAnalyzed}{" "}
                  ativo(s) com apontamentos
                </span>
              </div>

              <h3 className="text-sm font-black text-slate-900">
                Divergências detectadas no cruzamento Ponto × Cadastro antes da emissão da folha
              </h3>
              <p className="text-xs text-slate-600">
                Revise faltas injustificadas, atrasos recorrentes acima da tolerância CLT (10 min) e registros pendentes para evitar descontos indevidos ou passivos trabalhistas.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {onNavigateToPonto && (
              <button
                type="button"
                onClick={onNavigateToPonto}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Clock className="w-3.5 h-3.5" /> Revisar no Ponto
              </button>
            )}
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold transition flex items-center gap-1 cursor-pointer"
            >
              {expanded ? (
                <>
                  Ocultar detalhes <ChevronUp className="w-4 h-4" />
                </>
              ) : (
                <>
                  Ver detalhes ({inconsistentEmployees.length + report.orphanAnomalies.length}){" "}
                  <ChevronDown className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>

        {/* 3 Cards Interativos por Categoria de Inconsistência */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
          <button
            type="button"
            onClick={() => toggleFilter("absences")}
            className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
              categoryFilter === "absences"
                ? "bg-rose-600 text-white border-rose-700 shadow-sm"
                : report.totals.totalUnjustifiedAbsences > 0
                ? "bg-white hover:bg-rose-50/70 border-rose-200 text-slate-900"
                : "bg-white/60 border-slate-200 text-slate-500"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wide flex items-center gap-1.5">
                <CalendarX2
                  className={`w-4 h-4 ${
                    categoryFilter === "absences"
                      ? "text-white"
                      : report.totals.totalUnjustifiedAbsences > 0
                      ? "text-rose-600"
                      : "text-slate-400"
                  }`}
                />
                Faltas Injustificadas
              </span>
              <span
                className={`text-lg font-black ${
                  categoryFilter === "absences"
                    ? "text-white"
                    : report.totals.totalUnjustifiedAbsences > 0
                    ? "text-rose-700"
                    : "text-slate-400"
                }`}
              >
                {report.totals.totalUnjustifiedAbsences}
              </span>
            </div>
            <p
              className={`text-[11px] mt-1 ${
                categoryFilter === "absences" ? "text-rose-100" : "text-slate-500"
              }`}
            >
              {report.totals.employeesWithUnjustifiedAbsences} colaborador(es) sem ponto em dia útil (após admissão, sem férias/licença)
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggleFilter("lateness")}
            className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
              categoryFilter === "lateness"
                ? "bg-amber-600 text-white border-amber-700 shadow-sm"
                : report.totals.totalRecurringLatenessEmployees > 0
                ? "bg-white hover:bg-amber-50/70 border-amber-200 text-slate-900"
                : "bg-white/60 border-slate-200 text-slate-500"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wide flex items-center gap-1.5">
                <Clock
                  className={`w-4 h-4 ${
                    categoryFilter === "lateness"
                      ? "text-white"
                      : report.totals.totalRecurringLatenessEmployees > 0
                      ? "text-amber-600"
                      : "text-slate-400"
                  }`}
                />
                Atrasos Recorrentes
              </span>
              <span
                className={`text-lg font-black ${
                  categoryFilter === "lateness"
                    ? "text-white"
                    : report.totals.totalRecurringLatenessEmployees > 0
                    ? "text-amber-700"
                    : "text-slate-400"
                }`}
              >
                {report.totals.totalRecurringLatenessEmployees}
              </span>
            </div>
            <p
              className={`text-[11px] mt-1 ${
                categoryFilter === "lateness" ? "text-amber-100" : "text-slate-500"
              }`}
            >
              {report.totals.totalLateOccurrences} ocorrência(s) de atraso acima de 10 min (Art. 58 §1º CLT)
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggleFilter("pending")}
            className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
              categoryFilter === "pending"
                ? "bg-orange-600 text-white border-orange-700 shadow-sm"
                : report.totals.totalPendingRecords > 0 || report.totals.totalOrphanAnomalies > 0
                ? "bg-white hover:bg-orange-50/70 border-orange-200 text-slate-900"
                : "bg-white/60 border-slate-200 text-slate-500"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wide flex items-center gap-1.5">
                <FileClock
                  className={`w-4 h-4 ${
                    categoryFilter === "pending"
                      ? "text-white"
                      : report.totals.totalPendingRecords > 0
                      ? "text-orange-600"
                      : "text-slate-400"
                  }`}
                />
                Registros Pendentes
              </span>
              <span
                className={`text-lg font-black ${
                  categoryFilter === "pending"
                    ? "text-white"
                    : report.totals.totalPendingRecords > 0
                    ? "text-orange-700"
                    : "text-slate-400"
                }`}
              >
                {report.totals.totalPendingRecords + report.totals.totalOrphanAnomalies}
              </span>
            </div>
            <p
              className={`text-[11px] mt-1 ${
                categoryFilter === "pending" ? "text-orange-100" : "text-slate-500"
              }`}
            >
              Aprovações pendentes, batidas ímpares ({report.totals.totalIncompleteDays} dia(s)) ou divergência cadastral
            </p>
          </button>
        </div>
      </div>

      {/* Detalhamento por Colaborador */}
      {expanded && (
        <div className="p-5 space-y-4 bg-white">
          {categoryFilter !== "all" && (
            <div className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2">
              <span className="text-slate-600">
                Filtrando por:{" "}
                <strong className="text-slate-900">
                  {categoryFilter === "absences"
                    ? "Faltas Injustificadas"
                    : categoryFilter === "lateness"
                    ? "Atrasos Recorrentes"
                    : "Registros Pendentes"}
                </strong>{" "}
                ({filteredEmployees.length} colaborador(es))
              </span>
              <button
                type="button"
                onClick={() => setCategoryFilter("all")}
                className="text-[11px] font-bold text-[#0043FF] hover:underline cursor-pointer"
              >
                Mostrar todos
              </button>
            </div>
          )}

          {/* Anomalias Órfãs (Inativos ou usuários fora do quadro com ponto batido) */}
          {(categoryFilter === "all" || categoryFilter === "pending") &&
            report.orphanAnomalies.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-rose-700 flex items-center gap-1.5">
                  <UserX className="w-3.5 h-3.5" /> Anomalias de Cadastro × Ponto (Inativos / Sem Vínculo Ativo)
                </h4>
                <div className="space-y-2">
                  {report.orphanAnomalies.map((anomaly) => {
                    const userObj = allUsers.find((u) => u.id === anomaly.userId);
                    return (
                      <div
                        key={anomaly.id}
                        className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 text-xs">
                          <div className="font-black text-rose-950 flex items-center gap-2 flex-wrap">
                            <span>{anomaly.userName}</span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">
                              {anomaly.recordsCount} batida(s) em {periodLabel}
                            </span>
                          </div>
                          <p className="text-[11px] text-rose-900">{anomaly.reason}</p>
                          {anomaly.sampleDates.length > 0 && (
                            <p className="text-[10px] text-rose-700">
                              Datas registradas: {anomaly.sampleDates.join(", ")}
                            </p>
                          )}
                        </div>
                        {userObj && onEditEmployee && (
                          <button
                            type="button"
                            onClick={() => onEditEmployee(userObj)}
                            className="px-3 py-1.5 rounded-lg bg-white hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0 self-start sm:self-auto"
                          >
                            <Edit3 className="w-3 h-3" /> Revisar Cadastro
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

          {/* Lista de Colaboradores Ativos com Dados Inconsistentes */}
          {filteredEmployees.length === 0 ? (
            <div className="p-5 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
              Nenhum colaborador ativo encontrado nesta categoria de inconsistência.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
              {filteredEmployees.map((emp) => {
                const isOpen = expandedUserId === emp.userId;
                const userObj = allUsers.find((u) => u.id === emp.userId);

                return (
                  <div
                    key={emp.userId}
                    className={`rounded-xl border transition ${
                      emp.severity === "critical"
                        ? "border-rose-200 bg-rose-50/30"
                        : "border-amber-200 bg-amber-50/30"
                    }`}
                  >
                    <div className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-black text-xs text-slate-900">{emp.userName}</span>
                          <span className="text-[10px] text-slate-500">({emp.department})</span>
                          <span
                            className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md ${
                              emp.severity === "critical"
                                ? "bg-rose-100 text-rose-800 border border-rose-200"
                                : "bg-amber-100 text-amber-800 border border-amber-200"
                            }`}
                          >
                            Dados Inconsistentes
                          </span>
                        </div>

                        {/* Tags Resumidas por Tipo */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {emp.hasUnjustifiedAbsences && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800">
                              <CalendarX2 className="w-3 h-3" />
                              {emp.unjustifiedAbsenceDates.length} falta(s) injustificada(s)
                            </span>
                          )}
                          {emp.isRecurringLateness && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">
                              <Clock className="w-3 h-3" />
                              {emp.lateOccurrences.length} atraso(s) ({emp.totalLateMinutes} min)
                            </span>
                          )}
                          {emp.pendingApprovalRecords.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-orange-100 text-orange-900">
                              <FileClock className="w-3 h-3" />
                              {emp.pendingApprovalRecords.length} batida(s) pendente(s)
                            </span>
                          )}
                          {emp.incompletePunchDates.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-orange-100 text-orange-900">
                              {emp.incompletePunchDates.length} dia(s) com ponto incompleto
                            </span>
                          )}
                          {emp.preHirePunchDates.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800">
                              Ponto antes da admissão ({emp.preHirePunchDates.length})
                            </span>
                          )}
                          {emp.pendingLeaveRequestsCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-800">
                              {emp.pendingLeaveRequestsCount} férias/licença(s) pendente(s)
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {onNavigateToPonto && (
                          <button
                            type="button"
                            onClick={onNavigateToPonto}
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Clock className="w-3 h-3 text-rose-600" /> Ajustar Ponto
                          </button>
                        )}
                        {userObj && onEditEmployee && (
                          <button
                            type="button"
                            onClick={() => onEditEmployee(userObj)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" /> Editar Cadastro
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedUserId(isOpen ? null : emp.userId)}
                          className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 cursor-pointer"
                          title={isOpen ? "Recolher datas" : "Expandir datas e ocorrências"}
                        >
                          {isOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200/70 bg-white/80 rounded-b-xl space-y-2.5 text-[11px]">
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                          <span>
                            Admissão cadastrada:{" "}
                            <strong className="text-slate-800">
                              {emp.hireDate
                                ? emp.hireDate.split("-").reverse().join("/")
                                : "Não informada"}
                            </strong>
                          </span>
                          <span>
                            Dias trabalhados registrados:{" "}
                            <strong className="text-slate-800">{emp.workedDays}</strong>
                          </span>
                          <span>
                            Dias úteis decorridos (esperados):{" "}
                            <strong className="text-slate-800">
                              {emp.expectedBusinessDaysElapsed}
                            </strong>
                          </span>
                        </div>

                        {emp.unjustifiedAbsenceDates.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-100">
                            <p className="font-bold text-rose-900 mb-1">
                              Faltas injustificadas ({emp.unjustifiedAbsenceDates.length} dia(s)):
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {emp.unjustifiedAbsenceDates.map((d) => (
                                <span
                                  key={d}
                                  className="px-1.5 py-0.5 rounded bg-white border border-rose-200 text-rose-800 font-mono text-[10px]"
                                >
                                  {d}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {emp.lateOccurrences.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-100">
                            <p className="font-bold text-amber-950 mb-1">
                              Ocorrências de atraso ({emp.lateOccurrences.length} dia(s) — total{" "}
                              {emp.totalLateMinutes} min):
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {emp.lateOccurrences.map((occ) => (
                                <span
                                  key={`${occ.dateISO}_${occ.clockInTime}`}
                                  className="px-2 py-0.5 rounded bg-white border border-amber-200 text-amber-900 font-mono text-[10px]"
                                >
                                  {occ.dateLabel} às {occ.clockInTime} (+{occ.delayMinutes}m)
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {(emp.pendingApprovalRecords.length > 0 ||
                          emp.incompletePunchDates.length > 0 ||
                          emp.preHirePunchDates.length > 0) && (
                          <div className="p-2.5 rounded-lg bg-orange-50 border border-orange-100 space-y-1.5">
                            <p className="font-bold text-orange-950">
                              Pendências e divergências de registro:
                            </p>
                            {emp.pendingApprovalRecords.map((item) => (
                              <div key={item.id} className="text-orange-900">
                                • <strong>{item.dateLabel}</strong> às {item.time} ({item.typeLabel}
                                ): {item.reason}
                              </div>
                            ))}
                            {emp.incompletePunchDates.length > 0 && (
                              <div className="text-orange-900">
                                • <strong>Marcações ímpares/incompletas:</strong>{" "}
                                {emp.incompletePunchDates.join(", ")}
                              </div>
                            )}
                            {emp.preHirePunchDates.length > 0 && (
                              <div className="text-rose-900">
                                • <strong>Batidas anteriores à data de admissão:</strong>{" "}
                                {emp.preHirePunchDates.join(", ")}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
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
