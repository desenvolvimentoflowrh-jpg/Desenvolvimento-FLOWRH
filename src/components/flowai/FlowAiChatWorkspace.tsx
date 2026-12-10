import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Database,
  FileCode2,
  Lock,
  MessageSquarePlus,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2
} from "lucide-react";
import { Company, UserProfile } from "../../types";
import {
  FlowAiConfigStatus,
  FlowAiConversation,
  FlowAiConversationMode,
  FlowAiMessage,
  FlowAiSkill
} from "../../types/flowAi";
import {
  createFlowAiConversation,
  deleteFlowAiConversation,
  fetchFlowAiConversations,
  fetchFlowAiMessages,
  sendFlowAiChatMessage
} from "../../services/flowAiService";
import { SafeMarkdown } from "./SafeMarkdown";

interface FlowAiChatWorkspaceProps {
  currentUser: UserProfile;
  activeCompany: Company | null;
  targetCompanyId: string;
  skills: FlowAiSkill[];
  configStatus: FlowAiConfigStatus | null;
  canManage: boolean;
  onOpenConfigTab: () => void;
}

const SUGGESTED_QUERIES = [
  "Faça um resumo dos colaboradores ativos por departamento",
  "Existem marcações de ponto pendentes nos registros recentes?",
  "Quais férias estão programadas ou pendentes de aprovação?",
  "Resuma os últimos comunicados publicados no mural"
];

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  } catch {
    return "";
  }
}

export const FlowAiChatWorkspace: React.FC<FlowAiChatWorkspaceProps> = ({
  activeCompany,
  targetCompanyId,
  skills,
  configStatus,
  canManage,
  onOpenConfigTab
}) => {
  const [conversations, setConversations] = useState<FlowAiConversation[]>([]);
  const [activeConversation, setActiveConversation] = useState<FlowAiConversation | null>(null);
  const [messages, setMessages] = useState<FlowAiMessage[]>([]);
  const [selectedMode, setSelectedMode] = useState<FlowAiConversationMode>("auto");
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [inputText, setInputText] = useState("");
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeSkills = useMemo(() => skills.filter((s) => s.is_active), [skills]);

  const selectedSkillObj = useMemo(
    () => (selectedMode === "agent" && selectedSkillId ? activeSkills.find((s) => s.id === selectedSkillId) || null : null),
    [activeSkills, selectedMode, selectedSkillId]
  );

  // Carrega histórico de conversas ao trocar de empresa
  useEffect(() => {
    let cancelled = false;
    setLoadingConversations(true);
    setActiveConversation(null);
    setMessages([]);
    setErrorMsg(null);

    fetchFlowAiConversations(targetCompanyId)
      .then((res) => {
        if (cancelled) return;
        setConversations(res.conversations || []);
        if (res.conversations && res.conversations.length > 0) {
          const first = res.conversations[0];
          setActiveConversation(first);
          setSelectedMode(first.mode);
          setSelectedSkillId(first.skill_id);
        }
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err?.message || "Erro ao carregar conversas.");
      })
      .finally(() => {
        if (!cancelled) setLoadingConversations(false);
      });

    return () => {
      cancelled = true;
    };
  }, [targetCompanyId]);

  // Carrega mensagens da conversa ativa
  useEffect(() => {
    if (!activeConversation) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingMessages(true);
    fetchFlowAiMessages(activeConversation.id, targetCompanyId)
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages || []);
        if (res.conversation) {
          setActiveConversation(res.conversation);
        }
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err?.message || "Erro ao carregar histórico.");
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversation?.id, targetCompanyId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const handleStartNewConversation = async (
    overrideMode?: FlowAiConversationMode,
    overrideSkillId?: string | null
  ) => {
    const modeToUse = overrideMode ?? selectedMode;
    const skillToUse = modeToUse === "agent" ? (overrideSkillId ?? selectedSkillId) : null;
    setErrorMsg(null);

    try {
      const { conversation } = await createFlowAiConversation({
        company_id: targetCompanyId,
        mode: modeToUse,
        skill_id: skillToUse,
        title: "Nova análise"
      });
      setConversations((prev) => [conversation, ...prev.filter((c) => c.id !== conversation.id)]);
      setActiveConversation(conversation);
      setMessages([]);
      setSelectedMode(modeToUse);
      setSelectedSkillId(skillToUse);
    } catch (err: any) {
      setErrorMsg(err?.message || "Não foi possível iniciar uma nova conversa.");
    }
  };

  const handleDeleteConversation = async (convId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteFlowAiConversation(convId, targetCompanyId);
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeConversation?.id === convId) {
        setActiveConversation(null);
        setMessages([]);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Não foi possível excluir a conversa.");
    }
  };

  const handleSelectAgent = (mode: FlowAiConversationMode, skillId: string | null) => {
    setSelectedMode(mode);
    setSelectedSkillId(skillId);
    if (activeConversation && activeConversation.status === "terminated") {
      setActiveConversation(null);
      setMessages([]);
    }
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? inputText).trim();
    if (!text || sending) return;
    if (activeConversation?.status === "terminated") return;

    setErrorMsg(null);
    setSending(true);
    setInputText("");

    const optimisticUserMsg: FlowAiMessage = {
      id: `temp-${Date.now()}`,
      conversation_id: activeConversation?.id || "pending",
      company_id: targetCompanyId,
      role: "user",
      content: text,
      resolved_skill_id: selectedSkillId,
      resolved_skill_name: selectedSkillObj?.name || null,
      provider: null,
      model_name: null,
      data_sources_used: [],
      is_termination_notice: false,
      created_at: new Date().toISOString()
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const result = await sendFlowAiChatMessage({
        company_id: targetCompanyId,
        conversation_id: activeConversation?.id || null,
        mode: selectedMode,
        skill_id: selectedMode === "agent" ? selectedSkillId : null,
        message: text
      });

      setActiveConversation(result.conversation);
      setConversations((prev) => [
        result.conversation,
        ...prev.filter((c) => c.id !== result.conversation.id)
      ]);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserMsg.id),
        result.userMessage,
        result.assistantMessage
      ]);
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setInputText(text);
      if (err?.payload?.terminated && err?.payload?.conversation) {
        setActiveConversation(err.payload.conversation);
        setConversations((prev) =>
          prev.map((c) => (c.id === err.payload.conversation.id ? err.payload.conversation : c))
        );
      }
      setErrorMsg(err?.message || "Erro ao consultar o Flow IA.");
    } finally {
      setSending(false);
    }
  };

  const isTerminated = activeConversation?.status === "terminated";
  const isAiReady = Boolean(configStatus?.is_enabled && configStatus?.has_api_key);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-4 min-h-[640px] h-[calc(100vh-220px)] max-h-[820px]">
      {/* Coluna Esquerda: Seletor de Agentes + Histórico */}
      <aside className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-3 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleStartNewConversation()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap"
          >
            <MessageSquarePlus className="w-4 h-4 shrink-0" />
            Nova Conversa
          </button>
        </div>

        {/* Agentes / Modo Automático */}
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
            Modo de Atendimento
          </p>

          <button
            type="button"
            onClick={() => handleSelectAgent("auto", null)}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition cursor-pointer border ${
              selectedMode === "auto"
                ? "bg-blue-50/80 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300"
                : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200"
            }`}
          >
            <Wand2 className="w-4 h-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold truncate">Modo Automático</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Escolhe a melhor skill permitida
              </p>
            </div>
          </button>

          {activeSkills.length > 0 && (
            <div className="pt-1.5 space-y-1 max-h-44 overflow-y-auto">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                Agentes Disponíveis ({activeSkills.length})
              </p>
              {activeSkills.map((skill) => {
                const isSelected = selectedMode === "agent" && selectedSkillId === skill.id;
                return (
                  <button
                    key={skill.id}
                    type="button"
                    onClick={() => handleSelectAgent("agent", skill.id)}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left transition cursor-pointer border ${
                      isSelected
                        ? "bg-blue-50/80 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300"
                        : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium truncate">{skill.name}</p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {skill.category} · {skill.file_name}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Lista de Conversas */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1 mb-1">
            Histórico Recente
          </p>

          {loadingConversations ? (
            <div className="space-y-2 px-1 pt-1">
              <div className="h-9 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-9 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </div>
          ) : conversations.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 px-1 py-3">
              Nenhuma conversa registrada nesta empresa.
            </p>
          ) : (
            conversations.map((conv) => {
              const isCurrent = activeConversation?.id === conv.id;
              return (
                <div
                  key={conv.id}
                  onClick={() => {
                    setActiveConversation(conv);
                    setSelectedMode(conv.mode);
                    setSelectedSkillId(conv.skill_id);
                    setErrorMsg(null);
                  }}
                  className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg cursor-pointer border transition ${
                    isCurrent
                      ? "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700"
                      : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {conv.status === "terminated" && (
                        <Lock className="w-3 h-3 text-rose-500 shrink-0" />
                      )}
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                        {conv.title}
                      </p>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {formatShortDate(conv.updated_at)}
                      {conv.status === "terminated" ? " · Encerrada" : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    title="Excluir conversa"
                    onClick={(e) => handleDeleteConversation(conv.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-rose-600 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Coluna Direita: Área de Chat */}
      <section className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden min-w-0">
        {/* Cabeçalho do Chat */}
        <header className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-[#0043FF] dark:text-blue-400 shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {selectedMode === "agent" && selectedSkillObj
                  ? selectedSkillObj.name
                  : "Flow IA · Modo Automático"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {activeCompany?.name || "Empresa ativa"} · Somente leitura consultiva · Zero dados inventados
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 font-medium text-[11px] whitespace-nowrap">
              <Database className="w-3 h-3 text-slate-500" />
              Leitura Exclusiva
            </span>
          </div>
        </header>

        {/* Aviso se a API Key ainda não estiver configurada */}
        {!isAiReady && (
          <div className="px-4 py-3 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-semibold">Provedor de IA pendente para esta empresa</p>
                <p className="text-amber-800/90 dark:text-amber-300/90">
                  Vincule uma API Key (Gemini, OpenAI ou Anthropic) e ative o serviço para iniciar análises reais.
                </p>
              </div>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={onOpenConfigTab}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Configurar IA
              </button>
            )}
          </div>
        )}

        {/* Área de Mensagens */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {loadingMessages ? (
            <div className="space-y-3">
              <div className="h-14 w-2/3 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-24 w-3/4 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto py-8">
              <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[#0043FF] dark:text-blue-400 mb-3">
                <Sparkles className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Analista de Dados Consultivo de RH
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                Consulte indicadores de colaboradores, ponto, férias, folha e comunicados da sua empresa com base estritamente nos registros reais autorizados para o seu perfil. Perguntas fora do escopo analítico encerram a sessão automaticamente.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-5 w-full">
                {SUGGESTED_QUERIES.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={!isAiReady || sending}
                    onClick={() => handleSend(prompt)}
                    className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-xs text-slate-700 dark:text-slate-200 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              const isTermination = msg.is_termination_notice;
              return (
                <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 border ${
                      isUser
                        ? "bg-[#0043FF] text-white border-[#0043FF]"
                        : isTermination
                          ? "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100"
                          : "bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
                    }`}
                  >
                    {!isUser && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] mb-1.5 text-slate-500 dark:text-slate-400">
                        {isTermination ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700 dark:text-rose-300">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Política Imutável · Conversa Encerrada
                          </span>
                        ) : (
                          <>
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {msg.resolved_skill_name || "Analista Flow IA"}
                            </span>
                            {msg.model_name && <span>· {msg.model_name}</span>}
                          </>
                        )}
                        <span className="tabular-nums">· {formatShortTime(msg.created_at)}</span>
                      </div>
                    )}

                    {isUser ? (
                      <p className="text-sm whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                    ) : (
                      <SafeMarkdown content={msg.content} />
                    )}

                    {!isUser && !isTermination && msg.data_sources_used && msg.data_sources_used.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-700/80 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-medium">Fontes consultivas (leitura):</span>{" "}
                        {msg.data_sources_used.join(" · ")}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex justify-start">
              <div className="px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
                Consultando base somente leitura e analisando resposta...
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Erro operacional */}
        {errorMsg && (
          <div className="mx-4 mb-2 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-rose-600 hover:underline font-medium shrink-0 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Rodapé: Bloqueado (Encerrado) ou Campo de Envio */}
        {isTerminated ? (
          <div className="p-4 border-t border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Lock className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-rose-900 dark:text-rose-100">
                  Conversa encerrada permanentemente por diretriz de segurança
                </p>
                <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">
                  {activeConversation?.termination_reason ||
                    "Solicitação fora do escopo consultivo ou tentativa de alteração das regras."}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleStartNewConversation()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              Iniciar Nova Conversa
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-end gap-2 bg-white dark:bg-slate-900"
          >
            <textarea
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                isAiReady
                  ? "Faça uma pergunta analítica sobre os dados consultivos da empresa..."
                  : "Aguardando ativação da API Key da empresa..."
              }
              disabled={sending}
              className="flex-1 resize-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0043FF] max-h-32"
            />
            <button
              type="submit"
              disabled={!inputText.trim() || sending}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              Enviar
            </button>
          </form>
        )}
      </section>
    </div>
  );
};
