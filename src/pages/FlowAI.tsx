import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Building2,
  FileCode2,
  KeyRound,
  MessageSquare,
  ShieldCheck
} from "lucide-react";
import { Company, UserProfile, UserRole } from "../types";
import { FlowAiConfigStatus, FlowAiSkill } from "../types/flowAi";
import { fetchFlowAiSkills } from "../services/flowAiService";
import { FlowAiChatWorkspace } from "../components/flowai/FlowAiChatWorkspace";
import { FlowAiSkillsManager } from "../components/flowai/FlowAiSkillsManager";
import { FlowAiProviderConfig } from "../components/flowai/FlowAiProviderConfig";

interface FlowAIProps {
  currentUser: UserProfile;
  activeCompany: Company | null;
  companies?: Company[];
  users?: UserProfile[];
  onSwitchCompany?: (companyId: string) => void;
}

type FlowAiSubTab = "chat" | "skills" | "config";

export const FlowAI: React.FC<FlowAIProps> = ({
  currentUser,
  activeCompany,
  companies = [],
  users = [],
  onSwitchCompany
}) => {
  const roleStr = String(currentUser.role || "").toLowerCase();
  const isSuperAdmin =
    currentUser.role === UserRole.SUPER_ADMIN || roleStr === "super_admin";
  const isHrManager =
    currentUser.role === UserRole.HR_MANAGER || roleStr === "hr_manager";
  const canManage = isSuperAdmin || isHrManager;

  // Super Admin pode escolher qualquer empresa; demais perfis ficam travados à própria empresa
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(
    activeCompany?.id || currentUser.company_id
  );
  const [activeSubTab, setActiveSubTab] = useState<FlowAiSubTab>("chat");
  const [chatSkills, setChatSkills] = useState<FlowAiSkill[]>([]);
  const [managedSkills, setManagedSkills] = useState<FlowAiSkill[]>([]);
  const [configStatus, setConfigStatus] = useState<FlowAiConfigStatus | null>(null);
  const [loadingSkills, setLoadingSkills] = useState(true);

  useEffect(() => {
    if (isSuperAdmin && activeCompany?.id) {
      setSelectedCompanyId(activeCompany.id);
    } else {
      setSelectedCompanyId(currentUser.company_id);
    }
  }, [activeCompany?.id, currentUser.company_id, isSuperAdmin]);

  const effectiveCompanyId = isSuperAdmin
    ? selectedCompanyId || activeCompany?.id || currentUser.company_id
    : currentUser.company_id;

  const effectiveCompany = useMemo(() => {
    const found = companies.find((c) => c.id === effectiveCompanyId);
    if (found) return found;
    if (activeCompany && activeCompany.id === effectiveCompanyId) return activeCompany;
    return activeCompany;
  }, [companies, effectiveCompanyId, activeCompany]);

  const loadSkillsAndStatus = useCallback(async () => {
    setLoadingSkills(true);
    try {
      const chatRes = await fetchFlowAiSkills({
        companyId: effectiveCompanyId,
        manage: false
      });
      setChatSkills(chatRes.skills || []);
      setConfigStatus(chatRes.configStatus || null);

      if (canManage) {
        const manageRes = await fetchFlowAiSkills({
          companyId: effectiveCompanyId,
          manage: true
        });
        setManagedSkills(manageRes.skills || []);
      } else {
        setManagedSkills([]);
      }
    } catch {
      setChatSkills([]);
      setManagedSkills([]);
    } finally {
      setLoadingSkills(false);
    }
  }, [effectiveCompanyId, canManage]);

  useEffect(() => {
    loadSkillsAndStatus();
  }, [loadSkillsAndStatus]);

  // Se o usuário não tiver permissão de gestão, nunca permanece fora da aba Conversas
  useEffect(() => {
    if (!canManage && activeSubTab !== "chat") {
      setActiveSubTab("chat");
    }
  }, [canManage, activeSubTab]);

  const handleCompanySelect = (nextCompanyId: string) => {
    if (!isSuperAdmin) return;
    setSelectedCompanyId(nextCompanyId);
    if (onSwitchCompany) {
      onSwitchCompany(nextCompanyId);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5 pb-6">
      {/* Cabeçalho da Página */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#0043FF] text-white flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                Flow IA
              </h1>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0043FF]" />
                Analista Consultivo · Somente Leitura
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Central multi-empresa de agentes em Markdown (.md), provedores independentes e governança imutável.
            </p>
          </div>
        </div>

        {/* Seletor de Empresa (Apenas Super Admin) ou Identificador Isolado */}
        <div className="flex flex-wrap items-center gap-2.5">
          {isSuperAdmin && companies.length > 0 ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <Building2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <label htmlFor="flow-ai-company-select" className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                Empresa:
              </label>
              <select
                id="flow-ai-company-select"
                value={effectiveCompanyId}
                onChange={(e) => handleCompanySelect(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white focus:outline-none cursor-pointer"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id} className="text-slate-900">
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <span>{effectiveCompany?.name || "Empresa ativa"}</span>
            </div>
          )}
        </div>
      </div>

      {/* Navegação por Sub-abas (Controle de Acesso RBAC) */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveSubTab("chat")}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
            activeSubTab === "chat"
              ? "border-[#0043FF] text-[#0043FF] dark:text-blue-400"
              : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          Conversas
          <span className="text-[11px] tabular-nums text-slate-400">
            ({chatSkills.length})
          </span>
        </button>

        {canManage && (
          <>
            <button
              type="button"
              onClick={() => setActiveSubTab("skills")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
                activeSubTab === "skills"
                  ? "border-[#0043FF] text-[#0043FF] dark:text-blue-400"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Agentes & Skills (.md)
              <span className="text-[11px] tabular-nums text-slate-400">
                ({managedSkills.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("config")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
                activeSubTab === "config"
                  ? "border-[#0043FF] text-[#0043FF] dark:text-blue-400"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              Configuração IA
            </button>
          </>
        )}
      </div>

      {/* Conteúdo da Aba Ativa */}
      {activeSubTab === "chat" && (
        <FlowAiChatWorkspace
          currentUser={currentUser}
          activeCompany={effectiveCompany || null}
          targetCompanyId={effectiveCompanyId}
          skills={chatSkills}
          configStatus={configStatus}
          canManage={canManage}
          onOpenConfigTab={() => setActiveSubTab("config")}
        />
      )}

      {activeSubTab === "skills" && canManage && (
        <FlowAiSkillsManager
          targetCompanyId={effectiveCompanyId}
          companyName={effectiveCompany?.name || "Empresa ativa"}
          companyUsers={users}
          skills={managedSkills}
          loading={loadingSkills}
          onRefresh={loadSkillsAndStatus}
        />
      )}

      {activeSubTab === "config" && canManage && (
        <FlowAiProviderConfig
          targetCompanyId={effectiveCompanyId}
          companyName={effectiveCompany?.name || "Empresa ativa"}
          isSuperAdmin={isSuperAdmin}
          onConfigUpdated={loadSkillsAndStatus}
        />
      )}
    </div>
  );
};
