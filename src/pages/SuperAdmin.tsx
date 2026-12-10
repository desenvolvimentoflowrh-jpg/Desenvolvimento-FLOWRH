import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Shield,
  Building,
  Plus,
  Users,
  CheckCircle,
  ArrowRight,
  PowerOff,
  CalendarClock,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  X,
  CreditCard,
  Clock,
  Info,
  Sliders,
  UserPlus,
  Globe,
  ShieldCheck,
  History
} from "lucide-react";
import { Company, UserProfile, UserRole, SupportAuditLog } from "../types";
import { ActionPromptModal } from "../components/ActionPromptModal";
import { apiFetch } from "../services/apiClient";

interface SuperAdminProps {
  companies: Company[];
  users: UserProfile[];
  onAddCompany: (
    company: Company,
    initialAdmin?: { name: string; email: string }
  ) =>
    | Promise<{
        ok: boolean;
        company?: Company;
        initialAdmin?: UserProfile;
        temporaryPassword?: string;
        error?: string;
      }>
    | void;
  onUpdateCompany?: (company: Company) => void;
  activeCompanyId?: string;
  onSwitchCompany?: (id: string) => void;
  onNavigateTab?: (tab: string) => void;
}

export const SuperAdmin: React.FC<SuperAdminProps> = ({
  companies,
  users,
  onAddCompany,
  onUpdateCompany,
  activeCompanyId,
  onSwitchCompany,
  onNavigateTab
}) => {
  // Provisioning form state
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [segment, setSegment] = useState("Tecnologia & Inovação");
  const [planName, setPlanName] = useState("Enterprise");
  const [maxSeats, setMaxSeats] = useState<number>(100);
  const [restrictEmailDomain, setRestrictEmailDomain] = useState<boolean>(false);
  const [initialAdminName, setInitialAdminName] = useState("");
  const [initialAdminEmail, setInitialAdminEmail] = useState("");
  const [logoUrl] = useState(
    "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120"
  );
  const [provisioning, setProvisioning] = useState(false);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [successDetail, setSuccessDetail] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Status Filter state
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "scheduled" | "inactive">("all");

  // Governance Modal state
  const [governanceCompany, setGovernanceCompany] = useState<Company | null>(null);
  const [govPlan, setGovPlan] = useState("Enterprise");
  const [govMaxSeats, setGovMaxSeats] = useState<number>(100);
  const [govDomain, setGovDomain] = useState("");
  const [govRestrictDomain, setGovRestrictDomain] = useState(false);

  // Support Audit Logs
  const [supportLogs, setSupportLogs] = useState<SupportAuditLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Inactivation & Subscription Modal State
  const [modalCompany, setModalCompany] = useState<Company | null>(null);
  const [modalMode, setModalMode] = useState<"immediate" | "scheduled">("scheduled");
  const [modalDate, setModalDate] = useState("");
  const [modalReason, setModalReason] = useState("Cancelamento Solicitado pelo Cliente");
  const [modalNotes, setModalNotes] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  const [quickInactivateCompany, setQuickInactivateCompany] = useState<Company | null>(null);

  const fetchSupportLogs = React.useCallback(async () => {
    setLoadingLogs(true);
    try {
      const res = await apiFetch("/api/superadmin/support-logs");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.logs)) {
          setSupportLogs(data.logs);
        }
      }
    } catch {
      // ignore
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  React.useEffect(() => {
    fetchSupportLogs();
  }, [fetchSupportLogs, activeCompanyId]);

  const handleOpenGovernanceModal = (comp: Company) => {
    setGovernanceCompany(comp);
    setGovPlan(comp.planName || "Enterprise");
    setGovMaxSeats(comp.maxSeats || 100);
    setGovDomain(comp.domain || "");
    setGovRestrictDomain(Boolean(comp.restrictEmailDomain));
  };

  const handleSaveGovernance = (e: React.FormEvent) => {
    e.preventDefault();
    if (!governanceCompany) return;
    const updated: Company = {
      ...governanceCompany,
      planName: govPlan,
      maxSeats: Math.max(1, Number(govMaxSeats) || 50),
      domain: govDomain.trim().toLowerCase() || undefined,
      restrictEmailDomain: govRestrictDomain
    };
    onUpdateCompany?.(updated);
    showToast(`Governança de "${updated.name}" atualizada (${updated.maxSeats} licenças).`);
    setGovernanceCompany(null);
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const todayStr = new Date().toISOString().slice(0, 10);

  // Helper to determine accurate status
  const getCompanyStatusInfo = (comp: Company) => {
    const isExplicitlyInactive = comp.active === false;
    const hasPassedScheduledDate = Boolean(comp.inactivationDate && todayStr >= comp.inactivationDate);
    const isInactive = isExplicitlyInactive || hasPassedScheduledDate;
    const isScheduled = !isInactive && Boolean(comp.inactivationDate && todayStr < comp.inactivationDate);
    const isActive = !isInactive && !isScheduled;

    let daysUntil = 0;
    if (comp.inactivationDate) {
      const target = new Date(comp.inactivationDate + "T00:00:00");
      const now = new Date();
      now.setHours(0, 0, 0, 0);
      daysUntil = Math.max(0, Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
    }

    return {
      isInactive,
      isScheduled,
      isActive,
      daysUntil,
      statusLabel: isInactive ? "Inativa" : isScheduled ? "Inativação Agendada" : "Ativa"
    };
  };

  const formatDateBR = (dateStr?: string) => {
    if (!dateStr) return "";
    const parts = dateStr.split("-");
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  };

  // Metrics
  const totalCount = companies.length;
  const activeCount = companies.filter((c) => getCompanyStatusInfo(c).isActive).length;
  const scheduledCount = companies.filter((c) => getCompanyStatusInfo(c).isScheduled).length;
  const inactiveCount = companies.filter((c) => getCompanyStatusInfo(c).isInactive).length;

  const filteredCompanies = companies.filter((comp) => {
    const status = getCompanyStatusInfo(comp);
    if (filterStatus === "active") return status.isActive;
    if (filterStatus === "scheduled") return status.isScheduled;
    if (filterStatus === "inactive") return status.isInactive;
    return true;
  });

  const handleOpenSubscriptionModal = (comp: Company, preferredMode?: "immediate" | "scheduled") => {
    setModalCompany(comp);
    // If already scheduled, preset that mode and date
    if (comp.inactivationDate && getCompanyStatusInfo(comp).isScheduled) {
      setModalMode("scheduled");
      setModalDate(comp.inactivationDate);
    } else {
      setModalMode(preferredMode || (comp.active === false ? "immediate" : "scheduled"));
      // Default scheduled date to 30 days ahead
      const nextMonth = new Date();
      nextMonth.setDate(nextMonth.getDate() + 30);
      setModalDate(nextMonth.toISOString().slice(0, 10));
    }
    setModalReason(comp.inactivationReason || "Cancelamento Solicitado pelo Cliente");
    setModalNotes("");
    setModalError(null);
  };

  const handleSaveModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalCompany) return;
    setModalError(null);

    if (modalMode === "immediate") {
      const updated: Company = {
        ...modalCompany,
        active: false,
        inactivationDate: todayStr,
        inactivationReason: modalReason + (modalNotes ? ` - Obs: ${modalNotes}` : "")
      };
      onUpdateCompany?.(updated);
      showToast(`A empresa "${modalCompany.name}" foi inativada imediatamente.`);
    } else {
      if (!modalDate) {
        setModalError("Por favor, selecione uma data válida para a inativação da assinatura.");
        return;
      }
      const updated: Company = {
        ...modalCompany,
        active: true,
        inactivationDate: modalDate,
        inactivationReason: modalReason + (modalNotes ? ` - Obs: ${modalNotes}` : "")
      };
      onUpdateCompany?.(updated);
      showToast(
        `Inativação da assinatura de "${modalCompany.name}" agendada para ${formatDateBR(modalDate)}.`
      );
    }

    setModalCompany(null);
  };

  const handleQuickInactivate = (comp: Company) => {
    setQuickInactivateCompany(comp);
  };

  const handleConfirmQuickInactivate = () => {
    if (!quickInactivateCompany) return;
    const comp = quickInactivateCompany;
    const updated: Company = {
      ...comp,
      active: false,
      inactivationDate: todayStr,
      inactivationReason: "Inativação manual imediata pelo Super Admin"
    };
    onUpdateCompany?.(updated);
    showToast(`A empresa "${comp.name}" foi inativada.`);
    setQuickInactivateCompany(null);
  };

  const handleReactivate = (comp: Company) => {
    const updated: Company = {
      ...comp,
      active: true,
      inactivationDate: undefined,
      inactivationReason: undefined
    };
    onUpdateCompany?.(updated);
    showToast(`A empresa "${comp.name}" foi reativada com sucesso! Acesso normalizado.`);
    setModalCompany(null);
  };

  const handleCancelScheduledInactivation = (comp: Company) => {
    const updated: Company = {
      ...comp,
      active: true,
      inactivationDate: undefined,
      inactivationReason: undefined
    };
    onUpdateCompany?.(updated);
    showToast(`O agendamento de inativação de "${comp.name}" foi cancelado. A assinatura permanece ativa.`);
    setModalCompany(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProvisionError(null);
    setSuccessDetail(null);
    if (!name.trim() || !domain.trim()) return;

    const cleanAdminName = initialAdminName.trim();
    const cleanAdminEmail = initialAdminEmail.trim().toLowerCase();
    if ((cleanAdminName && !cleanAdminEmail) || (!cleanAdminName && cleanAdminEmail)) {
      setProvisionError("Informe tanto o nome quanto o e-mail do Administrador de RH inicial.");
      return;
    }

    const newCompany: Company = {
      id: `company-${Date.now()}`,
      name: name.trim(),
      domain: domain.trim().toLowerCase(),
      segment,
      planName,
      maxSeats: Math.max(1, Number(maxSeats) || 50),
      restrictEmailDomain,
      logo_url: logoUrl,
      created_at: new Date().toISOString(),
      active: true
    };

    setProvisioning(true);
    try {
      const res = await onAddCompany(
        newCompany,
        cleanAdminName && cleanAdminEmail
          ? { name: cleanAdminName, email: cleanAdminEmail }
          : undefined
      );

      if (res && !res.ok) {
        setProvisionError(res.error || "Não foi possível provisionar a organização.");
        return;
      }

      setName("");
      setDomain("");
      setInitialAdminName("");
      setInitialAdminEmail("");
      setRestrictEmailDomain(false);

      const detail = res?.initialAdmin
        ? `Organização "${newCompany.name}" criada! Administrador de RH (${res.initialAdmin.email}) provisionado com senha temporária "${res.temporaryPassword || "gerada no servidor"}" (troca obrigatória no 1º acesso).`
        : `Organização "${newCompany.name}" provisionada com isolamento de dados e canal geral criado!`;

      setSuccessDetail(detail);
      showToast(`Nova empresa "${newCompany.name}" provisionada com sucesso!`);
    } finally {
      setProvisioning(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
      className="space-y-6 select-none"
    >
      {/* Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-5 right-5 z-60 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-3 text-xs font-semibold"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Banner */}
      <div className="bg-slate-900 text-white p-6 rounded-3xl shadow-lg flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="space-y-1">
          <span className="text-xs text-purple-300 font-bold uppercase tracking-wider flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-purple-400" /> Painel de Controle Multi-Tenant Super Admin
          </span>
          <h2 className="text-2xl font-black">Gestão Global & Controle de Assinaturas</h2>
          <p className="text-xs text-slate-300">
            Gerencie o ciclo de vida das empresas clientes, configure inativações imediatas ou agende o encerramento da assinatura por data de contrato.
          </p>
        </div>

        {/* Global Subscription Metrics */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="bg-slate-800/90 border border-slate-700 px-4 py-2.5 rounded-2xl text-center min-w-[90px]">
            <span className="text-[9px] text-slate-400 uppercase font-bold tracking-wider block">
              Total
            </span>
            <span className="text-xl font-black text-white">{totalCount}</span>
          </div>
          <div className="bg-emerald-950/60 border border-emerald-800/60 px-4 py-2.5 rounded-2xl text-center min-w-[90px]">
            <span className="text-[9px] text-emerald-400 uppercase font-bold tracking-wider block">
              Ativas
            </span>
            <span className="text-xl font-black text-emerald-400">{activeCount}</span>
          </div>
          <div className="bg-amber-950/60 border border-amber-800/60 px-4 py-2.5 rounded-2xl text-center min-w-[90px]">
            <span className="text-[9px] text-amber-400 uppercase font-bold tracking-wider block">
              Agendadas
            </span>
            <span className="text-xl font-black text-amber-400">{scheduledCount}</span>
          </div>
          <div className="bg-rose-950/60 border border-rose-800/60 px-4 py-2.5 rounded-2xl text-center min-w-[90px]">
            <span className="text-[9px] text-rose-400 uppercase font-bold tracking-wider block">
              Inativas
            </span>
            <span className="text-xl font-black text-rose-400">{inactiveCount}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Tenants List Column (Targeted element) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
            <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <Building className="w-4 h-4 text-purple-600" />
                  <span>Organizações Cadastradas</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Controle de acesso, isolamento RLS e status da assinatura de cada organização.
                </p>
              </div>

              {/* Status Filter Tabs */}
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setFilterStatus("all")}
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    filterStatus === "all"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Todas ({totalCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus("active")}
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    filterStatus === "active"
                      ? "bg-emerald-500 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Ativas ({activeCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus("scheduled")}
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    filterStatus === "scheduled"
                      ? "bg-amber-500 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Agendadas ({scheduledCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus("inactive")}
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    filterStatus === "inactive"
                      ? "bg-rose-500 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Inativas ({inactiveCount})
                </button>
              </div>
            </div>

            <div className="space-y-3.5">
              {filteredCompanies.length === 0 ? (
                <div className="text-center py-10 text-slate-400 text-xs">
                  Nenhuma organização encontrada para o filtro selecionado.
                </div>
              ) : (
                filteredCompanies.map((comp) => {
                  const compActiveSeats = users.filter(
                    (u) => u.company_id === comp.id && u.active !== false && u.role !== UserRole.SUPER_ADMIN
                  ).length;
                  const compMaxSeats = comp.maxSeats && comp.maxSeats > 0 ? comp.maxSeats : 50;
                  const seatPercent = Math.min(100, Math.round((compActiveSeats / compMaxSeats) * 100));
                  const isCurrentActiveTenant = activeCompanyId === comp.id;
                  const { isInactive, isScheduled, isActive, daysUntil } = getCompanyStatusInfo(comp);

                  return (
                    <div
                      key={comp.id}
                      className={`p-4 rounded-2xl border transition flex flex-col gap-3.5 ${
                        isCurrentActiveTenant
                          ? "bg-purple-50/40 border-purple-300 shadow-xs ring-1 ring-purple-200"
                          : isInactive
                          ? "bg-rose-50/20 border-rose-200 hover:bg-rose-50/40"
                          : isScheduled
                          ? "bg-amber-50/20 border-amber-200 hover:bg-amber-50/40"
                          : "bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/60"
                      }`}
                    >
                      {/* Top Row: Logo, Name, Domain, Badges */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <img
                            src={comp.logo_url}
                            alt={comp.name}
                            className={`w-11 h-11 rounded-xl object-cover border shrink-0 ${
                              isInactive ? "grayscale border-rose-200 opacity-70" : "border-slate-200"
                            }`}
                          />
                          <div>
                            <div className="font-bold text-slate-900 text-xs flex items-center gap-2 flex-wrap">
                              <span>{comp.name}</span>
                              {isCurrentActiveTenant && (
                                <span className="text-[9px] font-black uppercase text-purple-700 bg-purple-100 border border-purple-200 px-1.5 py-0.5 rounded">
                                  Ativa no Suporte
                                </span>
                              )}
                              {comp.planName && (
                                <span className="text-[9px] font-bold uppercase text-slate-600 bg-slate-200/70 px-1.5 py-0.5 rounded">
                                  {comp.planName}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono flex items-center gap-1.5 flex-wrap">
                              <span>{comp.domain || "sem domínio"}</span>
                              {comp.restrictEmailDomain && (
                                <span className="inline-flex items-center gap-0.5 text-[9px] font-sans font-bold text-[#0043FF] bg-blue-50 border border-blue-200 px-1.5 py-0.2 rounded">
                                  <ShieldCheck className="w-2.5 h-2.5" /> Domínio Restrito
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 font-medium">{comp.segment}</div>
                          </div>
                        </div>

                        {/* Status Badges */}
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          {isActive && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              Assinatura Ativa
                            </span>
                          )}
                          {isScheduled && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-full shadow-2xs">
                              <CalendarClock className="w-3 h-3 text-amber-600" />
                              Inativação em {formatDateBR(comp.inactivationDate)} ({daysUntil}d)
                            </span>
                          )}
                          {isInactive && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                              <PowerOff className="w-3 h-3 text-rose-600" />
                              Empresa Inativa
                            </span>
                          )}

                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              seatPercent >= 100
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : seatPercent >= 80
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : "bg-white text-slate-600 border-slate-200"
                            }`}
                          >
                            {compActiveSeats}/{compMaxSeats} licenças
                          </span>
                        </div>
                      </div>

                      {/* Seat Usage Progress Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-slate-500">
                          <span className="font-semibold">Uso de licenças do plano</span>
                          <span className="font-bold">{seatPercent}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200/80 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              seatPercent >= 100
                                ? "bg-rose-500"
                                : seatPercent >= 80
                                ? "bg-amber-500"
                                : "bg-[#0043FF]"
                            }`}
                            style={{ width: `${seatPercent}%` }}
                          />
                        </div>
                      </div>

                      {/* Informative Sub-banner for Scheduled or Inactive Status */}
                      {isScheduled && (
                        <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-2.5 text-[11px] text-amber-900 flex items-start gap-2">
                          <CalendarClock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="flex-1">
                            <span className="font-bold">Inativação Programada:</span> O acesso desta empresa e seus colaboradores será automaticamente suspenso em{" "}
                            <span className="font-bold underline">{formatDateBR(comp.inactivationDate)}</span> (faltam {daysUntil} dias).
                            {comp.inactivationReason && (
                              <span className="block text-[10px] text-amber-800 mt-0.5">
                                Motivo registrado: <span className="font-medium">{comp.inactivationReason}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {isInactive && (
                        <div className="bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-[11px] text-rose-900 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <div className="flex-1">
                            <span className="font-bold">Empresa Inativada:</span> Nenhum colaborador deste tenant consegue fazer login na plataforma.
                            {comp.inactivationReason && (
                              <span className="block text-[10px] text-rose-800 mt-0.5">
                                Motivo: <span className="font-medium">{comp.inactivationReason}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Action Buttons Row */}
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 flex-wrap">
                        {/* Inactivation & Subscription Controls */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isActive && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleQuickInactivate(comp)}
                                className="text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1"
                                title="Inativar imediatamente o acesso da empresa"
                              >
                                <PowerOff className="w-3 h-3 text-rose-600" />
                                <span>Inativar</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleOpenSubscriptionModal(comp, "scheduled")}
                                className="text-[11px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-2.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1"
                                title="Agendar inativação em data futura para controle de assinatura"
                              >
                                <CalendarClock className="w-3 h-3 text-amber-700" />
                                <span>Agendar Inativação</span>
                              </button>
                            </>
                          )}

                          {isScheduled && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleQuickInactivate(comp)}
                                className="text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1"
                                title="Antecipar e inativar imediatamente"
                              >
                                <PowerOff className="w-3 h-3 text-rose-600" />
                                <span>Inativar Agora</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleOpenSubscriptionModal(comp, "scheduled")}
                                className="text-[11px] font-bold text-amber-800 bg-white hover:bg-amber-50 border border-amber-300 px-2.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1"
                                title="Alterar data de inativação agendada"
                              >
                                <Calendar className="w-3 h-3 text-amber-700" />
                                <span>Alterar Data</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleCancelScheduledInactivation(comp)}
                                className="text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1"
                                title="Cancelar agendamento e manter assinatura ativa"
                              >
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                <span>Cancelar Agendamento</span>
                              </button>
                            </>
                          )}

                          {isInactive && (
                            <button
                              type="button"
                              onClick={() => handleReactivate(comp)}
                              className="text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 shadow-sm"
                              title="Reativar empresa e restabelecer login dos colaboradores"
                            >
                              <RotateCcw className="w-3 h-3 text-white" />
                              <span>Reativar Empresa</span>
                            </button>
                          )}
                        </div>

                        {/* Tenant Switcher & Governance for Flow Support */}
                        <div className="flex items-center gap-1.5 ml-auto">
                          <button
                            type="button"
                            onClick={() => handleOpenGovernanceModal(comp)}
                            className="text-[11px] font-bold text-slate-700 hover:text-[#0043FF] bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-200 px-2.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1"
                            title="Configurar limite de licenças e restrição de domínio"
                          >
                            <Sliders className="w-3 h-3" />
                            <span>Governança</span>
                          </button>

                          {isCurrentActiveTenant ? (
                            <button
                              type="button"
                              onClick={() => onNavigateTab?.("dashboard")}
                              className="text-[11px] font-bold text-purple-700 bg-purple-100 hover:bg-purple-200 px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1"
                            >
                              <span>Abrir Painel</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                onSwitchCompany?.(comp.id);
                                onNavigateTab?.("dashboard");
                              }}
                              className="text-[11px] font-bold text-slate-700 hover:text-purple-700 bg-white hover:bg-purple-50 border border-slate-200 hover:border-purple-200 px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1 shadow-2xs"
                              title="Selecionar esta organização para suporte técnico"
                            >
                              <span>Acessar p/ Ajustes</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Auditoria de Acessos do Suporte (Super Admin) */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <History className="w-4 h-4 text-purple-600" />
                  <span>Auditoria de Acessos do Suporte</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Registro histórico das trocas de contexto realizadas pela equipe Super Admin.
                </p>
              </div>
              <span className="text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 px-2.5 py-1 rounded-full">
                {supportLogs.length} registro(s)
              </span>
            </div>

            {loadingLogs ? (
              <p className="text-xs text-slate-400 text-center py-4">Carregando trilha de auditoria...</p>
            ) : supportLogs.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-4">
                Nenhuma alternância de organização registrada ainda nesta instância.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {supportLogs.slice(0, 15).map((log) => (
                  <div key={log.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 truncate">
                        {log.admin_name}{" "}
                        <span className="font-normal text-slate-500">acessou</span>{" "}
                        <span className="text-purple-700">{log.target_company_name}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{log.action}</div>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {new Date(log.timestamp).toLocaleString("pt-BR", {
                        dateStyle: "short",
                        timeStyle: "short"
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Create Tenant Sidebar */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
            <h3 className="font-bold text-slate-900 text-sm border-b border-slate-100 pb-3 flex items-center justify-between">
              <span>Provisionar Novo Tenant (Empresa)</span>
              <Plus className="w-4 h-4 text-slate-400" />
            </h3>

            {successDetail && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded-xl text-xs font-semibold flex items-start gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{successDetail}</span>
              </div>
            )}

            {provisionError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 p-3 rounded-xl text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{provisionError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Nome da Organização
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: TechCorp Soluções"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-[#0043FF] focus:outline-none"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Domínio Corporativo
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="techcorp.com.br"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-[#0043FF] focus:outline-none"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Segmento
                  </label>
                  <input
                    type="text"
                    required
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-[#0043FF] focus:outline-none"
                    value={segment}
                    onChange={(e) => setSegment(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Plano
                  </label>
                  <select
                    value={planName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPlanName(val);
                      if (val === "Starter") setMaxSeats(25);
                      else if (val === "Growth") setMaxSeats(100);
                      else if (val === "Enterprise") setMaxSeats(500);
                    }}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 bg-white font-semibold focus:border-[#0043FF] focus:outline-none"
                  >
                    <option value="Starter">Starter (25)</option>
                    <option value="Growth">Growth (100)</option>
                    <option value="Enterprise">Enterprise (500)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Limite de Licenças
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    required
                    value={maxSeats}
                    onChange={(e) => setMaxSeats(Number(e.target.value))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 font-bold focus:border-[#0043FF] focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restrictEmailDomain}
                  onChange={(e) => setRestrictEmailDomain(e.target.checked)}
                  className="mt-0.5 accent-[#0043FF]"
                />
                <span className="text-[11px] text-slate-700 leading-snug">
                  <strong className="block text-slate-900">Restringir e-mails ao domínio corporativo</strong>
                  Permite cadastrar ou convidar apenas e-mails terminados em{" "}
                  <span className="font-mono font-bold">@{domain.trim() || "empresa.com.br"}</span>.
                </span>
              </label>

              {/* 1º Administrador de RH */}
              <div className="p-3.5 rounded-2xl bg-blue-50/50 border border-blue-100 space-y-3">
                <div className="flex items-center gap-1.5 text-[#0043FF] font-bold text-[11px]">
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>1º Administrador de RH (Opcional / Recomendado)</span>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Nome do Gestor de RH
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Fernanda Lima"
                    className="w-full border border-blue-200 bg-white rounded-xl px-3 py-2 focus:border-[#0043FF] focus:outline-none"
                    value={initialAdminName}
                    onChange={(e) => setInitialAdminName(e.target.value)}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    E-mail do Gestor de RH
                  </label>
                  <input
                    type="email"
                    placeholder={`rh@${domain.trim() || "techcorp.com.br"}`}
                    className="w-full border border-blue-200 bg-white rounded-xl px-3 py-2 focus:border-[#0043FF] focus:outline-none"
                    value={initialAdminEmail}
                    onChange={(e) => setInitialAdminEmail(e.target.value)}
                  />
                </div>

                <p className="text-[10px] text-blue-800/80 leading-relaxed">
                  Provisiona automaticamente a conta Gestor de RH com senha temporária única (troca obrigatória no 1º acesso) e cria o canal geral da empresa.
                </p>
              </div>

              <button
                type="submit"
                disabled={provisioning}
                className="w-full bg-slate-900 hover:bg-black disabled:opacity-50 text-white font-bold py-3 rounded-xl transition shadow flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />{" "}
                {provisioning ? "Provisionando..." : "Provisionar Tenant"}
              </button>
            </form>
          </div>

          {/* Quick Guidance Box */}
          <div className="bg-blue-50/60 border border-blue-100 rounded-2xl p-5 text-xs text-blue-900 space-y-2">
            <div className="font-bold flex items-center gap-1.5 text-blue-800">
              <Info className="w-4 h-4 text-blue-600" />
              <span>Regras de Inativação & Assinatura</span>
            </div>
            <ul className="list-disc pl-4 space-y-1 text-[11px] text-blue-800/90 leading-relaxed">
              <li>
                <strong>Inativação Imediata:</strong> Corta o acesso instantâneo de colaboradores ao sistema.
              </li>
              <li>
                <strong>Inativação Agendada:</strong> Mantém a empresa ativa até a data contratual estipulada. Ao atingir o dia, o acesso é automaticamente suspenso.
              </li>
              <li>
                <strong>Suporte Flow:</strong> O usuário Super Admin mantém acesso irrestrito para inspeções e reativações a qualquer momento.
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Modal: Controle de Assinatura & Inativação */}
      <AnimatePresence>
        {modalCompany && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden border border-slate-100"
            >
              {/* Modal Header */}
              <div className="bg-slate-900 text-white p-5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-400/30 flex items-center justify-center">
                    <CalendarClock className="w-5 h-5 text-purple-300" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-white">
                      Controle de Assinatura & Inativação
                    </h3>
                    <p className="text-[11px] text-slate-300">
                      Organização: <span className="font-bold text-white">{modalCompany.name}</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setModalCompany(null)}
                  className="text-slate-400 hover:text-white transition p-1 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <form onSubmit={handleSaveModal} className="p-6 space-y-5">
                {/* Mode Selector */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                    Tipo de Ação da Assinatura:
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label
                      className={`border-2 rounded-2xl p-3.5 cursor-pointer flex flex-col gap-1 transition ${
                        modalMode === "immediate"
                          ? "border-rose-500 bg-rose-50/40 text-rose-900 shadow-xs"
                          : "border-slate-200 hover:border-slate-300 text-slate-700"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs flex items-center gap-1.5">
                          <PowerOff className="w-4 h-4 text-rose-600" />
                          Inativar Imediatamente
                        </span>
                        <input
                          type="radio"
                          name="inactivationMode"
                          checked={modalMode === "immediate"}
                          onChange={() => setModalMode("immediate")}
                          className="accent-rose-600"
                        />
                      </div>
                      <span className="text-[10px] text-slate-500 leading-tight">
                        Bloqueia o acesso de todos os colaboradores agora mesmo.
                      </span>
                    </label>

                    <label
                      className={`border-2 rounded-2xl p-3.5 cursor-pointer flex flex-col gap-1 transition ${
                        modalMode === "scheduled"
                          ? "border-amber-500 bg-amber-50/40 text-amber-900 shadow-xs"
                          : "border-slate-200 hover:border-slate-300 text-slate-700"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs flex items-center gap-1.5">
                          <CalendarClock className="w-4 h-4 text-amber-600" />
                          Agendar Inativação
                        </span>
                        <input
                          type="radio"
                          name="inactivationMode"
                          checked={modalMode === "scheduled"}
                          onChange={() => setModalMode("scheduled")}
                          className="accent-amber-600"
                        />
                      </div>
                      <span className="text-[10px] text-slate-500 leading-tight">
                        Define uma data limite (término do contrato/assinatura).
                      </span>
                    </label>
                  </div>
                </div>

                {/* Date Picker (Shown when scheduled) */}
                {modalMode === "scheduled" && (
                  <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 space-y-2">
                    <label className="block text-[11px] font-bold text-amber-900 flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-amber-700" />
                      <span>Data de Inativação da Assinatura:</span>
                    </label>
                    <input
                      type="date"
                      required
                      min={todayStr}
                      value={modalDate}
                      onChange={(e) => setModalDate(e.target.value)}
                      className="w-full bg-white border border-amber-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer shadow-xs"
                    />
                    <p className="text-[10px] text-amber-800">
                      O sistema permitirá o acesso normal aos colaboradores até as 23:59 desta data. A partir do dia seguinte, o acesso será bloqueado.
                    </p>
                  </div>
                )}

                {/* Reason Selection */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Motivo da Inativação / Suspensão:
                  </label>
                  <select
                    value={modalReason}
                    onChange={(e) => setModalReason(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-800 focus:outline-none focus:border-purple-600 bg-white cursor-pointer"
                  >
                    <option value="Cancelamento Solicitado pelo Cliente">
                      Cancelamento Solicitado pelo Cliente
                    </option>
                    <option value="Término do Período de Testes (Trial)">
                      Término do Período de Testes (Trial)
                    </option>
                    <option value="Inadimplência / Pendência Financeira">
                      Inadimplência / Pendência Financeira
                    </option>
                    <option value="Fim de Vigência do Contrato">
                      Fim de Vigência do Contrato
                    </option>
                    <option value="Não Renovação de Licenças">
                      Não Renovação de Licenças
                    </option>
                    <option value="Ajuste Administrativo pelo Suporte Flow">
                      Ajuste Administrativo pelo Suporte Flow
                    </option>
                  </select>
                </div>

                {/* Optional Internal Notes */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Observações Internas (Opcional):
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Ex: Chamado #8492 - Cliente solicitou encerramento ao final do mês."
                    value={modalNotes}
                    onChange={(e) => setModalNotes(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-700 focus:outline-none focus:border-purple-600 resize-none"
                  />
                </div>

                {modalError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{modalError}</span>
                  </div>
                )}

                {/* Actions Footer */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
                  {modalCompany.active === false || modalCompany.inactivationDate ? (
                    <button
                      type="button"
                      onClick={() => handleReactivate(modalCompany)}
                      className="text-xs font-bold text-emerald-700 hover:bg-emerald-50 border border-emerald-300 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Reativar Empresa</span>
                    </button>
                  ) : (
                    <div />
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setModalCompany(null)}
                      className="text-xs font-bold text-slate-600 hover:bg-slate-100 px-4 py-2.5 rounded-xl transition cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className={`text-xs font-bold text-white px-5 py-2.5 rounded-xl transition cursor-pointer shadow-md flex items-center gap-1.5 ${
                        modalMode === "immediate"
                          ? "bg-rose-600 hover:bg-rose-700 shadow-rose-600/20"
                          : "bg-amber-600 hover:bg-amber-700 shadow-amber-600/20"
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {modalMode === "immediate" ? "Confirmar Inativação" : "Salvar Agendamento"}
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal: Governança do Tenant (Licenças & Política de Domínio) */}
      <AnimatePresence>
        {governanceCompany && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white rounded-3xl shadow-2xl max-w-md w-full overflow-hidden border border-slate-100"
            >
              <div className="bg-slate-900 text-white p-5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center">
                    <Sliders className="w-4 h-4 text-blue-300" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black">Governança do Tenant</h3>
                    <p className="text-[11px] text-slate-300">{governanceCompany.name}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGovernanceCompany(null)}
                  className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveGovernance} className="p-6 space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Plano Contratado
                    </label>
                    <select
                      value={govPlan}
                      onChange={(e) => setGovPlan(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 bg-white font-semibold focus:border-[#0043FF] focus:outline-none"
                    >
                      <option value="Starter">Starter</option>
                      <option value="Growth">Growth</option>
                      <option value="Enterprise">Enterprise</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Limite de Licenças (Seats)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      required
                      value={govMaxSeats}
                      onChange={(e) => setGovMaxSeats(Number(e.target.value))}
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 font-bold focus:border-[#0043FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 flex items-center gap-1">
                    <Globe className="w-3.5 h-3.5 text-[#0043FF]" /> Domínio Corporativo
                  </label>
                  <input
                    type="text"
                    placeholder="empresa.com.br"
                    value={govDomain}
                    onChange={(e) => setGovDomain(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-blue-50/50 border border-blue-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={govRestrictDomain}
                    onChange={(e) => setGovRestrictDomain(e.target.checked)}
                    className="mt-0.5 accent-[#0043FF]"
                  />
                  <span className="text-[11px] text-slate-700 leading-snug">
                    <strong className="block text-slate-900">Exigir e-mail do domínio corporativo</strong>
                    Bloqueia novos cadastros, convites e importações CSV com e-mails de domínios externos.
                  </span>
                </label>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setGovernanceCompany(null)}
                    className="px-4 py-2 rounded-xl font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-[#0043FF] hover:bg-blue-700 text-white font-bold shadow-sm cursor-pointer"
                  >
                    Salvar Governança
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal de Confirmação de Inativação Imediata */}
      <ActionPromptModal
        isOpen={Boolean(quickInactivateCompany)}
        onClose={() => setQuickInactivateCompany(null)}
        onConfirm={handleConfirmQuickInactivate}
        title="Inativar Organização Imediatamente"
        description={
          quickInactivateCompany
            ? `Deseja realmente inativar a empresa "${quickInactivateCompany.name}" imediatamente? Todos os colaboradores logados terão suas sessões encerradas na hora.`
            : ""
        }
        mode="confirm"
        variant="danger"
        confirmLabel="Inativar Agora"
      />
    </motion.div>
  );
};
