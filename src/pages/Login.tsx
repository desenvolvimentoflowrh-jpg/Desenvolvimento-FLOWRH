import React, { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Lock,
  RefreshCw,
  UserCheck,
  ShieldAlert,
  Sparkles,
  Building2,
  CheckCircle2,
  ArrowLeft,
  Clock
} from "lucide-react";
import { UserProfile, Company } from "../types";
import { FlowRhLogo } from "../components/FlowRhLogo";
import { setSessionToken } from "../services/apiClient";
import { supabase } from "../services/supabase";

interface LoginProps {
  users: UserProfile[];
  companies?: Company[];
  revocationNotice?: string | null;
  onDismissRevocation?: () => void;
  onLoginSuccess: (user: UserProfile) => void;
}

interface VerifiedInviteDetails {
  id: string;
  email: string;
  role: string;
  department: string;
  invited_by: string;
  expires_at?: string;
  company_name: string;
  company_segment?: string;
}

export const Login: React.FC<LoginProps> = ({
  revocationNotice,
  onDismissRevocation,
  onLoginSuccess
}) => {
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  // Fluxo de Ativação por Link Único de Convite (?invite=<token>)
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteDetails, setInviteDetails] = useState<VerifiedInviteDetails | null>(null);
  const [inviteError, setInviteError] = useState("");
  const [activateName, setActivateName] = useState("");
  const [activatePassword, setActivatePassword] = useState("");
  const [activateConfirm, setActivateConfirm] = useState("");
  const [activating, setActivating] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("invite")?.trim();
    if (!token) return;

    setInviteToken(token);
    setInviteLoading(true);
    setInviteError("");

    fetch(`/api/invitations/verify?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.valid) {
          setInviteError(data?.error || "Link de convite inválido ou expirado.");
          setInviteDetails(null);
          return;
        }
        setInviteDetails(data.invitation);
        const defaultName = (data.invitation.email || "")
          .split("@")[0]
          .replace(/[._-]+/g, " ")
          .replace(/\b\w/g, (l: string) => l.toUpperCase());
        setActivateName(defaultName);
      })
      .catch(() => {
        setInviteError("Não foi possível validar o link de convite. Tente novamente.");
      })
      .finally(() => {
        setInviteLoading(false);
      });
  }, []);

  const exitInviteMode = () => {
    setInviteToken(null);
    setInviteDetails(null);
    setInviteError("");
    if (window.location.search.includes("invite=")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  };

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteToken) return;
    setInviteError("");

    if (activateName.trim().length < 2) {
      setInviteError("Informe seu nome completo.");
      return;
    }
    if (activatePassword.length < 6) {
      setInviteError("A senha pessoal deve conter pelo menos 6 caracteres.");
      return;
    }
    if (activatePassword === "flowrh123") {
      setInviteError("Escolha uma senha pessoal diferente da senha padrão.");
      return;
    }
    if (activatePassword !== activateConfirm) {
      setInviteError("As senhas digitadas não coincidem.");
      return;
    }

    setActivating(true);
    try {
      const res = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: inviteToken,
          name: activateName.trim(),
          password: activatePassword
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setInviteError(data?.error || "Não foi possível ativar sua conta.");
        setActivating(false);
        return;
      }

      if (data?.user && data?.token) {
        setSessionToken(data.token);
        if (supabase && data.refreshToken) {
          await supabase.auth
            .setSession({ access_token: data.token, refresh_token: data.refreshToken })
            .catch(() => {});
        }
        window.history.replaceState({}, "", window.location.pathname);
        onLoginSuccess(data.user);
        return;
      }
      setInviteError("Resposta inesperada ao ativar conta. Tente fazer login.");
    } catch {
      setInviteError("Erro de conexão ao ativar sua conta.");
    } finally {
      setActivating(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    if (onDismissRevocation) onDismissRevocation();
    setLoginLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: loginEmail.trim().toLowerCase(),
          password: loginPassword
        })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setLoginError(data.error || "E-mail corporativo ou senha inválidos.");
        setLoginLoading(false);
        return;
      }

      if (data?.user && data?.token) {
        setSessionToken(data.token);
        if (supabase && data.refreshToken) {
          await supabase.auth
            .setSession({ access_token: data.token, refresh_token: data.refreshToken })
            .catch(() => {});
        }
        setLoginLoading(false);
        onLoginSuccess(data.user);
        return;
      }

      setLoginError("Resposta inesperada do servidor de autenticação. Tente novamente.");
      setLoginLoading(false);
    } catch {
      setLoginError(
        "Não foi possível conectar ao servidor de autenticação. Verifique sua conexão e tente novamente."
      );
      setLoginLoading(false);
    }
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
            {inviteToken
              ? "Ativação Exclusiva de Novo Colaborador"
              : "Plataforma SaaS de Gestão de Pessoas & Ponto Digital"}
          </p>
        </div>

        <div className="p-8">
          {/* Modo de Ativação por Link de Convite */}
          {inviteToken ? (
            <div className="space-y-4">
              {inviteLoading ? (
                <div className="py-10 text-center space-y-3">
                  <RefreshCw className="w-7 h-7 text-[#0043FF] animate-spin mx-auto" />
                  <p className="text-xs font-semibold text-slate-600">
                    Validando seu link exclusivo de convite...
                  </p>
                </div>
              ) : inviteDetails ? (
                <form onSubmit={handleActivateSubmit} className="space-y-4">
                  <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-100 space-y-1.5">
                    <div className="flex items-center gap-2 text-[#0043FF] font-black text-xs">
                      <Building2 className="w-4 h-4 shrink-0" />
                      <span>{inviteDetails.company_name}</span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Você foi convidado(a) por <strong>{inviteDetails.invited_by}</strong> para o setor{" "}
                      <strong>{inviteDetails.department}</strong>.
                    </p>
                    {inviteDetails.expires_at && (
                      <p className="text-[10px] text-slate-500 flex items-center gap-1 pt-0.5">
                        <Clock className="w-3 h-3" />
                        Link válido até{" "}
                        {new Date(inviteDetails.expires_at).toLocaleString("pt-BR", {
                          dateStyle: "short",
                          timeStyle: "short"
                        })}
                      </p>
                    )}
                  </div>

                  {inviteError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs font-medium flex items-start gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{inviteError}</span>
                    </div>
                  )}

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                      E-mail Corporativo (Vinculado ao Convite)
                    </label>
                    <input
                      type="email"
                      disabled
                      value={inviteDetails.email}
                      className="w-full border border-slate-200 bg-slate-100 text-slate-500 rounded-xl px-3 py-2.5 text-xs font-semibold"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                      Seu Nome Completo
                    </label>
                    <input
                      type="text"
                      required
                      value={activateName}
                      onChange={(e) => setActivateName(e.target.value)}
                      placeholder="Digite seu nome completo"
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                      Crie sua Senha Pessoal (mín. 6 caracteres)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={activatePassword}
                      onChange={(e) => setActivatePassword(e.target.value)}
                      placeholder="Defina sua senha pessoal"
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 tracking-wider">
                      Confirmar Senha Pessoal
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={activateConfirm}
                      onChange={(e) => setActivateConfirm(e.target.value)}
                      placeholder="Repita sua senha pessoal"
                      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-xs focus:border-[#0043FF] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={activating}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-3 rounded-xl text-xs transition shadow-md flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {activating ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        Ativando sua conta...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Ativar Conta e Entrar
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={exitInviteMode}
                    className="w-full text-[11px] font-bold text-slate-500 hover:text-slate-800 py-1.5 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Voltar para a tela de login
                  </button>
                </form>
              ) : (
                <div className="space-y-4 text-center py-4">
                  <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                    <ShieldAlert className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-black text-slate-900">Convite Indisponível</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {inviteError || "Este link de ativação não é mais válido."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={exitInviteMode}
                    className="w-full bg-[#0043FF] hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" /> Ir para o Login Padrão
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {revocationNotice && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-5 bg-amber-50 border border-amber-200 text-amber-900 p-3.5 rounded-2xl text-xs flex items-start gap-2.5"
                >
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-bold block">Sessão Encerrada</span>
                    <span className="leading-normal block">{revocationNotice}</span>
                  </div>
                </motion.div>
              )}

              {loginError && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-6 bg-rose-50 border border-rose-200 text-rose-800 p-3.5 rounded-2xl text-xs flex items-start gap-2.5"
                >
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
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
              <div className="mt-6 pt-5 border-t border-slate-100 text-center flex items-center justify-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#0043FF]" />
                <p className="text-[11px] text-slate-400 font-medium">
                  Acesso restrito e criptografado com validação em tempo real.
                </p>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};
