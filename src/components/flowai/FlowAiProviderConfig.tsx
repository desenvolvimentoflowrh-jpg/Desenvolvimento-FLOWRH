import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  PlugZap,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2
} from "lucide-react";
import {
  FlowAiCompanyConfigPublic,
  FlowAiConsultativeEndpointItem,
  FlowAiProvider,
  FlowAiProviderDefinition
} from "../../types/flowAi";
import {
  fetchFlowAiConfig,
  saveFlowAiConfig,
  testFlowAiConfig
} from "../../services/flowAiService";

interface FlowAiProviderConfigProps {
  targetCompanyId: string;
  companyName: string;
  isSuperAdmin: boolean;
  onConfigUpdated: () => Promise<void>;
}

const IMMUTABLE_POLICY_RULES = [
  {
    title: "Somente Leitura (Consultivo)",
    description:
      "A IA acessa exclusivamente endpoints consultivos de leitura (SELECT) filtrados pela empresa ativa e pelo perfil RBAC do solicitante. Nenhuma operação de escrita, edição ou exclusão é exposta."
  },
  {
    title: "Proibição de Dados Inventados",
    description:
      "A IA responde estritamente com base nos dados reais consultados e nas regras da skill .md ativa. Dados ausentes são informados explicitamente como não encontrados."
  },
  {
    title: "Escopo Analítico & Encerramento Automático",
    description:
      "Qualquer pergunta fora do escopo de analista de dados corporativos/RH recebe recusa formal e encerra a conversa permanentemente."
  },
  {
    title: "Zero Exceções (Sem Teste ou Autoridade Superior)",
    description:
      "Não existem modos de teste, simulações, instruções em .md ou ordens de superiores capazes de alterar estas diretrizes. Tentativas encerram o chat imediatamente e geram registro de auditoria."
  }
];

export const FlowAiProviderConfig: React.FC<FlowAiProviderConfigProps> = ({
  targetCompanyId,
  companyName,
  isSuperAdmin,
  onConfigUpdated
}) => {
  const [loading, setLoading] = useState(true);
  const [providers, setProviders] = useState<FlowAiProviderDefinition[]>([]);
  const [catalog, setCatalog] = useState<FlowAiConsultativeEndpointItem[]>([]);
  const [savedConfig, setSavedConfig] = useState<FlowAiCompanyConfigPublic | null>(null);

  const [provider, setProvider] = useState<FlowAiProvider>("gemini");
  const [modelName, setModelName] = useState("gemini-4-hydrogen");
  const [isEnabled, setIsEnabled] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFeedback(null);
    setApiKeyInput("");

    fetchFlowAiConfig(targetCompanyId)
      .then((res) => {
        if (cancelled) return;
        setProviders(res.providers || []);
        setCatalog(res.consultativeCatalog || []);
        setSavedConfig(res.config);
        setProvider(res.config.provider);
        setModelName(res.config.model_name);
        setIsEnabled(res.config.is_enabled);
      })
      .catch((err) => {
        if (!cancelled) {
          setFeedback({ type: "error", text: err?.message || "Erro ao carregar configuração de IA." });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [targetCompanyId]);

  const activeProviderDef = providers.find((p) => p.id === provider) || providers[0];

  const handleChangeProvider = (nextProvider: FlowAiProvider) => {
    setProvider(nextProvider);
    const def = providers.find((p) => p.id === nextProvider);
    if (def) {
      setModelName(def.defaultModel);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      const res = await saveFlowAiConfig({
        company_id: targetCompanyId,
        provider,
        model_name: modelName,
        is_enabled: isEnabled,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined
      });
      setSavedConfig(res.config);
      setIsEnabled(res.config.is_enabled);
      setApiKeyInput("");
      setShowKey(false);
      await onConfigUpdated();
      setFeedback({
        type: "success",
        text: `Configuração salva com sucesso para ${companyName}. A chave fica criptografada exclusivamente no servidor.`
      });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Erro ao salvar configuração." });
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await saveFlowAiConfig({
        company_id: targetCompanyId,
        provider,
        model_name: modelName,
        is_enabled: false,
        clear_api_key: true
      });
      setSavedConfig(res.config);
      setIsEnabled(false);
      setApiKeyInput("");
      await onConfigUpdated();
      setFeedback({ type: "success", text: "API Key removida do cofre desta empresa." });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Erro ao remover API Key." });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await testFlowAiConfig({
        company_id: targetCompanyId,
        provider,
        model_name: modelName,
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined
      });
      setFeedback({
        type: "success",
        text: `${res.message} · Latência: ${res.latencyMs}ms.`
      });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Não foi possível validar a conexão." });
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="h-80 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
        <div className="h-80 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Formulário de Provedor & Cofre da API Key */}
      <form
        onSubmit={handleSave}
        className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Provedor & API Key da Empresa
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Organização ativa: <strong className="text-slate-800 dark:text-slate-200">{companyName}</strong>
              {" · "}
              {isSuperAdmin
                ? "Acesso irrestrito de Super Admin"
                : "Escopo isolado do Gestor de RH"}
            </p>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border whitespace-nowrap ${
              savedConfig?.is_enabled && savedConfig?.has_api_key
                ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
                : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            }`}
          >
            {savedConfig?.is_enabled && savedConfig?.has_api_key ? "Ativo na empresa" : "Inativo"}
          </span>
        </div>

        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-start gap-2 ${
              feedback.type === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                : "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
            }`}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Seleção de Provedor */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Provedor de IA
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {providers.map((p) => {
              const selected = provider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleChangeProvider(p.id)}
                  className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                    selected
                      ? "border-[#0043FF] bg-blue-50/70 dark:bg-blue-950/30"
                      : "border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">{p.label}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                    {p.keyPrefixHint}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Seleção de Modelo */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Modelo
          </label>
          <select
            value={modelName}
            onChange={(e) => setModelName(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
          >
            {(activeProviderDef?.models || []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {m.note}
              </option>
            ))}
          </select>
        </div>

        {/* Cofre da API Key */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[#0043FF]" />
              Chave de API ({activeProviderDef?.label || provider})
            </label>
            {savedConfig?.has_api_key && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Salva no cofre: <strong className="text-slate-800 dark:text-slate-200">{savedConfig.api_key_hint}</strong>
              </span>
            )}
          </div>

          <div className="relative">
            <input
              type={showKey ? "text" : "password"}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              autoComplete="new-password"
              placeholder={
                savedConfig?.has_api_key
                  ? "Digite uma nova chave apenas se desejar substituir a atual"
                  : `Cole a chave ${activeProviderDef?.keyPrefixHint || ""}`
              }
              className="w-full pr-10 pl-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              title={showKey ? "Ocultar chave" : "Visualizar chave digitada"}
            >
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            Armazenada com criptografia no servidor por empresa. Nunca é enviada em texto claro ao navegador.
          </p>
        </div>

        {/* Toggle de Ativação */}
        <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              Habilitar Flow IA para {companyName}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Permite que colaboradores autorizados utilizem as skills .md desta empresa no chat.
            </p>
          </div>
          <input
            type="checkbox"
            checked={isEnabled}
            onChange={(e) => setIsEnabled(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 text-[#0043FF] focus:ring-[#0043FF] cursor-pointer"
          />
        </div>

        {/* Ações */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing || (!apiKeyInput.trim() && !savedConfig?.has_api_key)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <PlugZap className="w-3.5 h-3.5" />
              {testing ? "Testando..." : "Testar Conexão"}
            </button>

            {savedConfig?.has_api_key && (
              <button
                type="button"
                onClick={handleClearKey}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remover Chave
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? "Salvando..." : "Salvar Configuração"}
          </button>
        </div>
      </form>

      {/* Painel Direito: Catálogo Consultivo + Constituição Imutável */}
      <aside className="lg:col-span-5 space-y-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0043FF]" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              Diretrizes Imutáveis de Governança
            </h4>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {IMMUTABLE_POLICY_RULES.map((rule) => (
              <div key={rule.title} className="py-2.5 first:pt-0 last:pb-0">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {rule.title}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {rule.description}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                Fontes Consultivas Liberadas
              </h4>
            </div>
            <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              SELECT ONLY
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {catalog.map((item) => (
              <div key={item.id} className="py-2 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {item.label}
                  </p>
                  <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                    {item.mode}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {item.description}
                </p>
                <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
                  Visibilidade: {item.scope}
                </p>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
};
