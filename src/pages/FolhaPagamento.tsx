import React, { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Banknote,
  Calendar,
  Layers,
  Sliders,
  ShieldCheck,
  ShieldAlert,
  Clock,
  Plus,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Eye,
  Download,
  Edit3,
  Database,
  XCircle
} from "lucide-react";
import {
  UserProfile,
  Company,
  TimeRecord,
  Payslip,
  VacationRequest,
  LicenseRequest
} from "../types";
import { usePayrollPeriods } from "../hooks/usePayrollPeriods";
import { canManagePontoFull } from "../utils/rbac";
import { PayrollDashboard } from "../components/folha/PayrollDashboard";
import { PayrollPreEmissionPanel } from "../components/folha/PayrollPreEmissionPanel";
import { PontoCadastroCrossCheckAlert } from "../components/folha/PontoCadastroCrossCheckAlert";
import { PayrollVerbaConfigTable } from "../components/folha/PayrollVerbaConfigTable";
import { EsocialValidator } from "../components/folha/EsocialValidator";
import { BankLayoutGenerator } from "../components/folha/BankLayoutGenerator";
import { PayslipDetailModal } from "../components/folha/PayslipDetailModal";
import { VerbaEditorModal } from "../components/folha/VerbaEditorModal";
import { formatCurrencyBRL } from "../utils/payrollCalculations";
import { downloadPayslipPDF } from "../utils/payslipPdfGenerator";
import { generateHoleritePdfEdge } from "../services/edgeFunctions";
import { apiFetch } from "../services/apiClient";
import {
  PayrollPreEmissionReport,
  PontoCadastroCrossCheckReport,
  validateCompanyPayrollReadiness
} from "../utils/payrollValidation";

interface FolhaPagamentoProps {
  currentUser: UserProfile;
  activeCompany?: Company;
  allUsers?: UserProfile[];
  timeRecords?: TimeRecord[];
  onEditUserClick?: (user: UserProfile) => void;
  onOpenOnboardingForUser?: (user: UserProfile) => void;
  onNavigateToPonto?: () => void;
}

export const FolhaPagamento: React.FC<FolhaPagamentoProps> = ({
  currentUser,
  activeCompany,
  allUsers = [],
  timeRecords = [],
  onEditUserClick,
  onOpenOnboardingForUser,
  onNavigateToPonto
}) => {
  const [activeTab, setActiveTab] = useState<
    "dashboard" | "competencias" | "verbas" | "esocial_bancos"
  >("dashboard");

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedPayslipForDetail, setSelectedPayslipForDetail] = useState<Payslip | null>(null);
  const [selectedPayslipForEdit, setSelectedPayslipForEdit] = useState<Payslip | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Modal para nova competência
  const [showNewPeriodModal, setShowNewPeriodModal] = useState(false);
  const [newMonth, setNewMonth] = useState<number>(new Date().getMonth() + 1);
  const [newYear, setNewYear] = useState<number>(new Date().getFullYear());

  // Modal de bloqueio pré-emissão (ao tentar fechar/emitir com dados faltantes ou inconsistências cadastrais)
  const [blockValidationReport, setBlockValidationReport] =
    useState<PayrollPreEmissionReport | null>(null);

  // Modal de confirmação de "Dados Inconsistentes" (cruzamento Ponto × Cadastro) antes da emissão
  const [pendingCloseConfirmation, setPendingCloseConfirmation] = useState<{
    periodId: string;
    crossCheck: PontoCadastroCrossCheckReport;
  } | null>(null);
  const [acknowledgePontoInconsistencies, setAcknowledgePontoInconsistencies] =
    useState<boolean>(false);

  // Férias e licenças da empresa para abonar faltas justificadas no cruzamento Ponto × Cadastro
  const [companyVacations, setCompanyVacations] = useState<VacationRequest[]>([]);
  const [companyLicenses, setCompanyLicenses] = useState<LicenseRequest[]>([]);

  const canManage = canManagePontoFull(currentUser);
  const companyId = activeCompany?.id || currentUser.company_id || "";

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    const loadLeaves = async () => {
      try {
        const [vacRes, licRes] = await Promise.all([
          apiFetch(`/api/ferias/equipe?companyId=${encodeURIComponent(companyId)}`),
          apiFetch(`/api/licencas/equipe?companyId=${encodeURIComponent(companyId)}`)
        ]);
        if (!cancelled && vacRes.ok) {
          const vacJson = await vacRes.json();
          setCompanyVacations(Array.isArray(vacJson?.requests) ? vacJson.requests : []);
        }
        if (!cancelled && licRes.ok) {
          const licJson = await licRes.json();
          setCompanyLicenses(Array.isArray(licJson?.requests) ? licJson.requests : []);
        }
      } catch {
        // Fallback silencioso: cruzamento prossegue com os dados disponíveis de ponto e cadastro
      }
    };
    loadLeaves();
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const {
    periods,
    activePeriod,
    payslips,
    earningRules,
    companySettings,
    validation,
    loading,
    processing,
    error,
    successMessage,
    selectPeriod,
    handleCreatePeriod,
    handleProcessPeriod,
    handleClosePeriod: closePeriodRaw,
    handleReopenPeriod,
    handleUpdateVerba,
    handleSaveRule,
    handleSaveCompanySettings,
    exportCNAB,
    exportCSV,
    downloadAllPDFs
  } = usePayrollPeriods(
    currentUser,
    activeCompany,
    allUsers,
    timeRecords,
    companyVacations,
    companyLicenses
  );

  const pontoCrossCheck = validation.pontoCrossCheck;

  // Pré-validação instantânea específica para a competência escolhida no modal de "Nova Competência"
  const newPeriodPreviewValidation = useMemo(
    () =>
      validateCompanyPayrollReadiness({
        company: activeCompany,
        companyId,
        users: allUsers,
        timeRecords,
        vacations: companyVacations,
        licenses: companyLicenses,
        referenceMonth: newMonth,
        referenceYear: newYear
      }),
    [
      activeCompany,
      companyId,
      allUsers,
      timeRecords,
      companyVacations,
      companyLicenses,
      newMonth,
      newYear
    ]
  );

  const filteredPayslips = payslips.filter((p) => {
    const matchesSearch =
      p.employee_snapshot.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.employee_snapshot.cpf || "").includes(searchTerm) ||
      p.employee_snapshot.cargo.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesStatus = statusFilter === "all" || p.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  const handleDownloadSinglePDF = async (p: Payslip) => {
    setDownloadingId(p.id);
    try {
      const res = await generateHoleritePdfEdge(
        p.id,
        p,
        activeCompany?.name || "Empresa",
        activeCompany?.cnpj || ""
      );

      if (res.data?.pdfBase64) {
        const link = document.createElement("a");
        link.href = `data:application/pdf;base64,${res.data.pdfBase64}`;
        link.download = res.data.filename || `holerite_${p.id}.pdf`;
        link.click();
      } else {
        downloadPayslipPDF(
          p,
          activeCompany?.name || "Empresa",
          activeCompany?.cnpj || ""
        );
      }
    } catch {
      downloadPayslipPDF(
        p,
        activeCompany?.name || "Empresa",
        activeCompany?.cnpj || ""
      );
    } finally {
      setTimeout(() => {
        setDownloadingId(null);
      }, 1000);
    }
  };

  // Bloqueio rigoroso de fechamento/emissão caso existam pendências cadastrais + confirmação explícita para Dados Inconsistentes de Ponto
  const handleClosePeriodWithValidation = async (periodId: string) => {
    if (!validation.canEmit) {
      setBlockValidationReport(validation);
      return;
    }

    if (pontoCrossCheck?.hasInconsistencies) {
      setAcknowledgePontoInconsistencies(false);
      setPendingCloseConfirmation({ periodId, crossCheck: pontoCrossCheck });
      return;
    }

    const result = await closePeriodRaw(periodId);
    if (!result.ok && result.validation) {
      setBlockValidationReport(result.validation);
    }
  };

  const handleConfirmCloseWithPontoInconsistencies = async () => {
    if (!pendingCloseConfirmation || !acknowledgePontoInconsistencies) return;
    const { periodId } = pendingCloseConfirmation;
    setPendingCloseConfirmation(null);
    setAcknowledgePontoInconsistencies(false);

    const result = await closePeriodRaw(periodId);
    if (!result.ok && result.validation) {
      setBlockValidationReport(result.validation);
    }
  };

  const handleOpenNewPeriodSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPeriodPreviewValidation.summary.activeEmployeesCount === 0) {
      return;
    }
    const result = await handleCreatePeriod(newMonth, newYear);
    if (result.ok) {
      setShowNewPeriodModal(false);
    } else if (result.validation) {
      setShowNewPeriodModal(false);
      setBlockValidationReport(result.validation);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
      className="space-y-6 max-w-7xl mx-auto"
    >
      {/* Header da Página */}
      <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
              <Banknote className="w-6 h-6 text-[#0043FF]" /> Gestão da Folha de Pagamento & Holerites
            </h2>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Database className="w-3 h-3" /> Banco Supabase ({periods.length} competência
              {periods.length === 1 ? "" : "s"})
            </span>
            {pontoCrossCheck?.hasInconsistencies && (
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wide px-2.5 py-0.5 rounded-full bg-rose-600 text-white shadow-2xs">
                <AlertTriangle className="w-3 h-3" /> Dados Inconsistentes
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Apuração mensal de proventos, validação cadastral dos colaboradores ativos (sem Super Admins), encargos legais e eSocial.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Seletor Rápido de Competência */}
          {periods.length > 0 && (
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs">
              <Calendar className="w-4 h-4 text-blue-600" />
              <span className="font-bold text-slate-700">Competência:</span>
              <select
                value={activePeriod?.id || ""}
                onChange={(e) => {
                  const found = periods.find((p) => p.id === e.target.value);
                  if (found) selectPeriod(found);
                }}
                className="bg-transparent font-black text-slate-900 focus:outline-none cursor-pointer"
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {String(p.reference_month).padStart(2, "0")}/{p.reference_year} ({p.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          {canManage && (
            <button
              type="button"
              onClick={() => setShowNewPeriodModal(true)}
              className="bg-[#0043FF] hover:bg-blue-700 text-white font-bold text-xs py-2 px-3.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Plus className="w-4 h-4" /> Nova Competência
            </button>
          )}
        </div>
      </div>

      {/* Feedback Alerts */}
      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-xs font-bold shadow-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMessage && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-2xl text-xs font-bold shadow-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Tabs de Navegação */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2 overflow-x-auto text-xs font-bold">
        <button
          type="button"
          onClick={() => setActiveTab("dashboard")}
          className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
            activeTab === "dashboard"
              ? "bg-slate-900 text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Layers className="w-4 h-4" /> Painel da Competência
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("competencias")}
          className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
            activeTab === "competencias"
              ? "bg-slate-900 text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Calendar className="w-4 h-4" /> Histórico de Competências ({periods.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("verbas")}
          className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
            activeTab === "verbas"
              ? "bg-slate-900 text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Sliders className="w-4 h-4" /> Catálogo de Verbas & Regras
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("esocial_bancos")}
          className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
            activeTab === "esocial_bancos"
              ? "bg-slate-900 text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <ShieldCheck className="w-4 h-4" /> eSocial & Integração Bancária
        </button>
      </div>

      {/* Conteúdo das Abas */}
      {activeTab === "dashboard" && (
        <div className="space-y-6">
          {/* Alerta Visual de Cruzamento Ponto × Cadastro (Faltas Injustificadas, Atrasos Recorrentes e Registros Pendentes) */}
          {pontoCrossCheck && (
            <PontoCadastroCrossCheckAlert
              report={pontoCrossCheck}
              allUsers={allUsers}
              onNavigateToPonto={onNavigateToPonto}
              onEditEmployee={onEditUserClick}
            />
          )}

          {/* Painel de Auditoria Pré-Emissão dos Colaboradores Ativos (sempre visível antes da emissão) */}
          <PayrollPreEmissionPanel
            report={validation}
            allUsers={allUsers}
            onEditEmployee={onEditUserClick}
            onOpenOnboarding={onOpenOnboardingForUser}
          />

          {loading && !activePeriod ? (
            <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center text-xs text-slate-500">
              Carregando competências e lançamentos salvos no banco de dados...
            </div>
          ) : (
            <PayrollDashboard
              period={activePeriod}
              payslips={payslips}
              onProcess={handleProcessPeriod}
              onClosePeriod={handleClosePeriodWithValidation}
              onReopenPeriod={handleReopenPeriod}
              onExportCNAB={exportCNAB}
              onExportCSV={exportCSV}
              onDownloadAllPDFs={downloadAllPDFs}
              processing={processing}
              canManage={canManage}
            />
          )}

          {/* Tabela de Holerites do Período */}
          {activePeriod && (
            <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Demonstrativos de Pagamento da Competência ({filteredPayslips.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Apenas colaboradores ativos da empresa (Super Admins excluídos automaticamente). Todos os valores são persistidos no Supabase.
                  </p>
                </div>

                {/* Filtros e Busca */}
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Buscar por colaborador..."
                      className="bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-[#0043FF] w-48 sm:w-60"
                    />
                  </div>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-[#0043FF] cursor-pointer"
                  >
                    <option value="all">Todos os Status</option>
                    <option value="disponivel">Disponíveis</option>
                    <option value="contestado">Contestados</option>
                    <option value="rascunho">Rascunho (Aberto)</option>
                  </select>
                </div>
              </div>

              {/* Tabela */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-100">
                    <tr>
                      <th className="py-3 px-4">Colaborador</th>
                      <th className="py-3 px-4">Cargo / Depto</th>
                      <th className="py-3 px-4 text-right">Salário Bruto</th>
                      <th className="py-3 px-4 text-right">Descontos</th>
                      <th className="py-3 px-4 text-right">Líquido a Pagar</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayslips.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-400 text-xs">
                          Nenhum holerite encontrado para os filtros aplicados.
                        </td>
                      </tr>
                    ) : (
                      filteredPayslips.map((p) => {
                        const empValidation = validation.employeeReports.find(
                          (r) => r.userId === p.user_id
                        );
                        const empPonto = pontoCrossCheck?.employeeChecks.find(
                          (c) => c.userId === p.user_id
                        );
                        return (
                          <tr key={p.id} className="hover:bg-slate-50/60 transition">
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-900">
                                  {p.employee_snapshot.name}
                                </span>
                                {empValidation?.status === "blocked" && (
                                  <span
                                    title={empValidation.errors.map((e) => e.message).join(" | ")}
                                    className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200"
                                  >
                                    {empValidation.errors.length} pendência(s)
                                  </span>
                                )}
                                {empPonto?.hasInconsistencies && (
                                  <span
                                    title={empPonto.reasons.join(" | ")}
                                    className="inline-flex items-center gap-0.5 text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300"
                                  >
                                    <AlertTriangle className="w-2.5 h-2.5 text-amber-700" />
                                    Dados Inconsistentes
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-slate-400">
                                CPF: {p.employee_snapshot.cpf || "Não informado"}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <span className="font-semibold text-slate-800">
                                {p.employee_snapshot.cargo}
                              </span>
                              <span className="text-[10px] text-slate-400 block">
                                {p.employee_snapshot.departamento}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-slate-900">
                              {formatCurrencyBRL(p.totals.bruto)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-rose-600">
                              -{formatCurrencyBRL(p.totals.descontos)}
                            </td>
                            <td className="py-3 px-4 text-right font-black text-[#0043FF]">
                              {formatCurrencyBRL(p.totals.liquido)}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  p.status === "contestado"
                                    ? "bg-amber-50 text-amber-700 border border-amber-200"
                                    : p.status === "disponivel"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {p.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedPayslipForDetail(p)}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                                  title="Ver Demonstrativo Detalhado"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                {canManage && activePeriod?.status === "aberto" && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedPayslipForEdit(p)}
                                    className="p-1.5 text-amber-600 hover:text-amber-800 hover:bg-amber-50 rounded-lg transition cursor-pointer"
                                    title="Ajustar Verba Manualmente"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDownloadSinglePDF(p)}
                                  disabled={downloadingId === p.id}
                                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                                    downloadingId === p.id
                                      ? "bg-emerald-50 text-emerald-600"
                                      : "text-[#0043FF] hover:text-blue-800 hover:bg-blue-50"
                                  }`}
                                  title={
                                    downloadingId === p.id
                                      ? "Baixando PDF..."
                                      : "Baixar PDF Oficial"
                                  }
                                >
                                  {downloadingId === p.id ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 animate-pulse text-emerald-600" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === "competencias" && (
        <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm space-y-4">
          <h3 className="text-sm font-black text-slate-900">
            Histórico de Competências Salvas no Banco ({periods.length})
          </h3>
          {periods.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-2xl border border-slate-100">
              Nenhuma competência cadastrada no banco de dados ainda. Clique em{" "}
              <strong>Nova Competência</strong> para iniciar o primeiro processamento real da folha.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {periods.map((p) => (
                <div
                  key={p.id}
                  onClick={() => {
                    selectPeriod(p);
                    setActiveTab("dashboard");
                  }}
                  className={`p-5 rounded-2xl border transition cursor-pointer flex flex-col justify-between gap-3 ${
                    activePeriod?.id === p.id
                      ? "border-[#0043FF] bg-blue-50/40 shadow-sm"
                      : "border-slate-100 bg-slate-50 hover:bg-slate-100/70"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm text-slate-900">
                      Competência {String(p.reference_month).padStart(2, "0")}/{p.reference_year}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                        p.status === "pago" || p.status === "fechado"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-blue-100 text-[#0043FF]"
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>

                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between text-slate-500">
                      <span>Colaboradores Ativos:</span>
                      <span className="font-bold text-slate-800">
                        {p.totals_json?.total_colaboradores ?? 0}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Folha Bruta:</span>
                      <span className="font-bold text-slate-800">
                        {formatCurrencyBRL(p.totals_json?.bruto)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Líquido:</span>
                      <span className="font-black text-emerald-600">
                        {formatCurrencyBRL(p.totals_json?.liquido)}
                      </span>
                    </div>
                  </div>

                  <span className="text-[10px] text-blue-600 font-bold mt-1 flex items-center gap-1">
                    Abrir painel desta competência →
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "verbas" && (
        <PayrollVerbaConfigTable
          rules={earningRules}
          onSaveRule={handleSaveRule}
          canManage={canManage}
        />
      )}

      {activeTab === "esocial_bancos" && (
        <div className="space-y-6">
          <BankLayoutGenerator
            period={activePeriod}
            payslips={payslips}
            settings={companySettings}
            activeCompany={activeCompany}
            onSaveSettings={handleSaveCompanySettings}
            onExportCNAB={exportCNAB}
            onExportCSV={exportCSV}
            canManage={canManage}
          />

          <EsocialValidator
            period={activePeriod}
            payslips={payslips}
            activeCompany={activeCompany}
          />
        </div>
      )}

      {/* Modal de Detalhe do Holerite */}
      <PayslipDetailModal
        payslip={selectedPayslipForDetail}
        onClose={() => setSelectedPayslipForDetail(null)}
        onDownload={handleDownloadSinglePDF}
      />

      {/* Modal de Ajuste de Verba */}
      <VerbaEditorModal
        payslip={selectedPayslipForEdit}
        onClose={() => setSelectedPayslipForEdit(null)}
        onSave={handleUpdateVerba}
      />

      {/* Modal para Criação de Nova Competência com Pré-Validação de Ativos */}
      {showNewPeriodModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl border border-slate-100 shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-[#0043FF]" /> Abrir Nova Competência de Folha
            </h3>
            <p className="text-xs text-slate-500">
              A competência será gravada diretamente no Supabase contemplando exclusivamente os{" "}
              <strong>colaboradores ativos</strong> da empresa (Super Admins de suporte não são incluídos).
            </p>

            <form onSubmit={handleOpenNewPeriodSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Mês de Referência</label>
                  <select
                    value={newMonth}
                    onChange={(e) => setNewMonth(parseInt(e.target.value, 10))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 font-bold text-slate-900 focus:outline-none focus:border-[#0043FF] cursor-pointer"
                  >
                    {Array.from({ length: 12 }).map((_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {String(i + 1).padStart(2, "0")} -{" "}
                        {new Date(2026, i, 1).toLocaleString("pt-BR", { month: "long" })}
                      </option>
                    ))}
                    <option value={13}>13 - 13º Salário Integral</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">Ano</label>
                  <input
                    type="number"
                    min={2020}
                    max={2030}
                    value={newYear}
                    onChange={(e) => setNewYear(parseInt(e.target.value, 10))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 font-bold text-slate-900 focus:outline-none focus:border-[#0043FF]"
                  />
                </div>
              </div>

              {/* Prévia da Validação de Colaboradores Ativos */}
              <div
                className={`p-3.5 rounded-2xl border space-y-2 ${
                  newPeriodPreviewValidation.summary.activeEmployeesCount === 0 ||
                  !newPeriodPreviewValidation.canEmit
                    ? "bg-amber-50/70 border-amber-200"
                    : "bg-emerald-50/70 border-emerald-200"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-slate-900">
                    Pré-checagem ({newPeriodPreviewValidation.summary.activeEmployeesCount} ativo
                    {newPeriodPreviewValidation.summary.activeEmployeesCount === 1 ? "" : "s"})
                  </span>
                  {newPeriodPreviewValidation.summary.excludedSuperAdminsCount > 0 && (
                    <span className="text-[10px] font-bold text-slate-500">
                      {newPeriodPreviewValidation.summary.excludedSuperAdminsCount} Super Admin(s)
                      excluído(s)
                    </span>
                  )}
                </div>

                {newPeriodPreviewValidation.summary.activeEmployeesCount === 0 ? (
                  <p className="text-[11px] text-rose-700 font-semibold">
                    Não há colaboradores ativos nesta empresa para gerar folha.
                  </p>
                ) : !newPeriodPreviewValidation.canEmit ? (
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-amber-900 font-semibold flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Foram encontradas{" "}
                        <strong>{newPeriodPreviewValidation.summary.totalErrors} pendência(s)</strong>{" "}
                        em{" "}
                        <strong>
                          {newPeriodPreviewValidation.summary.employeesWithErrorsCount} colaborador(es)
                        </strong>
                        . A competência será criada em modo <strong>Rascunho (aberta)</strong>, mas o
                        fechamento/emissão permanecerá bloqueado até a regularização dos dados.
                      </span>
                    </p>
                    <ul className="space-y-1 max-h-32 overflow-y-auto pl-1">
                      {newPeriodPreviewValidation.employeeReports
                        .filter((r) => r.errors.length > 0)
                        .map((emp) => (
                          <li key={emp.userId} className="text-[11px] text-rose-800">
                            • <strong>{emp.userName}:</strong> faltando{" "}
                            {emp.missingFields.join(", ") || `${emp.errors.length} ajuste(s)`}
                          </li>
                        ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    Todos os colaboradores ativos estão com dados obrigatórios completos para emissão.
                  </p>
                )}

                {/* Alerta compacto de Dados Inconsistentes no cruzamento Ponto × Cadastro para a competência selecionada */}
                {newPeriodPreviewValidation.pontoCrossCheck?.hasInconsistencies && (
                  <div className="mt-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black uppercase">
                        <AlertTriangle className="w-2.5 h-2.5" /> Dados Inconsistentes
                      </span>
                      <span className="text-[11px] font-bold text-rose-900">
                        Ponto × Cadastro com divergências nesta competência
                      </span>
                    </div>
                    <p className="text-[10px] text-rose-800">
                      {newPeriodPreviewValidation.pontoCrossCheck.totals.totalUnjustifiedAbsences}{" "}
                      falta(s) injustificada(s) •{" "}
                      {newPeriodPreviewValidation.pontoCrossCheck.totals.totalRecurringLatenessEmployees}{" "}
                      colaborador(es) com atrasos recorrentes •{" "}
                      {newPeriodPreviewValidation.pontoCrossCheck.totals.totalPendingRecords +
                        newPeriodPreviewValidation.pontoCrossCheck.totals.totalOrphanAnomalies}{" "}
                      registro(s) pendente(s).
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowNewPeriodModal(false)}
                  className="text-slate-600 hover:text-slate-800 text-xs font-bold px-4 py-2 rounded-xl cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    processing || newPeriodPreviewValidation.summary.activeEmployeesCount === 0
                  }
                  className="bg-[#0043FF] hover:bg-blue-700 text-white text-xs font-bold px-5 py-2.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  {newPeriodPreviewValidation.canEmit
                    ? "Criar Competência"
                    : "Criar em Rascunho (Com Pendências)"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Bloqueio Pré-Emissão por Dados Faltantes ou Inconsistências nos Ativos */}
      {blockValidationReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl p-6 border border-rose-200 shadow-2xl max-w-2xl w-full space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-rose-50 text-rose-600 rounded-2xl shrink-0">
                <XCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">
                  Emissão da Folha Bloqueada — Dados Incompletos ou Inconsistentes
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Foram encontradas{" "}
                  <strong>{blockValidationReport.summary.totalErrors} pendência(s) crítica(s)</strong>{" "}
                  nos colaboradores ativos da competência{" "}
                  {String(blockValidationReport.referenceMonth).padStart(2, "0")}/
                  {blockValidationReport.referenceYear}. Regularize os cadastros abaixo e clique em{" "}
                  <strong>Recalcular Folha</strong> antes de emitir.
                </p>
              </div>
            </div>

            {blockValidationReport.companyIssues.filter((i) => i.severity === "error").length > 0 && (
              <div className="space-y-1.5">
                {blockValidationReport.companyIssues
                  .filter((i) => i.severity === "error")
                  .map((issue) => (
                    <div
                      key={issue.id}
                      className="text-xs text-rose-900 bg-rose-50 p-3 rounded-xl border border-rose-200"
                    >
                      <strong>{issue.field}:</strong> {issue.message}
                    </div>
                  ))}
              </div>
            )}

            <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-2xl max-h-72 overflow-y-auto space-y-2.5">
              {blockValidationReport.employeeReports
                .filter((emp) => emp.errors.length > 0)
                .map((emp) => {
                  const userObj = allUsers.find((u) => u.id === emp.userId);
                  return (
                    <div
                      key={emp.userId}
                      className="text-xs text-rose-900 bg-white p-3 rounded-xl border border-rose-100 shadow-2xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-black text-slate-900">
                          {emp.userName}{" "}
                          <span className="font-normal text-[11px] text-slate-500">
                            ({emp.department})
                          </span>
                        </div>
                        {userObj && onEditUserClick && (
                          <button
                            type="button"
                            onClick={() => {
                              setBlockValidationReport(null);
                              onEditUserClick(userObj);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" /> Corrigir Cadastro
                          </button>
                        )}
                      </div>
                      <ul className="space-y-1 text-[11px] text-slate-700">
                        {emp.errors.map((err) => (
                          <li key={err.id} className="flex items-start gap-1.5">
                            <span className="text-rose-600 font-black">•</span>
                            <span>
                              <strong>{err.field}:</strong> {err.message}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setBlockValidationReport(null)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition cursor-pointer"
              >
                Compreendi, vou corrigir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação Pré-Emissão quando há "Dados Inconsistentes" no cruzamento Ponto × Cadastro */}
      {pendingCloseConfirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl p-6 border-2 border-rose-300 shadow-2xl max-w-2xl w-full space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-rose-600 text-white rounded-2xl shrink-0">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider">
                  <AlertTriangle className="w-3 h-3" /> Dados Inconsistentes
                </span>
                <h3 className="text-base font-black text-slate-900">
                  Atenção antes de emitir a folha ({String(pendingCloseConfirmation.crossCheck.referenceMonth).padStart(2, "0")}/{pendingCloseConfirmation.crossCheck.referenceYear})
                </h3>
                <p className="text-xs text-slate-600">
                  O cruzamento automático entre os registros de ponto e o cadastro dos colaboradores ativos detectou divergências que podem impactar descontos, horas extras e obrigações trabalhistas.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                <div className="text-lg font-black text-rose-700">
                  {pendingCloseConfirmation.crossCheck.totals.totalUnjustifiedAbsences}
                </div>
                <div className="text-[10px] font-bold text-rose-900">Faltas Injustificadas</div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-lg font-black text-amber-700">
                  {pendingCloseConfirmation.crossCheck.totals.totalRecurringLatenessEmployees}
                </div>
                <div className="text-[10px] font-bold text-amber-900">Atrasos Recorrentes</div>
              </div>
              <div className="p-3 rounded-xl bg-orange-50 border border-orange-200">
                <div className="text-lg font-black text-orange-700">
                  {pendingCloseConfirmation.crossCheck.totals.totalPendingRecords +
                    pendingCloseConfirmation.crossCheck.totals.totalOrphanAnomalies}
                </div>
                <div className="text-[10px] font-bold text-orange-900">Registros Pendentes</div>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl max-h-56 overflow-y-auto space-y-2">
              {pendingCloseConfirmation.crossCheck.employeeChecks
                .filter((e) => e.hasInconsistencies)
                .map((emp) => (
                  <div
                    key={emp.userId}
                    className="bg-white p-2.5 rounded-xl border border-slate-200 text-xs space-y-1"
                  >
                    <div className="font-black text-slate-900">
                      {emp.userName}{" "}
                      <span className="font-normal text-[11px] text-slate-500">
                        ({emp.department})
                      </span>
                    </div>
                    <ul className="space-y-0.5 text-[11px] text-slate-700">
                      {emp.reasons.map((r, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="text-rose-600 font-black">•</span>
                          <span>{r}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              {pendingCloseConfirmation.crossCheck.orphanAnomalies.map((anom) => (
                <div
                  key={anom.id}
                  className="bg-rose-50 p-2.5 rounded-xl border border-rose-200 text-xs"
                >
                  <strong className="text-rose-900">{anom.userName}:</strong>{" "}
                  <span className="text-rose-800">{anom.reason}</span>
                </div>
              ))}
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/80 border border-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={acknowledgePontoInconsistencies}
                onChange={(e) => setAcknowledgePontoInconsistencies(e.target.checked)}
                className="mt-0.5 rounded border-amber-400 text-rose-600 focus:ring-rose-500 cursor-pointer"
              />
              <span className="text-xs font-semibold text-amber-950">
                Estou ciente dos <strong>Dados Inconsistentes</strong> apontados no cruzamento Ponto × Cadastro e assumo a responsabilidade de fechar e emitir a folha desta competência mesmo assim.
              </span>
            </label>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 flex-wrap">
              <div>
                {onNavigateToPonto && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingCloseConfirmation(null);
                      onNavigateToPonto();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" /> Ir revisar no Ponto
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingCloseConfirmation(null);
                    setAcknowledgePontoInconsistencies(false);
                  }}
                  className="px-4 py-2 text-slate-600 hover:text-slate-900 text-xs font-bold rounded-xl cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!acknowledgePontoInconsistencies || processing}
                  onClick={handleConfirmCloseWithPontoInconsistencies}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Confirmar e Emitir Folha
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
};
