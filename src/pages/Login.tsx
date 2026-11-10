import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  Lock,
  RefreshCw,
  UserCheck
} from "lucide-react";
import { UserProfile, Company } from "../types";
import { FlowRhLogo } from "../components/FlowRhLogo";

interface LoginProps {
  users: UserProfile[];
  companies?: Company[];
  onLoginSuccess: (user: UserProfile) => void;
}

export const Login: React.FC<LoginProps> = ({
  users,
  companies,
  onLoginSuccess
}) => {
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setLoginLoading(true);

    try {
      // Autenticação direta no banco de dados via API REST segura
      // O sistema detecta automaticamente a organização vinculada ao colaborador
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: loginEmail.trim().toLowerCase(),
          password: loginPassword
        })
      });

      const data = await res.json();

      if (!res.ok) {
        setLoginError(data.error || "Falha na autenticação com o banco de dados.");
        setLoginLoading(false);
        return;
      }

      if (data?.user) {
        setLoginLoading(false);
        onLoginSuccess(data.user);
        return;
      }
    } catch (err) {
      console.warn("Erro ao comunicar com /api/auth/login, executando validação local:", err);
    }

    // Fallback de contingência caso a rede do endpoint esteja inacessível
    const targetUser = users.find(
      (u) => u.email.toLowerCase() === loginEmail.trim().toLowerCase()
    );

    if (!targetUser) {
      setLoginError(
        "E-mail corporativo não encontrado. Por favor, verifique se digitou corretamente ou entre em contato com o suporte."
      );
      setLoginLoading(false);
      return;
    }

    if (targetUser.active === false) {
      setLoginError(
        "Acesso Negado! Esta conta de colaborador foi inativada. Por favor, entre em contato com o suporte para reativação."
      );
      setLoginLoading(false);
      return;
    }

    // Validação de assinatura ativa da organização
    const userCompany = companies?.find((c) => c.id === targetUser.company_id);
    if (targetUser.role !== "super_admin" && userCompany) {
      const today = new Date().toISOString().slice(0, 10);
      const isExpired = Boolean(userCompany.inactivationDate && today >= userCompany.inactivationDate);
      if (userCompany.active === false || isExpired) {
        const dateMsg = userCompany.inactivationDate
          ? ` em ${new Date(userCompany.inactivationDate + "T12:00:00").toLocaleDateString("pt-BR")}`
          : "";
        setLoginError(
          `Acesso Suspenso! A assinatura da organização "${userCompany.name}" está inativada${dateMsg}. Entre em contato com a equipe de suporte ou financeiro da Flow RH.`
        );
        setLoginLoading(false);
        return;
      }
    }

    const expectedPassword = targetUser.password || "123456";
    if (loginPassword !== expectedPassword) {
      setLoginError(
        "Senha incorreta! Por favor, verifique se digitou corretamente ou entre em contato com o suporte."
      );
      setLoginLoading(false);
      return;
    }

    setLoginLoading(false);
    onLoginSuccess(targetUser);
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4 relative overflow-hidden select-none">
      {/* Background Orbs */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-[#0043FF]/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-purple-600/15 rounded-full blur-3xl pointer-events-none" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden border border-slate-100 z-10"
      >
        {/* Card Header */}
        <div className="bg-[#0043FF] text-white p-8 text-center relative">
          <div className="flex justify-center mb-3">
            <FlowRhLogo size="text-3xl" iconSize="h-10" />
          </div>
          <p className="text-xs text-blue-100/90 font-medium">
            Plataforma SaaS de Gestão de Pessoas & Ponto Digital
          </p>
        </div>

        <div className="p-8">
          {loginError && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-6 bg-rose-50 border border-rose-200 text-rose-800 p-3.5 rounded-2xl text-xs flex items-start gap-2.5"
            >
              <span className="text-base shrink-0">⚠️</span>
              <span className="font-medium leading-normal">{loginError}</span>
            </motion.div>
          )}

          <form onSubmit={handleFormSubmit} className="space-y-4">
            {/* Email Input */}
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                E-mail Corporativo
              </label>
              <div className="relative">
                <input
                  type="email"
                  required
                  placeholder="seu.nome@empresa.com"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none pr-10"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                />
                <span className="absolute right-3 top-3.5 text-slate-400 text-xs font-bold">
                  @
                </span>
              </div>
            </div>

            {/* Password Input */}
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                Senha de Acesso
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  placeholder="Sua senha secreta"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none pr-10"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-3.5 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                >
                  <Lock className={`w-4 h-4 ${showPassword ? "text-[#0043FF]" : ""}`} />
                </button>
              </div>
            </div>

            {/* Login Button */}
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full bg-[#0043FF] hover:bg-blue-700 disabled:bg-blue-300 text-white font-bold py-3 rounded-xl text-xs transition duration-200 shadow-md shadow-blue-500/10 flex items-center justify-center gap-2 cursor-pointer mt-2"
            >
              {loginLoading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Autenticando...
                </>
              ) : (
                <>
                  <UserCheck className="w-4 h-4" />
                  Entrar no Painel Flow RH
                </>
              )}
            </button>
          </form>

          {/* Secure Portal Footer Notice */}
          <div className="mt-6 pt-5 border-t border-slate-100 text-center">
            <p className="text-[11px] text-slate-400 font-medium">
              Acesso restrito e criptografado com validação em tempo real.
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
