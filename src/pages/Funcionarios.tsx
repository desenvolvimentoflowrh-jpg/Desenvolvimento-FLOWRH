import React, { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Users,
  Search,
  UserPlus,
  Mail,
  Award,
  Edit2,
  Trash2,
  CheckCircle,
  X,
  Send,
  Calendar,
  Filter,
  Clock,
  ArrowUp,
  ArrowDown,
  Plus,
  History,
  Loader2,
  Upload,
  Copy,
  Check,
  RefreshCw,
  Ban,
  ShieldCheck,
  AlertTriangle,
  Unlock,
  Link2,
  Download
} from "lucide-react";
import { UserProfile, UserRole, Invitation, Company } from "../types";
import { useUserPresence } from "../hooks/useUserPresence";
import { AvatarWithStatus } from "../components/AvatarWithStatus";
import { Modal } from "../components/Modal";
import {
  BulkImportUsersModal,
  downloadEmployeesCsvTemplate
} from "../components/BulkImportUsersModal";
import { UserCheck, ExternalLink } from "lucide-react";
import { apiFetch } from "../services/apiClient";

interface FuncionariosProps {
  currentUser: UserProfile;
  users: UserProfile[];
  invitations: Invitation[];
  posts: any[];
  activeCompanyId: string;
  activeCompany?: Company;
  onAddUser: (
    user: UserProfile
  ) => Promise<{ ok: boolean; user?: UserProfile; temporaryPassword?: string; error?: string }> | void;
  onUpdateUser: (user: UserProfile) => Promise<{ ok: boolean; user?: UserProfile; error?: string }> | void;
  onUnlockUser?: (userId: string) => Promise<{ ok: boolean; error?: string }> | void;
  onDeleteUser: (userId: string) => void;
  onAddInvitation: (
    invitation: Partial<Invitation> & { expiresInHours?: number }
  ) => Promise<{ ok: boolean; invitation?: Invitation; error?: string }> | void;
  onResendInvitation?: (
    invitationId: string,
    expiresInHours?: number
  ) => Promise<{ ok: boolean; invitation?: Invitation; error?: string }> | void;
  onRevokeInvitation?: (invitationId: string) => Promise<{ ok: boolean; error?: string }> | void;
  onSyncDatabase?: () => void;
  onEditUserClick: (user: UserProfile) => void;
  onOpenOnboardingForUser?: (user: UserProfile) => void;
}

interface PontoGestaoItem {
  userId: string;
  name: string;
  email: string;
  companyName: string;
  department: string;
  balanceHours: number;
  workedHours?: number;
  expectedHours?: number;
  bankAdjustment?: number;
}

interface BankLog {
  id: string;
  userId: string;
  hours: number;
  description: string;
  type: "credit" | "debit";
  createdAt: string;
  updatedBy: string;
}

function getDefaultDates() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  return {
    start: fmt(firstDay),
    end: fmt(lastDay)
  };
}

export const Funcionarios: React.FC<FuncionariosProps> = ({
  currentUser,
  users,
  invitations,
  posts,
  activeCompanyId,
  activeCompany,
  onAddUser,
  onUpdateUser,
  onUnlockUser,
  onDeleteUser,
  onAddInvitation,
  onResendInvitation,
  onRevokeInvitation,
  onSyncDatabase,
  onEditUserClick,
  onOpenOnboardingForUser
}) => {
  const { getUserPresence } = useUserPresence(currentUser);
  const [searchTerm, setSearchTerm] = useState("");
  const [creationMode, setCreationMode] = useState<"invite" | "direct">("invite");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteDept, setInviteDept] = useState("Operações");
  const [inviteRole, setInviteRole] = useState<UserRole>(UserRole.COLLABORATOR);
  const [inviteExpiresHours, setInviteExpiresHours] = useState<number>(48);
  const [latestInviteLink, setLatestInviteLink] = useState<string | null>(null);
  const [latestTempCredentials, setLatestTempCredentials] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [directName, setDirectName] = useState("");
  const [directEmail, setDirectEmail] = useState("");
  const [directDept, setDirectDept] = useState("Engenharia de Software");
  const [directRole, setDirectRole] = useState<UserRole>(UserRole.COLLABORATOR);
  const [successMsg, setSuccessMsg] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [actionFeedbackError, setActionFeedbackError] = useState<string | null>(null);
  const [submittingForm, setSubmittingForm] = useState(false);
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);

  // Ponto Gestao State
  const defaults = getDefaultDates();
  const [startDate, setStartDate] = useState(defaults.start);
  const [endDate, setEndDate] = useState(defaults.end);
  const [loadingPonto, setLoadingPonto] = useState(false);
  const [pontoMap, setPontoMap] = useState<Record<string, PontoGestaoItem>>({});
  const [sortDirection, setSortDirection] = useState<"desc" | "asc">("desc");

  // Modal State for Bank of Hours
  const [selectedUserForBank, setSelectedUserForBank] = useState<UserProfile | null>(null);
  const [bankLogs, setBankLogs] = useState<BankLog[]>([]);
  const [loadingBankLogs, setLoadingBankLogs] = useState(false);
  const [newLogHours, setNewLogHours] = useState("");
  const [newLogType, setNewLogType] = useState<"credit" | "debit">("credit");
  const [newLogDesc, setNewLogDesc] = useState("");
  const [submittingLog, setSubmittingLog] = useState(false);

  // Onboarding Table State & Filters
  const [onboardingStartDateFilter, setOnboardingStartDateFilter] = useState("");
  const [onboardingEndDateFilter, setOnboardingEndDateFilter] = useState("");
  const [onboardingStatusFilter, setOnboardingStatusFilter] = useState<
    "todos" | "pendente" | "em_andamento" | "concluido"
  >("todos");
  const [onboardingSortField, setOnboardingSortField] = useState<
    "name" | "startDate" | "endDate" | "status"
  >("startDate");
  const [onboardingSortOrder, setOnboardingSortOrder] = useState<"asc" | "desc">("desc");

  // Format date DD/MM/YYYY
  const formatDateBR = (dateStr?: string) => {
    if (!dateStr) return "-";
    try {
      const parts = dateStr.split("-");
      if (parts.length === 3) {
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
      return new Date(dateStr).toLocaleDateString("pt-BR");
    } catch {
      return dateStr;
    }
  };

  const fetchPontoGestao = async (start = startDate, end = endDate) => {
    setLoadingPonto(true);
    try {
      const res = await apiFetch(
        `/api/ponto/gestao?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&companyId=${encodeURIComponent(activeCompanyId)}`
      );
      if (res.ok) {
        const json = await res.json();
        if (json && json.data && Array.isArray(json.data)) {
          const map: Record<string, PontoGestaoItem> = {};
          json.data.forEach((item: PontoGestaoItem) => {
            map[item.userId] = item;
          });
          setPontoMap(map);
        }
      }
    } catch (err) {
      console.warn("Erro ao buscar /api/ponto/gestao:", err);
    } finally {
      setLoadingPonto(false);
    }
  };

  useEffect(() => {
    fetchPontoGestao();
  }, [activeCompanyId]);

  const companyUsers = users.filter((u) => u.company_id === activeCompanyId);
  const companyInvitations = invitations.filter((i) => i.company_id === activeCompanyId);

  // Filtered Onboarding Users
  const filteredOnboardingUsers = companyUsers.filter((u) => {
    const status = u.onboardingStatus || (u.active === false ? "pendente" : "concluido");
    if (onboardingStatusFilter !== "todos" && status !== onboardingStatusFilter) {
      return false;
    }

    const userStartDate = u.onboardingStartDate || u.hire_date;
    if (onboardingStartDateFilter && userStartDate < onboardingStartDateFilter) {
      return false;
    }
    if (onboardingEndDateFilter && userStartDate > onboardingEndDateFilter) {
      return false;
    }

    return true;
  });

  // Sorted Onboarding Users
  const sortedOnboardingUsers = [...filteredOnboardingUsers].sort((a, b) => {
    let fieldA = "";
    let fieldB = "";

    if (onboardingSortField === "name") {
      fieldA = a.name.toLowerCase();
      fieldB = b.name.toLowerCase();
    } else if (onboardingSortField === "startDate") {
      fieldA = a.onboardingStartDate || a.hire_date;
      fieldB = b.onboardingStartDate || b.hire_date;
    } else if (onboardingSortField === "endDate") {
      fieldA = a.onboardingEndDate || "";
      fieldB = b.onboardingEndDate || "";
    } else if (onboardingSortField === "status") {
      fieldA = a.onboardingStatus || (a.active === false ? "pendente" : "concluido");
      fieldB = b.onboardingStatus || (b.active === false ? "pendente" : "concluido");
    }

    if (fieldA < fieldB) return onboardingSortOrder === "asc" ? -1 : 1;
    if (fieldA > fieldB) return onboardingSortOrder === "asc" ? 1 : -1;
    return 0;
  });

  const toggleOnboardingSort = (field: "name" | "startDate" | "endDate" | "status") => {
    if (onboardingSortField === field) {
      setOnboardingSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setOnboardingSortField(field);
      setOnboardingSortOrder("asc");
    }
  };

  const filteredUsers = companyUsers.filter(
    (u) =>
      u.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.department.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const getBalanceForUser = (user: UserProfile): number => {
    if (pontoMap[user.id] !== undefined) {
      return pontoMap[user.id].balanceHours;
    }
    return user.points_balance || 0;
  };

  const sortedUsers = [...filteredUsers].sort((a, b) => {
    const balA = getBalanceForUser(a);
    const balB = getBalanceForUser(b);
    return sortDirection === "desc" ? balB - balA : balA - balB;
  });

  const formatBalanceHours = (hours: number) => {
    const sign = hours > 0 ? "+" : hours < 0 ? "-" : "";
    const absHours = Math.abs(hours).toFixed(2);
    return `${sign}${absHours} h`;
  };

  const getBalanceBadgeClass = (hours: number) => {
    if (hours > 0) {
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    } else if (hours < 0) {
      return "bg-rose-50 text-rose-700 border-rose-200";
    } else {
      return "bg-slate-100 text-slate-600 border-slate-200";
    }
  };

  const handleOpenBankModal = async (user: UserProfile) => {
    setSelectedUserForBank(user);
    setLoadingBankLogs(true);
    setNewLogHours("");
    setNewLogDesc("");
    try {
      const res = await apiFetch(`/api/ponto/banco-horas/${user.id}`);
      if (res.ok) {
        const json = await res.json();
        setBankLogs(json.logs || []);
      }
    } catch (err) {
      console.warn("Erro ao buscar logs do banco de horas:", err);
    } finally {
      setLoadingBankLogs(false);
    }
  };

  const handleAddBankLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserForBank || !newLogHours) return;

    setSubmittingLog(true);
    try {
      const res = await apiFetch("/api/ponto/banco-horas", {
        method: "POST",
        body: JSON.stringify({
          userId: selectedUserForBank.id,
          hours: newLogHours,
          type: newLogType,
          description: newLogDesc,
          updatedBy: currentUser.name
        })
      });

      if (res.ok) {
        const json = await res.json();
        setBankLogs(json.logs || []);
        setNewLogHours("");
        setNewLogDesc("");
        fetchPontoGestao(startDate, endDate);
      }
    } catch (err) {
      console.error("Erro ao adicionar lançamento:", err);
    } finally {
      setSubmittingLog(false);
    }
  };

  const handleDeleteBankLog = async (logId: string) => {
    if (!selectedUserForBank) return;
    try {
      const res = await apiFetch(`/api/ponto/banco-horas/${logId}`, {
        method: "DELETE"
      });
      if (res.ok) {
        setBankLogs((prev) => prev.filter((l) => l.id !== logId));
        fetchPontoGestao(startDate, endDate);
      }
    } catch (err) {
      console.error("Erro ao deletar lançamento:", err);
    }
  };

  const buildInviteUrl = (token?: string) => {
    if (!token) return "";
    return `${window.location.origin}/?invite=${encodeURIComponent(token)}`;
  };

  const handleCopyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2500);
    } catch {
      // fallback silently
    }
  };

  const activeSeatCount = companyUsers.filter(
    (u) => u.active !== false && u.role !== UserRole.SUPER_ADMIN
  ).length;
  const maxSeats = activeCompany?.maxSeats && activeCompany.maxSeats > 0 ? activeCompany.maxSeats : null;
  const seatUsagePercent = maxSeats ? Math.min(100, Math.round((activeSeatCount / maxSeats) * 100)) : 0;

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setFormError(null);
    setSuccessMsg("");
    setLatestInviteLink(null);
    setLatestTempCredentials(null);
    setSubmittingForm(true);

    try {
      const emailClean = inviteEmail.trim().toLowerCase();
      const res = await onAddInvitation({
        company_id: activeCompanyId,
        email: emailClean,
        department: inviteDept.trim() || "Operações",
        role: inviteRole,
        expiresInHours: inviteExpiresHours
      });

      if (res && !res.ok) {
        setFormError(res.error || "Não foi possível gerar o convite.");
        return;
      }

      const generatedUrl = buildInviteUrl(res?.invitation?.token);
      setLatestInviteLink(generatedUrl || null);
      setInviteEmail("");
      setSuccessMsg(`Link único de ativação gerado com validade de ${inviteExpiresHours}h!`);
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleCreateDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directName.trim() || !directEmail.trim()) return;
    setFormError(null);
    setSuccessMsg("");
    setSubmittingForm(true);

    try {
      const todayStr = new Date().toISOString().split("T")[0];
      const newUser: UserProfile = {
        id: `u-${Date.now()}`,
        name: directName.trim(),
        email: directEmail.trim().toLowerCase(),
        role: directRole,
        department: directDept,
        company_id: activeCompanyId,
        hire_date: todayStr,
        avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(directName.trim())}&background=0043FF&color=fff`,
        active_streak: 1,
        points_balance: 0,
        active: true,
        onboardingStatus: "pendente",
        contractStatus: "pendente",
        onboardingStartDate: todayStr,
        onboardingObservations: "Cadastro realizado diretamente no sistema.",
        mustChangePassword: true
      };

      const res = await onAddUser(newUser);
      if (res && !res.ok) {
        setFormError(res.error || "Não foi possível cadastrar o colaborador.");
        return;
      }

      const createdEmail = directEmail.trim().toLowerCase();
      setDirectName("");
      setDirectEmail("");
      setLatestInviteLink(null);

      if (res && res.temporaryPassword) {
        setLatestTempCredentials({
          email: createdEmail,
          password: res.temporaryPassword
        });
        setSuccessMsg(
          "Colaborador cadastrado! Copie a senha temporária abaixo (troca obrigatória no 1º acesso):"
        );
      } else {
        setLatestTempCredentials(null);
        setSuccessMsg("Colaborador cadastrado com sucesso!");
      }
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleToggleActiveStatus = async (user: UserProfile) => {
    setActionFeedbackError(null);
    const res = await onUpdateUser({
      ...user,
      active: user.active === false ? true : false
    });
    if (res && !res.ok) {
      setActionFeedbackError(res.error || "Não foi possível alterar o status do colaborador.");
      setTimeout(() => setActionFeedbackError(null), 5000);
    }
  };

  const handleUnlockAccount = async (userId: string) => {
    if (!onUnlockUser) return;
    setActionFeedbackError(null);
    const res = await onUnlockUser(userId);
    if (res && !res.ok) {
      setActionFeedbackError(res.error || "Não foi possível desbloquear a conta.");
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
      className="grid grid-cols-1 lg:grid-cols-12 gap-8"
    >
      {/* Directory Table Column */}
      <div className="lg:col-span-8 space-y-6">
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          {/* Search Header */}
          <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Users className="w-5 h-5 text-[#0043FF]" /> Quadro de Funcionários
              </h3>
              <p className="text-xs text-slate-500">
                Gerencie permissões RBAC, governança de acessos e controle de banco de horas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {(currentUser.role === UserRole.HR_MANAGER ||
                currentUser.role === UserRole.SUPER_ADMIN ||
                currentUser.role === UserRole.SUPERVISOR) && (
                <button
                  type="button"
                  onClick={() => downloadEmployeesCsvTemplate(activeCompany?.domain)}
                  className="shrink-0 bg-white hover:bg-blue-50 text-[#0043FF] border border-blue-200 font-bold px-3.5 py-2 rounded-xl text-xs transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  title="Baixar planilha Template CSV padronizada (nome, email, cargo, departamento, data_admissao)"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Template CSV</span>
                </button>
              )}
              {(currentUser.role === UserRole.HR_MANAGER ||
                currentUser.role === UserRole.SUPER_ADMIN) && (
                <button
                  type="button"
                  onClick={() => setIsBulkImportOpen(true)}
                  className="shrink-0 bg-slate-900 hover:bg-black text-white font-bold px-3.5 py-2 rounded-xl text-xs transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  title="Importar vários colaboradores via planilha CSV com modelo pronto"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Importar CSV</span>
                </button>
              )}
              <div className="relative flex-1 sm:w-56">
                <input
                  type="text"
                  placeholder="Buscar nome, e-mail ou setor..."
                  className="w-full border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs focus:border-[#0043FF] focus:outline-none"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              </div>
            </div>
          </div>

          {/* Governance Summary Bar (Seats & Domain Policy) */}
          {(maxSeats !== null || activeCompany?.restrictEmailDomain) && (
            <div className="px-6 py-3 bg-blue-50/50 border-b border-blue-100/80 flex flex-wrap items-center justify-between gap-3 text-[11px]">
              {maxSeats !== null && (
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="font-bold text-slate-700">
                    Licenças ativas ({activeCompany?.planName || "Plano"}):{" "}
                    <span
                      className={
                        seatUsagePercent >= 100
                          ? "text-rose-600"
                          : seatUsagePercent >= 80
                          ? "text-amber-600"
                          : "text-[#0043FF]"
                      }
                    >
                      {activeSeatCount} / {maxSeats}
                    </span>
                  </span>
                  <div className="w-28 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        seatUsagePercent >= 100
                          ? "bg-rose-500"
                          : seatUsagePercent >= 80
                          ? "bg-amber-500"
                          : "bg-[#0043FF]"
                      }`}
                      style={{ width: `${seatUsagePercent}%` }}
                    />
                  </div>
                </div>
              )}

              {activeCompany?.restrictEmailDomain && activeCompany.domain && (
                <span className="inline-flex items-center gap-1 font-bold text-[#0043FF] bg-white border border-blue-200 px-2.5 py-0.5 rounded-full">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Domínio restrito a @{activeCompany.domain}
                </span>
              )}
            </div>
          )}

          {actionFeedbackError && (
            <div className="mx-6 mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{actionFeedbackError}</span>
            </div>
          )}

          {/* Period Filter for Hours Balance Control */}
          <div className="p-4 bg-slate-50/80 border-b border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <label htmlFor="startDateInput" className="font-bold text-slate-600 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#0043FF]" />
                  <span>Data inicial:</span>
                </label>
                <input
                  id="startDateInput"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white text-slate-800 text-xs focus:border-[#0043FF] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <label htmlFor="endDateInput" className="font-bold text-slate-600 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#0043FF]" />
                  <span>Data final:</span>
                </label>
                <input
                  id="endDateInput"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white text-slate-800 text-xs focus:border-[#0043FF] focus:outline-none"
                />
              </div>

              <button
                onClick={() => fetchPontoGestao(startDate, endDate)}
                disabled={loadingPonto}
                className="bg-[#0043FF] hover:bg-blue-700 text-white font-bold px-3.5 py-1.5 rounded-xl transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Filter className="w-3.5 h-3.5" />
                <span>Filtrar</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setSortDirection((prev) => (prev === "desc" ? "asc" : "desc"))}
                className="flex items-center gap-1 font-bold text-slate-700 hover:text-[#0043FF] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white transition cursor-pointer text-[11px]"
                title="Ordenar por saldo de horas"
              >
                <Clock className="w-3.5 h-3.5 text-[#0043FF]" />
                <span>Saldo de Horas</span>
                {sortDirection === "desc" ? (
                  <ArrowDown className="w-3.5 h-3.5 text-[#0043FF]" />
                ) : (
                  <ArrowUp className="w-3.5 h-3.5 text-[#0043FF]" />
                )}
              </button>
            </div>
          </div>

          {/* Loading Indicator */}
          {loadingPonto && (
            <div className="p-6 text-center text-xs text-slate-500 font-medium flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#0043FF]" />
              <span>Carregando saldos de horas do período...</span>
            </div>
          )}

          {/* Users List / Table */}
          {!loadingPonto && sortedUsers.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 font-medium">
              Nenhum registro de ponto para o período selecionado.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {sortedUsers.map((u) => {
                const balance = getBalanceForUser(u);

                return (
                  <div
                    key={u.id}
                    className="p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:bg-slate-50/50 transition"
                  >
                    <div className="flex items-center gap-3">
                      <AvatarWithStatus
                        src={u.avatar}
                        alt={u.name}
                        status={u.active === false ? "offline" : getUserPresence(u.id)}
                        size="md"
                      />
                      <div>
                        <div className="font-bold text-slate-900 text-xs flex items-center gap-2 flex-wrap">
                          <span>{u.name}</span>
                          {u.active === false && (
                            <span className="text-[8px] bg-rose-100 text-rose-700 font-extrabold px-1.5 py-0.5 rounded uppercase">
                              Inativo
                            </span>
                          )}
                          {u.locked_until && new Date(u.locked_until).getTime() > Date.now() && (
                            <button
                              type="button"
                              onClick={() => handleUnlockAccount(u.id)}
                              className="text-[9px] bg-amber-100 hover:bg-amber-200 text-amber-800 border border-amber-300 font-extrabold px-2 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition"
                              title="Conta bloqueada por tentativas incorretas de senha. Clique para desbloquear."
                            >
                              <Unlock className="w-2.5 h-2.5" /> Bloqueado • Desbloquear
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">{u.email}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5 font-medium flex flex-wrap items-center gap-x-2">
                          <span>
                            {u.department} • Contratado em{" "}
                            {new Date(u.hire_date).toLocaleDateString("pt-BR")}
                          </span>
                          <span className="text-slate-400">
                            •{" "}
                            {u.last_login_at
                              ? `Último acesso: ${new Date(u.last_login_at).toLocaleString("pt-BR", {
                                  dateStyle: "short",
                                  timeStyle: "short"
                                })}`
                              : "Nunca acessou"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Saldo de Horas Column Badge */}
                      <div
                        className={`text-[11px] font-extrabold px-2.5 py-1 rounded-lg border flex items-center gap-1 ${getBalanceBadgeClass(
                          balance
                        )}`}
                        title="Saldo de horas acumulado no período"
                      >
                        <Clock className="w-3 h-3 opacity-80" />
                        <span>Saldo: {formatBalanceHours(balance)}</span>
                      </div>

                      <span
                        className={`text-[9px] font-extrabold px-2 py-1 rounded-full uppercase ${
                          u.role === UserRole.SUPER_ADMIN
                            ? "bg-purple-100 text-purple-700"
                            : u.role === UserRole.HR_MANAGER
                            ? "bg-blue-100 text-[#0043FF]"
                            : u.role === UserRole.SUPERVISOR
                            ? "bg-amber-100 text-amber-700"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {u.role === UserRole.SUPER_ADMIN
                          ? "Super Admin"
                          : u.role === UserRole.HR_MANAGER
                          ? "Gestor RH"
                          : u.role === UserRole.SUPERVISOR
                          ? "Supervisor"
                          : "Colaborador"}
                      </span>

                      <button
                        onClick={() => handleToggleActiveStatus(u)}
                        className={`text-[10px] font-bold px-2.5 py-1 rounded-lg border transition ${
                          u.active !== false
                            ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                            : "bg-rose-50 border-rose-200 text-rose-700"
                        }`}
                      >
                        {u.active !== false ? "Ativo" : "Inativo"}
                      </button>

                      {(currentUser.role === UserRole.HR_MANAGER ||
                        currentUser.role === UserRole.SUPER_ADMIN ||
                        currentUser.role === UserRole.SUPERVISOR) && (
                        <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
                          <button
                            onClick={() => handleOpenBankModal(u)}
                            className="p-1.5 text-slate-400 hover:text-[#0043FF] hover:bg-blue-50 rounded-lg transition"
                            title="Ajustar Banco de Horas / Extrato"
                          >
                            <History className="w-4 h-4" />
                          </button>
                          {(currentUser.role === UserRole.HR_MANAGER ||
                            currentUser.role === UserRole.SUPER_ADMIN) && (
                            <>
                              <button
                                onClick={() => onEditUserClick(u)}
                                className="p-1.5 text-slate-400 hover:text-[#0043FF] hover:bg-blue-50 rounded-lg transition"
                                title="Editar Colaborador"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              {u.id !== currentUser.id && (
                                <button
                                  onClick={() => onDeleteUser(u.id)}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                                  title="Excluir Colaborador"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Portal de Onboarding Section */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h4 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-[#0043FF]" /> Portal de Onboarding
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Acompanhamento detalhado do fluxo de admissão, datas de início e término e status de contrato.
              </p>
            </div>
            <span className="text-xs bg-blue-50 text-[#0043FF] font-bold px-3 py-1.5 rounded-full uppercase border border-blue-100 self-start sm:self-auto">
              {sortedOnboardingUsers.length} Registros
            </span>
          </div>

          {/* Filtros da Tabela */}
          <div className="p-4 bg-slate-50/80 rounded-xl border border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
            {/* Filtro Período (Data inicial / Data final) */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <label htmlFor="onboardingStartDateInput" className="font-bold text-slate-700 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#0043FF]" />
                  <span>Data inicial:</span>
                </label>
                <input
                  id="onboardingStartDateInput"
                  type="date"
                  value={onboardingStartDateFilter}
                  onChange={(e) => setOnboardingStartDateFilter(e.target.value)}
                  className="border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white text-slate-800 text-xs focus:border-[#0043FF] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <label htmlFor="onboardingEndDateInput" className="font-bold text-slate-700 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#0043FF]" />
                  <span>Data final:</span>
                </label>
                <input
                  id="onboardingEndDateInput"
                  type="date"
                  value={onboardingEndDateFilter}
                  onChange={(e) => setOnboardingEndDateFilter(e.target.value)}
                  className="border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white text-slate-800 text-xs focus:border-[#0043FF] focus:outline-none"
                />
              </div>

              <button
                type="button"
                className="bg-[#0043FF] hover:bg-blue-700 text-white font-bold px-3.5 py-1.5 rounded-xl transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5" />
                <span>Filtrar</span>
              </button>

              {(onboardingStartDateFilter || onboardingEndDateFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setOnboardingStartDateFilter("");
                    setOnboardingEndDateFilter("");
                  }}
                  className="text-slate-500 hover:text-slate-800 font-bold underline text-[11px] cursor-pointer"
                >
                  Limpar datas
                </button>
              )}
            </div>

            {/* Filtro por Status */}
            <div className="flex items-center gap-2">
              <label htmlFor="onboardingStatusSelect" className="font-bold text-slate-700 flex items-center gap-1">
                <Filter className="w-3.5 h-3.5 text-[#0043FF]" />
                <span>Status:</span>
              </label>
              <select
                id="onboardingStatusSelect"
                value={onboardingStatusFilter}
                onChange={(e) =>
                  setOnboardingStatusFilter(
                    e.target.value as "todos" | "pendente" | "em_andamento" | "concluido"
                  )
                }
                className="border border-slate-200 rounded-xl px-3 py-1.5 bg-white text-slate-800 text-xs font-semibold focus:border-[#0043FF] focus:outline-none cursor-pointer"
              >
                <option value="todos">Todos</option>
                <option value="pendente">Pendente</option>
                <option value="em_andamento">Em andamento</option>
                <option value="concluido">Concluído</option>
              </select>
            </div>
          </div>

          {/* Tabela de Onboarding */}
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            {sortedOnboardingUsers.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 font-medium bg-slate-50/50">
                Nenhum onboarding encontrado para o período/status selecionado.
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-100 uppercase text-[10px] tracking-wider select-none">
                    <th
                      onClick={() => toggleOnboardingSort("name")}
                      className="p-3.5 cursor-pointer hover:bg-slate-100 transition"
                      title="Clique para ordenar por nome"
                    >
                      <div className="flex items-center gap-1">
                        <span>Colaborador</span>
                        {onboardingSortField === "name" && (
                          <span>{onboardingSortOrder === "asc" ? "↑" : "↓"}</span>
                        )}
                      </div>
                    </th>
                    <th
                      onClick={() => toggleOnboardingSort("startDate")}
                      className="p-3.5 cursor-pointer hover:bg-slate-100 transition"
                      title="Clique para ordenar por data de início"
                    >
                      <div className="flex items-center gap-1">
                        <span>Data de Início</span>
                        {onboardingSortField === "startDate" && (
                          <span>{onboardingSortOrder === "asc" ? "↑" : "↓"}</span>
                        )}
                      </div>
                    </th>
                    <th
                      onClick={() => toggleOnboardingSort("endDate")}
                      className="p-3.5 cursor-pointer hover:bg-slate-100 transition"
                      title="Clique para ordenar por data de término/previsão"
                    >
                      <div className="flex items-center gap-1">
                        <span>Data de Término / Previsão</span>
                        {onboardingSortField === "endDate" && (
                          <span>{onboardingSortOrder === "asc" ? "↑" : "↓"}</span>
                        )}
                      </div>
                    </th>
                    <th
                      onClick={() => toggleOnboardingSort("status")}
                      className="p-3.5 cursor-pointer hover:bg-slate-100 transition"
                      title="Clique para ordenar por status"
                    >
                      <div className="flex items-center gap-1">
                        <span>Status</span>
                        {onboardingSortField === "status" && (
                          <span>{onboardingSortOrder === "asc" ? "↑" : "↓"}</span>
                        )}
                      </div>
                    </th>
                    <th className="p-3.5">Observações & Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedOnboardingUsers.map((u) => {
                    const status = u.onboardingStatus || (u.active === false ? "pendente" : "concluido");
                    const startDateDisplay = formatDateBR(u.onboardingStartDate || u.hire_date);
                    const endDateDisplay = u.onboardingEndDate
                      ? formatDateBR(u.onboardingEndDate)
                      : status === "concluido"
                      ? startDateDisplay
                      : "Previsão: 30 dias";

                    const isContractActive = u.contractStatus === "ativo" || u.active !== false;

                    return (
                      <tr key={u.id} className="hover:bg-slate-50/60 transition">
                        <td className="p-3.5">
                          <div className="flex items-center gap-2.5">
                            <img
                              src={u.avatar}
                              alt={u.name}
                              className="w-8 h-8 rounded-full object-cover border border-slate-200"
                            />
                            <div>
                              <div className="font-bold text-slate-900">{u.name}</div>
                              <div className="text-[10px] text-slate-400">
                                {u.department}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="p-3.5 text-slate-700 font-medium">{startDateDisplay}</td>
                        <td className="p-3.5 text-slate-700 font-medium">{endDateDisplay}</td>
                        <td className="p-3.5">
                          <div className="flex flex-col gap-1 items-start">
                            <span
                              className={`text-[9px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                                status === "pendente"
                                  ? "bg-amber-50 text-amber-700 border-amber-200"
                                  : status === "em_andamento"
                                  ? "bg-blue-50 text-[#0043FF] border-blue-200"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-200"
                              }`}
                            >
                              {status === "pendente"
                                ? "Pendente"
                                : status === "em_andamento"
                                ? "Em andamento"
                                : "Concluído"}
                            </span>
                            <span className="text-[9px] text-slate-400 font-medium">
                              Contrato: {isContractActive ? "Ativo" : "Pendente"}
                            </span>
                          </div>
                        </td>
                        <td className="p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-500 italic max-w-[180px] truncate" title={u.onboardingObservations}>
                              {u.onboardingObservations || "Sem observações."}
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenOnboardingForUser && onOpenOnboardingForUser(u)}
                              className="bg-[#0043FF] hover:bg-blue-700 text-white font-bold px-3 py-1.5 rounded-xl text-xs transition shadow-xs flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Acessar Onboarding</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Invitations History Box */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h4 className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                <Link2 className="w-4 h-4 text-[#0043FF]" />
                <span>Histórico de Convites & Links de Ativação</span>
              </h4>
              <p className="text-[11px] text-slate-400">
                Copie o link exclusivo, reenvie para renovar a validade ou revogue convites pendentes.
              </p>
            </div>
            <span className="text-[10px] font-bold bg-slate-100 text-slate-600 px-2.5 py-1 rounded-full">
              {companyInvitations.length} convite(s)
            </span>
          </div>

          {companyInvitations.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-400">
              Nenhum convite enviado ainda para esta organização.
            </div>
          ) : (
            <div className="space-y-3">
              {companyInvitations.map((inv) => {
                const isExpired =
                  inv.status === "expired" ||
                  (inv.status === "pending" &&
                    inv.expires_at &&
                    new Date(inv.expires_at).getTime() <= Date.now());
                const effectiveStatus = isExpired ? "expired" : inv.status;
                const inviteUrl = buildInviteUrl(inv.token);

                return (
                  <div
                    key={inv.id}
                    className="p-3.5 bg-slate-50 rounded-xl border border-slate-100 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-800 truncate">{inv.email}</span>
                        {inv.department && (
                          <span className="text-[10px] bg-white border border-slate-200 text-slate-600 px-1.5 py-0.5 rounded font-medium">
                            {inv.department}
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            effectiveStatus === "pending"
                              ? "bg-amber-50 text-amber-700 border border-amber-200"
                              : effectiveStatus === "accepted"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : effectiveStatus === "expired"
                              ? "bg-slate-200 text-slate-600"
                              : "bg-rose-50 text-rose-700 border border-rose-200"
                          }`}
                        >
                          {effectiveStatus === "pending"
                            ? "Pendente"
                            : effectiveStatus === "accepted"
                            ? "Aceito"
                            : effectiveStatus === "expired"
                            ? "Expirado"
                            : "Revogado"}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Por {inv.invited_by} em {new Date(inv.sent_at).toLocaleDateString("pt-BR")}
                        {inv.expires_at && effectiveStatus === "pending" && (
                          <>
                            {" "}
                            • Expira em{" "}
                            <strong className="text-slate-600">
                              {new Date(inv.expires_at).toLocaleString("pt-BR", {
                                dateStyle: "short",
                                timeStyle: "short"
                              })}
                            </strong>
                          </>
                        )}
                        {inv.accepted_at && effectiveStatus === "accepted" && (
                          <>
                            {" "}
                            • Ativado em {new Date(inv.accepted_at).toLocaleDateString("pt-BR")}
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      {effectiveStatus === "pending" && inviteUrl && (
                        <button
                          type="button"
                          onClick={() => handleCopyText(inviteUrl, inv.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                        >
                          {copiedKey === inv.id ? (
                            <>
                              <Check className="w-3 h-3" /> Copiado!
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" /> Copiar Link
                            </>
                          )}
                        </button>
                      )}

                      {effectiveStatus !== "accepted" && onResendInvitation && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await onResendInvitation(inv.id, 48);
                            if (res?.ok && res.invitation?.token) {
                              setLatestInviteLink(buildInviteUrl(res.invitation.token));
                              setSuccessMsg(`Novo link gerado para ${inv.email} (válido por 48h).`);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                          title="Gerar novo token e estender validade em 48h"
                        >
                          <RefreshCw className="w-3 h-3" /> Reenviar
                        </button>
                      )}

                      {effectiveStatus === "pending" && onRevokeInvitation && (
                        <button
                          type="button"
                          onClick={() => onRevokeInvitation(inv.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                          title="Cancelar link de ativação imediatamente"
                        >
                          <Ban className="w-3 h-3" /> Revogar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Creation / Invite Sidebar Column */}
      <div className="lg:col-span-4 space-y-6">
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
          <div className="flex border-b border-slate-100 pb-3 gap-2">
            <button
              type="button"
              onClick={() => {
                setCreationMode("invite");
                setFormError(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-xl transition cursor-pointer ${
                creationMode === "invite"
                  ? "bg-[#0043FF] text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              Convidar por Link
            </button>
            <button
              type="button"
              onClick={() => {
                setCreationMode("direct");
                setFormError(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-xl transition cursor-pointer ${
                creationMode === "direct"
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              Cadastro Direto
            </button>
          </div>

          {formError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 p-3 rounded-xl text-xs font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {successMsg && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded-xl text-xs font-bold space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span>{successMsg}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSuccessMsg("");
                    setLatestInviteLink(null);
                    setLatestTempCredentials(null);
                  }}
                  className="cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {latestInviteLink && (
                <div className="pt-1 flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={latestInviteLink}
                    className="flex-1 bg-white border border-emerald-200 rounded-lg px-2 py-1 text-[10px] font-mono text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyText(latestInviteLink, "latest")}
                    className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === "latest" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedKey === "latest" ? "Copiado" : "Copiar"}
                  </button>
                </div>
              )}
              {latestTempCredentials && (
                <div className="pt-1 space-y-1.5">
                  <div className="text-[10px] font-medium text-emerald-700">
                    E-mail: <span className="font-mono font-bold">{latestTempCredentials.email}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={latestTempCredentials.password}
                      className="flex-1 bg-white border border-emerald-200 rounded-lg px-2 py-1 text-xs font-mono font-bold text-slate-900 select-all"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyText(latestTempCredentials.password, "temp-pwd")}
                      className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === "temp-pwd" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === "temp-pwd" ? "Copiada" : "Copiar Senha"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {creationMode === "invite" ? (
            <form onSubmit={handleSendInvite} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  E-mail do Novo Integrante
                </label>
                <input
                  type="email"
                  required
                  placeholder={`novo.colaborador@${activeCompany?.domain || "empresa.com"}`}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Departamento
                </label>
                <input
                  type="text"
                  required
                  value={inviteDept}
                  onChange={(e) => setInviteDept(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-[#0043FF] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Função RBAC
                  </label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as UserRole)}
                    className="w-full border border-slate-200 rounded-xl px-2.5 py-2 bg-white font-bold focus:border-[#0043FF] focus:outline-none"
                  >
                    <option value={UserRole.COLLABORATOR}>Colaborador</option>
                    <option value={UserRole.SUPERVISOR}>Supervisor</option>
                    <option value={UserRole.HR_MANAGER}>Gestor RH</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Validade do Link
                  </label>
                  <select
                    value={inviteExpiresHours}
                    onChange={(e) => setInviteExpiresHours(Number(e.target.value))}
                    className="w-full border border-slate-200 rounded-xl px-2.5 py-2 bg-white font-bold focus:border-[#0043FF] focus:outline-none"
                  >
                    <option value={24}>24 horas</option>
                    <option value={48}>48 horas</option>
                    <option value={72}>72 horas</option>
                    <option value={168}>7 dias</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingForm}
                className="w-full bg-[#0043FF] hover:bg-blue-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl transition shadow flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />{" "}
                {submittingForm ? "Gerando link..." : "Gerar Link Único de Convite"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateDirect} className="space-y-4 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Nome Completo
                </label>
                <input
                  type="text"
                  required
                  placeholder="Nome do integrante"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-emerald-500 focus:outline-none"
                  value={directName}
                  onChange={(e) => setDirectName(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  E-mail
                </label>
                <input
                  type="email"
                  required
                  placeholder={`email@${activeCompany?.domain || "empresa.com"}`}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-emerald-500 focus:outline-none"
                  value={directEmail}
                  onChange={(e) => setDirectEmail(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Departamento
                </label>
                <input
                  type="text"
                  required
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-emerald-500 focus:outline-none"
                  value={directDept}
                  onChange={(e) => setDirectDept(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Função RBAC
                </label>
                <select
                  value={directRole}
                  onChange={(e) => setDirectRole(e.target.value as UserRole)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-emerald-500 focus:outline-none bg-white font-bold"
                >
                  <option value={UserRole.COLLABORATOR}>Colaborador</option>
                  <option value={UserRole.SUPERVISOR}>Líder / Supervisor</option>
                  <option value={UserRole.HR_MANAGER}>Gestor de RH</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={submittingForm}
                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl transition shadow flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />{" "}
                {submittingForm ? "Cadastrando..." : "Confirmar Cadastro"}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Modal for Banco de Horas CRUD */}
      {selectedUserForBank && (
        <Modal
          isOpen={!!selectedUserForBank}
          onClose={() => setSelectedUserForBank(null)}
          title={`Banco de Horas - ${selectedUserForBank.name}`}
          maxWidth="max-w-xl"
        >
          <div className="space-y-6 text-xs">
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold text-slate-400 uppercase">
                  Saldo no Período Selecionado
                </div>
                <div className="text-xl font-black text-slate-800">
                  {formatBalanceHours(getBalanceForUser(selectedUserForBank))}
                </div>
              </div>
              <span className="text-[10px] font-bold px-2.5 py-1 bg-blue-50 text-[#0043FF] rounded-lg">
                {selectedUserForBank.department}
              </span>
            </div>

            {(currentUser.role === UserRole.HR_MANAGER ||
              currentUser.role === UserRole.SUPER_ADMIN) && (
              <form
                onSubmit={handleAddBankLog}
                className="p-4 bg-white rounded-2xl border border-slate-200 space-y-3"
              >
                <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#0043FF]" /> Lançamento de Ajuste Manual
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Tipo
                    </label>
                    <select
                      value={newLogType}
                      onChange={(e) => setNewLogType(e.target.value as "credit" | "debit")}
                      className="w-full border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold bg-white focus:border-[#0043FF] focus:outline-none"
                    >
                      <option value="credit">Crédito (+)</option>
                      <option value="debit">Débito (-)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Horas (ex: 1.5)
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min="0.1"
                      required
                      placeholder="1.5"
                      value={newLogHours}
                      onChange={(e) => setNewLogHours(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs focus:border-[#0043FF] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Motivo / Descrição
                    </label>
                    <input
                      type="text"
                      placeholder="Ex: Plantão / Compensação"
                      value={newLogDesc}
                      onChange={(e) => setNewLogDesc(e.target.value)}
                      className="w-full border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs focus:border-[#0043FF] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingLog || !newLogHours}
                    className="bg-[#0043FF] hover:bg-blue-700 text-white font-bold px-4 py-1.5 rounded-xl transition text-xs shadow-xs disabled:opacity-50"
                  >
                    {submittingLog ? "Salvando..." : "Salvar Ajuste"}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-3">
              <h4 className="font-bold text-slate-800 text-xs flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <History className="w-4 h-4 text-slate-500" /> Log de Alterações e Ajustes
                </span>
                <span className="text-[10px] text-slate-400 font-normal">
                  {bankLogs.length} registro(s)
                </span>
              </h4>

              {loadingBankLogs ? (
                <div className="p-4 text-center text-slate-400 text-xs flex items-center justify-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0043FF]" /> Carregando extrato...
                </div>
              ) : bankLogs.length === 0 ? (
                <div className="p-4 text-center text-slate-400 bg-slate-50 rounded-xl border border-slate-100">
                  Nenhum ajuste registrado para este colaborador.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl overflow-hidden max-h-60 overflow-y-auto">
                  {bankLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 bg-white flex items-center justify-between text-xs gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2 font-bold text-slate-800">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-black ${
                              log.type === "credit"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {log.type === "credit" ? "+ Crédito" : "- Débito"}
                          </span>
                          <span>{log.hours.toFixed(2)}h</span>
                        </div>
                        <p className="text-slate-500 text-[11px] mt-0.5">{log.description}</p>
                        <p className="text-slate-400 text-[10px]">
                          Por {log.updatedBy} em{" "}
                          {new Date(log.createdAt).toLocaleDateString("pt-BR")} às{" "}
                          {new Date(log.createdAt).toLocaleTimeString("pt-BR", {
                            hour: "2-digit",
                            minute: "2-digit"
                          })}
                        </p>
                      </div>
                      {(currentUser.role === UserRole.HR_MANAGER ||
                        currentUser.role === UserRole.SUPER_ADMIN) && (
                        <button
                          onClick={() => handleDeleteBankLog(log.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                          title="Excluir ajuste"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}
      {/* Modal de Importação em Massa via CSV */}
      <BulkImportUsersModal
        isOpen={isBulkImportOpen}
        onClose={() => setIsBulkImportOpen(false)}
        activeCompany={activeCompany}
        activeCompanyId={activeCompanyId}
        existingUsers={users}
        onImportComplete={() => {
          onSyncDatabase?.();
        }}
      />
    </motion.div>
  );
};
