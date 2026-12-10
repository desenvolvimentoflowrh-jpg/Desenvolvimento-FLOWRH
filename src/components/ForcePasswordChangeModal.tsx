import React, { useState } from "react";
import { motion } from "framer-motion";
import { Lock, ShieldAlert, CheckCircle, RefreshCw, KeyRound } from "lucide-react";
import { UserProfile } from "../types";
import { FlowRhLogo } from "./FlowRhLogo";
import { apiFetch } from "../services/apiClient";

interface ForcePasswordChangeModalProps {
  isOpen: boolean;
  user: UserProfile;
  onPasswordChanged: (updatedUser: UserProfile) => void;
}

export const ForcePasswordChangeModal: React.FC<ForcePasswordChangeModalProps> = ({
  isOpen,
  user,
  onPasswordChanged
}) => {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    if (!currentPassword) {
      setErrorMsg("Informe a sua senha atual ou padrão para validação.");
      return;
    }

    if (newPassword.length < 6) {
      setErrorMsg("A nova senha deve possuir no mínimo 6 caracteres.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMsg("A confirmação da nova senha não confere.");
      return;
    }

    if (newPassword === "flowrh123") {
      setErrorMsg("A nova senha não pode ser a senha padrão de fábrica (flowrh123). Crie uma senha pessoal e segura.");
      return;
    }

    setIsLoading(true);

    try {
      const res = await apiFetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          currentPassword,
          newPassword
        })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setErrorMsg(data.error || "Senha anterior incorreta. Por favor verifique.");
        setIsLoading(false);
        return;
      }

      const { password: _removedPwd, ...cleanUser } = user;
      const updatedUser: UserProfile = data?.user || {
        ...cleanUser,
        mustChangePassword: false
      };

      onPasswordChanged(updatedUser);
    } catch {
      setErrorMsg("Não foi possível atualizar sua senha no servidor. Verifique sua conexão e tente novamente.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm select-none">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden border border-slate-100"
      >
        {/* Header com identidade e aviso de primeiro acesso */}
        <div className="bg-gradient-to-r from-[#0043FF] to-blue-700 text-white p-6 text-center">
          <div className="flex justify-center mb-2">
            <FlowRhLogo size="text-2xl" iconSize="h-8" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-white/10 rounded-full text-[11px] font-bold text-white/95 mt-1 border border-white/20">
            <KeyRound className="w-3.5 h-3.5" />
            <span>Definição Obrigatória de Senha</span>
          </div>
        </div>

        <div className="p-6">
          <div className="bg-amber-50 border border-amber-200/80 rounded-2xl p-3.5 mb-5 text-amber-900 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs">
              <span className="font-bold block">Primeiro Acesso / Redefinição de Senha</span>
              <span className="text-amber-800 text-[11px] leading-relaxed block mt-0.5">
                Olá, <strong>{user.name}</strong>! Por política corporativa de segurança, todo colaborador que acessa o sistema com a senha padrão deve cadastrar uma nova senha pessoal antes de prosseguir.
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="mb-4 bg-rose-50 border border-rose-200 text-rose-800 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
              <span>⚠️</span>
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                Senha Atual / Temporária
              </label>
              <div className="relative">
                <input
                  type={showCurrent ? "text" : "password"}
                  required
                  placeholder="Digite a senha atual"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none pr-10 font-medium"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent(!showCurrent)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <Lock className={`w-4 h-4 ${showCurrent ? "text-[#0043FF]" : ""}`} />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                Nova Senha Pessoal (Mínimo 6 caracteres)
              </label>
              <div className="relative">
                <input
                  type={showNew ? "text" : "password"}
                  required
                  placeholder="Crie sua nova senha pessoal"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none pr-10 font-medium"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowNew(!showNew)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <Lock className={`w-4 h-4 ${showNew ? "text-[#0043FF]" : ""}`} />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                Confirmar Nova Senha
              </label>
              <input
                type="password"
                required
                placeholder="Repita a nova senha para confirmar"
                className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none font-medium"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full mt-2 bg-[#0043FF] hover:bg-blue-700 disabled:bg-blue-300 text-white font-bold py-3 rounded-xl text-xs transition duration-200 shadow-md shadow-blue-500/10 flex items-center justify-center gap-2 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Salvando nova senha no banco...</span>
                </>
              ) : (
                <>
                  <CheckCircle className="w-4 h-4" />
                  <span>Definir Nova Senha e Acessar Plataforma</span>
                </>
              )}
            </button>
          </form>
        </div>
      </motion.div>
    </div>
  );
};
