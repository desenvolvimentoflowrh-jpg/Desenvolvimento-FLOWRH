import React, { useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  FileUp,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users
} from "lucide-react";
import { UserProfile } from "../../types";
import {
  FLOW_AI_CATEGORY_OPTIONS,
  FLOW_AI_ROLE_OPTIONS,
  FLOW_AI_STARTER_TEMPLATES,
  FlowAiAccessScope,
  FlowAiSkill,
  parseMarkdownSkillFile
} from "../../types/flowAi";
import {
  createFlowAiSkill,
  deleteFlowAiSkill,
  updateFlowAiSkill
} from "../../services/flowAiService";
import { SafeMarkdown } from "./SafeMarkdown";

interface FlowAiSkillsManagerProps {
  targetCompanyId: string;
  companyName: string;
  companyUsers: UserProfile[];
  skills: FlowAiSkill[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}

interface SkillDraft {
  id: string | null;
  name: string;
  description: string;
  category: string;
  file_name: string;
  markdown_content: string;
  trigger_keywords_text: string;
  is_active: boolean;
  access_scope: FlowAiAccessScope;
  allowed_roles: string[];
  allowed_user_ids: string[];
}

function createEmptyDraft(): SkillDraft {
  return {
    id: null,
    name: "",
    description: "",
    category: "Geral",
    file_name: "novo-agente.md",
    markdown_content: `# Novo Agente de RH\n\n## Papel do Agente\nDescreva aqui a especialidade analítica e como o agente deve estruturar respostas com base nos dados consultivos da empresa.\n\n## Diretrizes\n- Utilize apenas dados reais disponíveis na consulta.\n- Apresente resultados de forma objetiva e organizada.\n`,
    trigger_keywords_text: "",
    is_active: true,
    access_scope: "all_company",
    allowed_roles: ["hr_manager"],
    allowed_user_ids: []
  };
}

function skillToDraft(skill: FlowAiSkill): SkillDraft {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description || "",
    category: skill.category || "Geral",
    file_name: skill.file_name || `${skill.slug}.md`,
    markdown_content: skill.markdown_content || "",
    trigger_keywords_text: (skill.trigger_keywords || []).join(", "),
    is_active: Boolean(skill.is_active),
    access_scope: skill.access_scope || "all_company",
    allowed_roles: Array.isArray(skill.allowed_roles) ? skill.allowed_roles : [],
    allowed_user_ids: Array.isArray(skill.allowed_user_ids) ? skill.allowed_user_ids : []
  };
}

export const FlowAiSkillsManager: React.FC<FlowAiSkillsManagerProps> = ({
  targetCompanyId,
  companyName,
  companyUsers,
  skills,
  loading,
  onRefresh
}) => {
  const [searchTerm, setSearchTerm] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [draft, setDraft] = useState<SkillDraft>(() =>
    skills.length > 0 ? skillToDraft(skills[0]) : createEmptyDraft()
  );
  const [editorMode, setEditorMode] = useState<"edit" | "preview">("edit");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const eligibleUsers = useMemo(
    () =>
      companyUsers.filter(
        (u) =>
          u.company_id === targetCompanyId &&
          String(u.role || "").toLowerCase() !== "super_admin" &&
          u.active !== false
      ),
    [companyUsers, targetCompanyId]
  );

  const filteredSkills = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.file_name.toLowerCase().includes(q)
    );
  }, [skills, searchTerm]);

  const filteredUsersForPicker = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return eligibleUsers;
    return eligibleUsers.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.department || "").toLowerCase().includes(q)
    );
  }, [eligibleUsers, userSearch]);

  const handleImportMarkdownFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".md") && !file.type.includes("markdown") && !file.type.includes("text")) {
      setFeedback({ type: "error", text: "Selecione um arquivo Markdown (.md) válido." });
      return;
    }
    try {
      const content = await file.text();
      const parsed = parseMarkdownSkillFile(content, file.name);
      setDraft((prev) => ({
        ...prev,
        name: parsed.name,
        description: parsed.description || prev.description,
        category: parsed.category,
        file_name: parsed.file_name,
        markdown_content: parsed.markdown_content,
        trigger_keywords_text:
          parsed.trigger_keywords.length > 0
            ? parsed.trigger_keywords.join(", ")
            : prev.trigger_keywords_text
      }));
      setFeedback({ type: "success", text: `Arquivo "${parsed.file_name}" importado no editor. Clique em Salvar Agente para publicar.` });
    } catch {
      setFeedback({ type: "error", text: "Não foi possível ler o arquivo .md selecionado." });
    }
  };

  const handleApplyTemplate = (templateId: string) => {
    const tpl = FLOW_AI_STARTER_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    setDraft({
      id: null,
      name: tpl.name,
      description: tpl.description,
      category: tpl.category,
      file_name: tpl.file_name,
      markdown_content: tpl.markdown_content,
      trigger_keywords_text: tpl.trigger_keywords.join(", "),
      is_active: true,
      access_scope: "all_company",
      allowed_roles: ["hr_manager"],
      allowed_user_ids: []
    });
    setEditorMode("edit");
    setFeedback({ type: "success", text: `Modelo "${tpl.name}" carregado. Ajuste o escopo de acesso e clique em Salvar.` });
  };

  const handleExportMd = () => {
    const fileName = draft.file_name.toLowerCase().endsWith(".md")
      ? draft.file_name
      : `${draft.file_name || "skill"}.md`;
    const blob = new Blob([draft.markdown_content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleToggleRole = (roleValue: string) => {
    setDraft((prev) => {
      const exists = prev.allowed_roles.includes(roleValue);
      return {
        ...prev,
        allowed_roles: exists
          ? prev.allowed_roles.filter((r) => r !== roleValue)
          : [...prev.allowed_roles, roleValue]
      };
    });
  };

  const handleToggleUser = (userId: string) => {
    setDraft((prev) => {
      const exists = prev.allowed_user_ids.includes(userId);
      return {
        ...prev,
        allowed_user_ids: exists
          ? prev.allowed_user_ids.filter((id) => id !== userId)
          : [...prev.allowed_user_ids, userId]
      };
    });
  };

  const handleSave = async () => {
    if (!draft.name.trim() || !draft.markdown_content.trim()) {
      setFeedback({ type: "error", text: "Informe o nome do agente e o conteúdo Markdown (.md)." });
      return;
    }
    if (draft.access_scope === "roles" && draft.allowed_roles.length === 0) {
      setFeedback({ type: "error", text: "Selecione ao menos um perfil de acesso." });
      return;
    }
    if (draft.access_scope === "specific_users" && draft.allowed_user_ids.length === 0) {
      setFeedback({ type: "error", text: "Selecione ao menos um colaborador autorizado." });
      return;
    }

    setSaving(true);
    setFeedback(null);

    const payload = {
      company_id: targetCompanyId,
      name: draft.name.trim(),
      description: draft.description.trim(),
      category: draft.category,
      file_name: draft.file_name.trim() || "agente.md",
      markdown_content: draft.markdown_content,
      trigger_keywords: draft.trigger_keywords_text
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean),
      is_active: draft.is_active,
      access_scope: draft.access_scope,
      allowed_roles: draft.allowed_roles,
      allowed_user_ids: draft.allowed_user_ids
    };

    try {
      const res = draft.id
        ? await updateFlowAiSkill(draft.id, payload)
        : await createFlowAiSkill(payload);
      await onRefresh();
      setDraft(skillToDraft(res.skill));
      setFeedback({ type: "success", text: `Agente "${res.skill.name}" salvo com sucesso para ${companyName}.` });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Erro ao salvar agente." });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!draft.id) return;
    setDeleting(true);
    setFeedback(null);
    try {
      await deleteFlowAiSkill(draft.id, targetCompanyId);
      await onRefresh();
      setDraft(createEmptyDraft());
      setFeedback({ type: "success", text: "Agente removido com sucesso." });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Erro ao remover agente." });
    } finally {
      setDeleting(false);
    }
  };

  const formatAccessLabel = (s: FlowAiSkill): string => {
    if (s.access_scope === "all_company") return "Toda a empresa";
    if (s.access_scope === "roles") return `${s.allowed_roles.length} perfil(is)`;
    return `${s.allowed_user_ids.length} colaborador(es)`;
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[310px_1fr] gap-4">
      {/* Lista de Skills da Empresa */}
      <aside className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Agentes (.md)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {companyName}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDraft(createEmptyDraft());
                setFeedback(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar agente ou arquivo..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 max-h-[520px]">
          {loading ? (
            <div className="space-y-2 p-1">
              <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </div>
          ) : filteredSkills.length === 0 ? (
            <div className="text-center py-8 px-3">
              <FileCode2 className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Nenhuma skill cadastrada
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Importe um arquivo .md ou use um modelo pronto ao lado.
              </p>
            </div>
          ) : (
            filteredSkills.map((skill) => {
              const selected = draft.id === skill.id;
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => {
                    setDraft(skillToDraft(skill));
                    setFeedback(null);
                  }}
                  className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer ${
                    selected
                      ? "bg-blue-50/70 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800"
                      : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {skill.name}
                    </p>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                        skill.is_active
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                      }`}
                    >
                      {skill.is_active ? "Ativo" : "Inativo"}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {skill.file_name} · {formatAccessLabel(skill)}
                  </p>
                </button>
              );
            })
          )}
        </div>

        {/* Modelos Prontos */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#0043FF]" />
            Modelos Prontos (.md)
          </p>
          <div className="space-y-1">
            {FLOW_AI_STARTER_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleApplyTemplate(tpl.id)}
                className="w-full text-left px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-300 dark:hover:border-blue-600 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition cursor-pointer truncate"
              >
                + {tpl.name}
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Editor de Skill Markdown & Permissões */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-5">
        {/* Barra Superior + Upload .md */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {draft.id ? `Editar Agente: ${draft.name}` : "Criar Novo Agente (.md)"}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Carregue um arquivo Markdown (.md) ou edite as instruções e defina quais perfis ou colaboradores podem utilizá-lo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,text/markdown,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportMarkdownFile(file);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer whitespace-nowrap"
            >
              <FileUp className="w-3.5 h-3.5" />
              Importar .md
            </button>
            <button
              type="button"
              onClick={handleExportMd}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar .md
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center gap-2 ${
              feedback.type === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                : "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Metadados da Skill */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Nome do Agente *
            </label>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="Ex.: Analista de Ponto & Jornada"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Categoria
            </label>
            <select
              value={draft.category}
              onChange={(e) => setDraft((prev) => ({ ...prev, category: e.target.value }))}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
            >
              {FLOW_AI_CATEGORY_OPTIONS.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Arquivo (.md)
            </label>
            <input
              type="text"
              value={draft.file_name}
              onChange={(e) => setDraft((prev) => ({ ...prev, file_name: e.target.value }))}
              placeholder="analista-rh.md"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Palavras-chave (roteamento do Modo Automático, separadas por vírgula)
            </label>
            <input
              type="text"
              value={draft.trigger_keywords_text}
              onChange={(e) => setDraft((prev) => ({ ...prev, trigger_keywords_text: e.target.value }))}
              placeholder="ponto, jornada, atraso, hora extra"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Descrição Resumida
            </label>
            <input
              type="text"
              value={draft.description}
              onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Resumo curto exibido ao usuário ao escolher o agente"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
            />
          </div>
        </div>

        {/* Editor Markdown + Drag & Drop */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleImportMarkdownFile(file);
          }}
          className={`rounded-xl border transition overflow-hidden ${
            dragOver
              ? "border-[#0043FF] bg-blue-50/40 dark:bg-blue-950/20"
              : "border-slate-200 dark:border-slate-800"
          }`}
        >
          <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <FileCode2 className="w-3.5 h-3.5" />
              Instruções da Skill (Markdown .md) — arraste um arquivo .md aqui para importar
            </span>

            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setEditorMode("edit")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                  editorMode === "edit"
                    ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                Código .md
              </button>
              <button
                type="button"
                onClick={() => setEditorMode("preview")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                  editorMode === "preview"
                    ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <Eye className="w-3 h-3" />
                Prévia
              </button>
            </div>
          </div>

          {editorMode === "edit" ? (
            <textarea
              rows={11}
              value={draft.markdown_content}
              onChange={(e) => setDraft((prev) => ({ ...prev, markdown_content: e.target.value }))}
              className="w-full p-3.5 font-mono text-xs leading-relaxed bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 focus:outline-none resize-y"
              placeholder="# Nome do Agente&#10;&#10;Descreva as regras de análise em Markdown..."
            />
          ) : (
            <div className="p-4 min-h-[240px] max-h-[360px] overflow-y-auto bg-white dark:bg-slate-950">
              <SafeMarkdown content={draft.markdown_content} />
            </div>
          )}
        </div>

        {/* Governança de Acesso da Skill */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0043FF]" />
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Quem pode usar este agente
              </h4>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.is_active}
                onChange={(e) => setDraft((prev) => ({ ...prev, is_active: e.target.checked }))}
                className="rounded border-slate-300 text-[#0043FF] focus:ring-[#0043FF]"
              />
              Agente ativo no chat
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                { value: "all_company", label: "Toda a empresa", desc: "Todos os usuários ativos" },
                { value: "roles", label: "Perfis específicos", desc: "Por cargo / papel RBAC" },
                { value: "specific_users", label: "Colaboradores específicos", desc: "Seleção nominal" }
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, access_scope: opt.value }))}
                className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                  draft.access_scope === opt.value
                    ? "border-[#0043FF] bg-blue-50/70 dark:bg-blue-950/30"
                    : "border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                }`}
              >
                <p className="text-xs font-semibold text-slate-900 dark:text-white">{opt.label}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</p>
              </button>
            ))}
          </div>

          {draft.access_scope === "roles" && (
            <div className="flex flex-wrap gap-2 pt-1">
              {FLOW_AI_ROLE_OPTIONS.map((roleOpt) => {
                const checked = draft.allowed_roles.includes(roleOpt.value);
                return (
                  <button
                    key={roleOpt.value}
                    type="button"
                    onClick={() => handleToggleRole(roleOpt.value)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                      checked
                        ? "border-[#0043FF] bg-[#0043FF] text-white"
                        : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    }`}
                  >
                    {roleOpt.label}
                  </button>
                );
              })}
            </div>
          )}

          {draft.access_scope === "specific_users" && (
            <div className="space-y-2 pt-1">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filtrar colaborador por nome, e-mail ou departamento..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0043FF]"
                />
              </div>
              <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1">
                {filteredUsersForPicker.length === 0 ? (
                  <p className="text-xs text-slate-500 col-span-2 py-2">
                    Nenhum colaborador ativo encontrado para esta empresa.
                  </p>
                ) : (
                  filteredUsersForPicker.map((u) => {
                    const checked = draft.allowed_user_ids.includes(u.id);
                    return (
                      <label
                        key={u.id}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition ${
                          checked
                            ? "border-blue-300 dark:border-blue-700 bg-blue-50/60 dark:bg-blue-950/30"
                            : "border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleUser(u.id)}
                          className="rounded border-slate-300 text-[#0043FF]"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {u.name}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {u.department || "Geral"} · {u.role}
                          </p>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 pt-1">
            <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            As instruções em .md ficam sempre subordinadas às diretrizes imutáveis de somente leitura, zero dados inventados e encerramento automático em caso de desvio.
          </p>
        </div>

        {/* Rodapé de Ações */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {draft.id ? (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {deleting ? "Removendo..." : "Excluir Agente"}
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0043FF] hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? "Salvando..." : draft.id ? "Salvar Alterações" : "Publicar Agente"}
          </button>
        </div>
      </section>
    </div>
  );
};
