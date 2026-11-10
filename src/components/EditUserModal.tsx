import React, { useState, useEffect } from "react";
import { KeyRound, RefreshCw, CheckCircle } from "lucide-react";
import { UserProfile, UserRole } from "../types";
import { Modal } from "./Modal";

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

  useEffect(() => {
    if (user) {
      setName(user.name);
      setEmail(user.email);
      setDepartment(user.department);
      setHireDate(user.hire_date);
      setRole(user.role);
      setActive(user.active !== false);
      setResetFeedback("");
    }
  }, [user]);

  const handleResetPassword = async () => {
    if (!user) return;
    const confirmReset = window.confirm(
      `Deseja realmente redefinir a senha do colaborador "${user.name}" para a senha padrão (flowrh123)? O colaborador será forçado a criar uma nova senha pessoal no próximo login.`
    );
    if (!confirmReset) return;

    setIsResettingPassword(true);
    setResetFeedback("");

    try {
      const res = await fetch(`/api/users/${encodeURIComponent(user.id)}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" }
      });
      const data = await res.json();
      if (res.ok && data?.user) {
        onSave(data.user);
        setResetFeedback("Senha redefinida com sucesso para 'flowrh123'! O colaborador deverá alterá-la no primeiro acesso.");
      } else {
        alert(data.error || "Erro ao redefinir senha.");
      }
    } catch (err) {
      console.warn("Erro ao redefinir senha do colaborador:", err);
      // Fallback local se a rota de rede falhar
      const fallbackUser: UserProfile = {
        ...user,
        password: "flowrh123",
        mustChangePassword: true
      };
      onSave(fallbackUser);
      setResetFeedback("Senha redefinida para 'flowrh123' (modo local).");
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

        {/* Regra 1 e 2: Botão para Redefinir Senha do Colaborador para a Senha Padrão (flowrh123) */}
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
                A senha voltará para a senha padrão de fábrica: <strong className="font-mono bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded border border-amber-300">flowrh123</strong>. O colaborador será obrigado a definir uma nova senha pessoal no próximo login.
              </p>
            </div>
            <button
              type="button"
              disabled={isResettingPassword}
              onClick={handleResetPassword}
              className="bg-amber-600 hover:bg-amber-700 disabled:bg-amber-300 text-white font-bold px-3.5 py-2 rounded-xl text-xs transition shadow-sm flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isResettingPassword ? "animate-spin" : ""}`} />
              <span>{isResettingPassword ? "Redefinindo..." : "Redefinir Senha"}</span>
            </button>
          </div>

          {resetFeedback && (
            <div className="mt-3 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3 py-2 flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{resetFeedback}</span>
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
    </Modal>
  );
};
