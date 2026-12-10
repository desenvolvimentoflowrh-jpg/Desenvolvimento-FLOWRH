import React, { useState, useEffect } from "react";
import { KeyRound, RefreshCw, CheckCircle, AlertTriangle, Copy, Check } from "lucide-react";
import { UserProfile, UserRole } from "../types";
import { Modal } from "./Modal";
import { ActionPromptModal } from "./ActionPromptModal";
import { apiFetch } from "../services/apiClient";

interface EditUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserProfile | null;
  onSave: (updatedUser: UserProfile) => void;
}

export const EditUserModal: React.FC<EditUserModalProps> = ({
  isOpen,
  onClose,
  user,
  onSave
}) => {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState("");
  const [hireDate, setHireDate] = useState("");
  const [role, setRole] = useState<UserRole>(UserRole.COLLABORATOR);
  const [active, setActive] = useState(true);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [resetFeedback, setResetFeedback] = useState("");
  const [generatedTempPassword, setGeneratedTempPassword] = useState<string | null>(null);
  const [copiedTempPwd, setCopiedTempPwd] = useState(false);
  const [resetError, setResetError] = useState("");
  const [isConfirmResetOpen, setIsConfirmResetOpen] = useState(false);

  useEffect(() => {
    if (user) {
      setName(user.name);
      setEmail(user.email);
      setDepartment(user.department);
      setHireDate(user.hire_date);
      setRole(user.role);
      setActive(user.active !== false);
      setResetFeedback("");
      setGeneratedTempPassword(null);
      setCopiedTempPwd(false);
      setResetError("");
      setIsConfirmResetOpen(false);
    }
  }, [user]);

  const handleCopyTempPassword = async (pwd: string) => {
    try {
      await navigator.clipboard.writeText(pwd);
      setCopiedTempPwd(true);
      setTimeout(() => setCopiedTempPwd(false), 2500);
    } catch {
      // fallback manual selection
    }
  };

  const executeResetPassword = async () => {
    if (!user) return;
    setIsResettingPassword(true);
    setResetFeedback("");
    setGeneratedTempPassword(null);
    setCopiedTempPwd(false);
    setResetError("");

    try {
      const res = await apiFetch(`/api/users/${encodeURIComponent(user.id)}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.user) {
        onSave(data.user);
        setGeneratedTempPassword(data.temporaryPassword || null);
        setResetFeedback(
          "Nova senha temporária gerada e conta desbloqueada! Copie e envie ao colaborador — a troca será obrigatória no próximo acesso."
        );
        setIsConfirmResetOpen(false);
      } else {
        setResetError(data.error || "Não foi possível redefinir a senha deste colaborador.");
        setIsConfirmResetOpen(false);
      }
    } catch {
      setResetError("Erro de conexão ao redefinir a senha no servidor. Tente novamente.");
      setIsConfirmResetOpen(false);
    } finally {
      setIsResettingPassword(false);
    }
  };

  if (!user) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      ...user,
      name,
      email,
      department,
      hire_date: hireDate,
      role,
      active
    });
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Editar Funcionário: ${user.name}`}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
            Nome Completo
          </label>
          <input
            type="text"
            required
            className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div>
          <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
            E-mail Corporativo
          </label>
          <input
            type="email"
            required
            className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
              Departamento
            </label>
            <input
              type="text"
              required
              className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
              Data de Admissão
            </label>
            <input
              type="date"
              required
              className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
              value={hireDate}
              onChange={(e) => setHireDate(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
              Função (Role RBAC)
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
            >
              <option value={UserRole.COLLABORATOR}>Colaborador</option>
              <option value={UserRole.SUPERVISOR}>Líder / Supervisor</option>
              <option value={UserRole.HR_MANAGER}>Gestor de RH</option>
              <option value={UserRole.SUPER_ADMIN}>Super Admin</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
              Status da Conta
            </label>
            <button
              type="button"
              onClick={() => setActive(!active)}
              className={`w-full px-3.5 py-2.5 rounded-xl font-medium transition-all flex items-center justify-between border cursor-pointer text-xs ${
                active
                  ? "bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-300"
                  : "bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${active ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`} />
                <span className="font-semibold text-xs">{active ? "Conta Ativa" : "Conta Inativa"}</span>
              </div>
              
              <div
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                  active ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-600"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                    active ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </div>
            </button>
          </div>
        </div>

        {/* Redefinição Segura de Credenciais com Senha Temporária Única */}
        <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-2xl p-4 mt-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span className="text-xs font-bold text-amber-950 dark:text-amber-200">
                  Redefinição de Credenciais de Acesso
                </span>
              </div>
              <p className="text-[11px] text-amber-800/90 dark:text-amber-300/80 mt-1">
                Gera uma nova senha temporária exclusiva no Supabase Auth, desbloqueia a conta e obriga o colaborador a definir uma nova senha pessoal no próximo login.
              </p>
            </div>
            <button
              type="button"
              disabled={isResettingPassword}
              onClick={() => setIsConfirmResetOpen(true)}
              className="bg-amber-600 hover:bg-amber-700 disabled:bg-amber-300 text-white font-bold px-3.5 py-2 rounded-xl text-xs transition shadow-sm flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isResettingPassword ? "animate-spin" : ""}`} />
              <span>{isResettingPassword ? "Redefinindo..." : "Redefinir Senha"}</span>
            </button>
          </div>

          {resetFeedback && (
            <div className="mt-3 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 space-y-2">
              <div className="flex items-start gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{resetFeedback}</span>
              </div>
              {generatedTempPassword && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    readOnly
                    value={generatedTempPassword}
                    className="flex-1 bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 dark:text-white select-all"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyTempPassword(generatedTempPassword)}
                    className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition"
                  >
                    {copiedTempPwd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedTempPwd ? "Copiada!" : "Copiar"}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {resetError && (
            <div className="mt-3 text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-3 py-2 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{resetError}</span>
            </div>
          )}
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium rounded-xl px-4 py-2.5 text-xs transition-all cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl px-6 py-2.5 text-xs shadow-md shadow-blue-500/20 transition-all flex items-center gap-2 cursor-pointer"
          >
            Salvar Alterações
          </button>
        </div>
      </form>

      <ActionPromptModal
        isOpen={isConfirmResetOpen}
        onClose={() => setIsConfirmResetOpen(false)}
        mode="confirm"
        variant="warning"
        title="Redefinir Senha do Colaborador"
        description={`Deseja gerar uma nova senha temporária para "${user.name}" (${user.email})? As sessões ativas serão encerradas, eventuais bloqueios de login serão removidos e o colaborador precisará criar uma senha pessoal no próximo acesso.`}
        confirmLabel="Sim, Gerar Nova Senha"
        loading={isResettingPassword}
        onConfirm={() => executeResetPassword()}
      />
    </Modal>
  );
};
