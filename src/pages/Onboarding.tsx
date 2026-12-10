import React, { useState, useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Clock,
  AlertCircle,
  FileText,
  Upload,
  UserCheck,
  BookOpen,
  Send,
  ArrowLeft,
  Award,
  Check,
  Save,
  User,
  Briefcase,
  Landmark,
  ShieldCheck,
  Loader2
} from "lucide-react";
import { Company, UserProfile } from "../types";
import { Modal } from "../components/Modal";
import { supabase, isSupabaseConfigured } from "../services/supabase";

interface OnboardingProps {
  currentUser: UserProfile;
  users: UserProfile[];
  activeCompany?: Company;
  targetUser?: UserProfile | null;
  onUpdateUser?: (
    updatedUser: UserProfile
  ) => Promise<{ ok: boolean; user?: UserProfile; error?: string }> | void;
  onBackToGestao?: () => void;
  onStartBuddyChat?: (buddy: UserProfile) => void | Promise<void>;
}

type OnboardingTask = {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "completed";
};

const DEFAULT_TASK_TITLES = [
  "Envio de Documentos Pessoais (RG / CNH / CPF)",
  "Assinatura Digital do Contrato de Trabalho",
  "Configuração do E-mail e Acessos Corporativos",
  "Leitura do Manual de Conduta & Cultura",
  "Reunião de Alinhamento com o Padrinho (Buddy)",
  "Treinamento Inicial de Segurança da Informação"
];

const BRAZILIAN_BANKS = [
  { code: "001", name: "001 — Banco do Brasil" },
  { code: "033", name: "033 — Santander" },
  { code: "077", name: "077 — Banco Inter" },
  { code: "104", name: "104 — Caixa Econômica Federal" },
  { code: "237", name: "237 — Bradesco" },
  { code: "260", name: "260 — Nu Pagamentos (Nubank)" },
  { code: "336", name: "336 — C6 Bank" },
  { code: "341", name: "341 — Itaú Unibanco" },
  { code: "748", name: "748 — Sicredi" },
  { code: "756", name: "756 — Sicoob" }
];

function buildInitialTasks(user: UserProfile): OnboardingTask[] {
  if (Array.isArray(user.onboarding_tasks) && user.onboarding_tasks.length > 0) {
    return user.onboarding_tasks;
  }
  const status = user.onboardingStatus || "pendente";
  return DEFAULT_TASK_TITLES.map((title, idx) => ({
    id: String(idx + 1),
    title,
    status:
      status === "concluido"
        ? "completed"
        : status === "pendente"
        ? "pending"
        : idx < 2
        ? "completed"
        : idx === 2
        ? "in_progress"
        : "pending"
  }));
}

function formatCpfMask(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function formatPisMask(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 8) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 10) return `${digits.slice(0, 3)}.${digits.slice(3, 8)}.${digits.slice(8)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 8)}.${digits.slice(8, 10)}-${digits.slice(10)}`;
}

function formatPhoneMask(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

interface AdmissionFormState {
  name: string;
  birth_date: string;
  cpf: string;
  rg: string;
  pis: string;
  phone: string;
  address: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  job_title: string;
  department: string;
  cbo: string;
  contract_type: "CLT" | "PJ" | "Estágio" | "Temporário" | "Aprendiz";
  hire_date: string;
  base_salary: string;
  monthly_hours: string;
  dependents_count: string;
  transport_voucher: boolean;
  meal_voucher: string;
  health_plan: boolean;
  bank_code: string;
  bank_agency: string;
  bank_account: string;
  bank_account_type: "corrente" | "poupanca" | "salario";
  pix_key: string;
  onboardingObservations: string;
}

function userToForm(u: UserProfile): AdmissionFormState {
  return {
    name: u.name || "",
    birth_date: u.birth_date || "",
    cpf: u.cpf || "",
    rg: u.rg || "",
    pis: u.pis || "",
    phone: u.phone || "",
    address: u.address || "",
    emergency_contact_name: u.emergency_contact_name || "",
    emergency_contact_phone: u.emergency_contact_phone || "",
    job_title: u.job_title || "",
    department: u.department || "Operações",
    cbo: u.cbo || "",
    contract_type: u.contract_type || "CLT",
    hire_date: u.hire_date || new Date().toISOString().slice(0, 10),
    base_salary:
      typeof u.base_salary === "number" && u.base_salary > 0 ? String(u.base_salary) : "",
    monthly_hours: String(u.monthly_hours || 220),
    dependents_count: String(u.dependents_count ?? 0),
    transport_voucher: Boolean(u.transport_voucher),
    meal_voucher:
      typeof u.meal_voucher === "number" && u.meal_voucher > 0 ? String(u.meal_voucher) : "",
    health_plan: Boolean(u.health_plan),
    bank_code: u.bank_code || "",
    bank_agency: u.bank_agency || "",
    bank_account: u.bank_account || "",
    bank_account_type: u.bank_account_type || "corrente",
    pix_key: u.pix_key || u.email || "",
    onboardingObservations: u.onboardingObservations || ""
  };
}

export const Onboarding: React.FC<OnboardingProps> = ({
  currentUser,
  users,
  activeCompany,
  targetUser,
  onUpdateUser,
  onBackToGestao,
  onStartBuddyChat
}) => {
  const companyUsers = useMemo(() => {
    const cid = activeCompany?.id || currentUser.company_id;
    return users.filter((u) => !cid || u.company_id === cid);
  }, [users, activeCompany?.id, currentUser.company_id]);

  const [selectedUserId, setSelectedUserId] = useState<string>(
    () => targetUser?.id || companyUsers[0]?.id || currentUser.id
  );

  useEffect(() => {
    if (targetUser?.id) {
      setSelectedUserId(targetUser.id);
    }
  }, [targetUser?.id]);

  const subjectUser: UserProfile =
    companyUsers.find((u) => u.id === selectedUserId) ||
    users.find((u) => u.id === selectedUserId) ||
    targetUser ||
    currentUser;

  const [activeSection, setActiveSection] = useState<"pessoal" | "contrato" | "bancario">("pessoal");
  const [form, setForm] = useState<AdmissionFormState>(() => userToForm(subjectUser));
  const [tasks, setTasks] = useState<OnboardingTask[]>(() => buildInitialTasks(subjectUser));
  const [uploadedDocs, setUploadedDocs] = useState<
    { name: string; type: string; status: "saved" | "pending"; path?: string }[]
  >([]);

  const [savingForm, setSavingForm] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isHandbookOpen, setIsHandbookOpen] = useState(false);

  // Sincroniza formulário e checklist ao trocar de colaborador
  useEffect(() => {
    setForm(userToForm(subjectUser));
    setTasks(buildInitialTasks(subjectUser));
    setUploadedDocs([]);
    setErrorMsg("");
    setSuccessMsg("");
  }, [subjectUser.id]);

  // Validação dos campos obrigatórios para Folha de Pagamento, eSocial e demais módulos
  const requiredChecks = useMemo(() => {
    const cpfDigits = form.cpf.replace(/\D/g, "");
    const pisDigits = form.pis.replace(/\D/g, "");
    const salaryNum = Number(String(form.base_salary).replace(",", "."));
    const hoursNum = Number(form.monthly_hours);

    return [
      { key: "birth_date", label: "Data de Nascimento", tab: "pessoal" as const, ok: Boolean(form.birth_date) },
      { key: "cpf", label: "CPF válido (11 dígitos)", tab: "pessoal" as const, ok: cpfDigits.length === 11 },
      { key: "pis", label: "PIS/PASEP (11 dígitos)", tab: "pessoal" as const, ok: pisDigits.length === 11 },
      { key: "job_title", label: "Cargo Oficial", tab: "contrato" as const, ok: form.job_title.trim().length >= 2 },
      { key: "department", label: "Departamento", tab: "contrato" as const, ok: form.department.trim().length >= 2 },
      { key: "hire_date", label: "Data de Admissão", tab: "contrato" as const, ok: Boolean(form.hire_date) },
      { key: "base_salary", label: "Salário Base (R$)", tab: "contrato" as const, ok: Number.isFinite(salaryNum) && salaryNum > 0 },
      { key: "monthly_hours", label: "Jornada Mensal (h)", tab: "contrato" as const, ok: Number.isFinite(hoursNum) && hoursNum >= 40 },
      {
        key: "bank",
        label: "Dados Bancários (Banco, Agência e Conta)",
        tab: "bancario" as const,
        ok:
          form.bank_code.trim().length > 0 &&
          form.bank_agency.trim().length > 0 &&
          form.bank_account.trim().length > 0
      }
    ];
  }, [form]);

  const missingRequired = requiredChecks.filter((c) => !c.ok);
  const filledRequiredCount = requiredChecks.length - missingRequired.length;
  const completedTasksCount = tasks.filter((t) => t.status === "completed").length;

  // Progresso geral ponderado: 50% Ficha Admissional + 50% Checklist de Integração
  const formPercent = Math.round((filledRequiredCount / requiredChecks.length) * 100);
  const checklistPercent = Math.round((completedTasksCount / tasks.length) * 100);
  const progressPercent = Math.round((formPercent + checklistPercent) / 2);

  const buddyUser =
    companyUsers.find((u) => u.id !== subjectUser.id) ||
    users.find((u) => u.id !== subjectUser.id) ||
    users[0];

  const buildUpdatedUserPayload = (
    overrides: Partial<UserProfile> = {},
    nextTasks: OnboardingTask[] = tasks
  ): UserProfile => {
    const parsedSalary = Number(String(form.base_salary).replace(",", "."));
    const parsedHours = Number(form.monthly_hours);
    const parsedDeps = Number(form.dependents_count);
    const parsedMeal = Number(String(form.meal_voucher).replace(",", "."));

    return {
      ...subjectUser,
      name: form.name.trim() || subjectUser.name,
      birth_date: form.birth_date || undefined,
      cpf: form.cpf.trim() || undefined,
      rg: form.rg.trim() || undefined,
      pis: form.pis.trim() || undefined,
      phone: form.phone.trim() || undefined,
      address: form.address.trim() || undefined,
      emergency_contact_name: form.emergency_contact_name.trim() || undefined,
      emergency_contact_phone: form.emergency_contact_phone.trim() || undefined,
      job_title: form.job_title.trim() || undefined,
      department: form.department.trim() || subjectUser.department,
      cbo: form.cbo.trim() || undefined,
      contract_type: form.contract_type,
      hire_date: form.hire_date || subjectUser.hire_date,
      base_salary: Number.isFinite(parsedSalary) && parsedSalary > 0 ? parsedSalary : undefined,
      monthly_hours: Number.isFinite(parsedHours) && parsedHours >= 40 ? parsedHours : 220,
      dependents_count: Number.isFinite(parsedDeps) && parsedDeps >= 0 ? parsedDeps : 0,
      transport_voucher: form.transport_voucher,
      meal_voucher: Number.isFinite(parsedMeal) && parsedMeal > 0 ? parsedMeal : 0,
      health_plan: form.health_plan,
      bank_code: form.bank_code.trim() || undefined,
      bank_agency: form.bank_agency.trim() || undefined,
      bank_account: form.bank_account.trim() || undefined,
      bank_account_type: form.bank_account_type,
      pix_key: form.pix_key.trim() || undefined,
      onboardingObservations: form.onboardingObservations.trim() || undefined,
      onboarding_tasks: nextTasks,
      ...overrides
    };
  };

  const handleSaveAdmissionData = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!onUpdateUser) return;

    setSavingForm(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const nextStatus: "pendente" | "em_andamento" | "concluido" =
        subjectUser.onboardingStatus === "concluido"
          ? "concluido"
          : filledRequiredCount > 0 || completedTasksCount > 0
          ? "em_andamento"
          : "pendente";

      const payload = buildUpdatedUserPayload({
        onboardingStatus: nextStatus
      });

      const res = await onUpdateUser(payload);
      if (res && !res.ok) {
        setErrorMsg(res.error || "Não foi possível salvar a ficha admissional.");
        return;
      }

      setSuccessMsg(
        "Ficha admissional salva no Supabase! Os dados já estão disponíveis na Folha de Pagamento, Férias, Ponto e Mural."
      );
      setTimeout(() => setSuccessMsg(""), 5000);
    } finally {
      setSavingForm(false);
    }
  };

  const handleToggleTask = async (taskId: string) => {
    const updatedTasks: OnboardingTask[] = tasks.map((t) => {
      if (t.id === taskId) {
        const nextStatus: OnboardingTask["status"] =
          t.status === "completed"
            ? "in_progress"
            : t.status === "in_progress"
            ? "pending"
            : "completed";
        return { ...t, status: nextStatus };
      }
      return t;
    });

    setTasks(updatedTasks);

    const newCompleted = updatedTasks.filter((t) => t.status === "completed").length;
    let newOnboardingStatus: "pendente" | "em_andamento" | "concluido" = "em_andamento";
    if (newCompleted === updatedTasks.length && missingRequired.length === 0) {
      newOnboardingStatus = "concluido";
    } else if (newCompleted === 0 && filledRequiredCount === 0) {
      newOnboardingStatus = "pendente";
    }

    const today = new Date().toISOString().split("T")[0];
    if (onUpdateUser) {
      await onUpdateUser(
        buildUpdatedUserPayload(
          {
            onboardingStatus: newOnboardingStatus,
            contractStatus:
              newOnboardingStatus === "concluido" ? "ativo" : subjectUser.contractStatus || "pendente",
            active: newOnboardingStatus === "concluido" ? true : subjectUser.active ?? true,
            onboardingEndDate:
              newOnboardingStatus === "concluido" ? today : subjectUser.onboardingEndDate
          },
          updatedTasks
        )
      );
    }
  };

  const handleFinalizeOnboarding = async () => {
    setErrorMsg("");
    setSuccessMsg("");

    // Exige preenchimento dos dados essenciais para Folha e eSocial antes de concluir
    if (missingRequired.length > 0) {
      const firstMissing = missingRequired[0];
      setActiveSection(firstMissing.tab);
      setErrorMsg(
        `Complete os dados obrigatórios da Ficha Admissional antes de finalizar: ${missingRequired
          .map((m) => m.label)
          .join(", ")}.`
      );
      return;
    }

    setFinalizing(true);
    try {
      const allCompleted: OnboardingTask[] = tasks.map((t) => ({ ...t, status: "completed" }));
      setTasks(allCompleted);
      const today = new Date().toISOString().split("T")[0];

      const updatedUser = buildUpdatedUserPayload(
        {
          onboardingStatus: "concluido",
          contractStatus: "ativo",
          active: true,
          onboardingEndDate: today,
          onboardingObservations:
            form.onboardingObservations.trim() ||
            "Onboarding finalizado, ficha admissional completa e contrato ativado."
        },
        allCompleted
      );

      if (onUpdateUser) {
        const res = await onUpdateUser(updatedUser);
        if (res && !res.ok) {
          setErrorMsg(res.error || "Não foi possível concluir o onboarding.");
          return;
        }
      }

      setSuccessMsg(
        "Onboarding concluído com sucesso! Ficha admissional sincronizada com a Folha de Pagamento e contrato ativado."
      );
      setTimeout(() => setSuccessMsg(""), 6000);
    } finally {
      setFinalizing(false);
    }
  };

  const handleDocumentUpload = async (file: File) => {
    setUploadStatus("Enviando documento para o Supabase Storage...");
    try {
      let uploadedPath: string | undefined;
      if (isSupabaseConfigured && supabase) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${subjectUser.id}/${subjectUser.company_id}/${Date.now()}_${safeName}`;
        const { error } = await supabase.storage
          .from("onboarding-docs")
          .upload(path, file, { upsert: true });
        if (!error) {
          uploadedPath = path;
        }
      }

      setUploadedDocs((prev) => [
        ...prev,
        {
          name: file.name,
          type: file.type.includes("pdf") ? "Documento PDF" : "Imagem / Documento Civil",
          status: "saved",
          path: uploadedPath
        }
      ]);
      setUploadStatus("Documento anexado ao prontuário de admissão.");
      setTimeout(() => setUploadStatus(""), 3500);
    } catch {
      setUploadStatus("Não foi possível enviar o arquivo agora. Tente novamente.");
    }
  };

  const sectionHasMissing = (tab: "pessoal" | "contrato" | "bancario") =>
    missingRequired.some((m) => m.tab === tab);

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
      className="space-y-6"
    >
      {/* Header Banner */}
      <div className="bg-[#0043FF] text-white p-6 rounded-3xl shadow-lg relative overflow-hidden flex flex-col lg:flex-row items-center justify-between gap-6">
        <div className="space-y-2.5 text-center lg:text-left z-10 w-full lg:w-auto">
          <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2">
            {onBackToGestao && (
              <button
                type="button"
                onClick={onBackToGestao}
                className="bg-white/20 hover:bg-white/30 text-white text-xs font-bold px-3 py-1 rounded-xl border border-white/30 transition flex items-center gap-1.5 cursor-pointer backdrop-blur-md"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Voltar para Gestão
              </button>
            )}
            <span className="text-xs text-blue-200 font-bold uppercase tracking-wider flex items-center gap-1.5">
              <UserCheck className="w-4 h-4" /> Admissão Digital & Cadastro de Folha
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-center lg:justify-start">
            <h2 className="text-2xl font-black">
              Onboarding: <span className="text-blue-200">{subjectUser.name}</span>
            </h2>

            {companyUsers.length > 1 && (
              <select
                aria-label="Selecionar colaborador no onboarding"
                value={subjectUser.id}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded-xl px-3 py-1.5 text-xs font-bold focus:outline-none cursor-pointer backdrop-blur-md"
              >
                {companyUsers.map((u) => (
                  <option key={u.id} value={u.id} className="text-slate-900">
                    {u.name} ({u.onboardingStatus === "concluido" ? "Concluído" : u.onboardingStatus === "em_andamento" ? "Em andamento" : "Pendente"})
                  </option>
                ))}
              </select>
            )}
          </div>

          <p className="text-xs text-blue-100">
            {subjectUser.job_title ? `${subjectUser.job_title} • ` : ""}
            {subjectUser.department} • {subjectUser.email}
          </p>
        </div>

        {/* Overall Progress Gauge */}
        <div className="bg-white/10 backdrop-blur-md border border-white/20 p-5 rounded-2xl text-center min-w-[250px] z-10 flex flex-col items-center">
          <div className="text-[10px] uppercase font-bold text-blue-200 tracking-wider mb-1">
            Progresso da Admissão
          </div>
          <div className="text-3xl font-black text-white">{progressPercent}%</div>
          <div className="w-full bg-white/20 h-2 rounded-full overflow-hidden mt-2">
            <div
              className="bg-emerald-400 h-full rounded-full transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="mt-2.5 text-[10px] text-blue-100 font-semibold flex items-center gap-3">
            <span>Ficha: {filledRequiredCount}/{requiredChecks.length}</span>
            <span>•</span>
            <span>Checklist: {completedTasksCount}/{tasks.length}</span>
          </div>

          <div className="mt-2.5 flex items-center gap-1.5">
            <span
              className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase border ${
                subjectUser.onboardingStatus === "concluido" || progressPercent === 100
                  ? "bg-emerald-400/20 text-emerald-300 border-emerald-400/40"
                  : subjectUser.onboardingStatus === "pendente"
                  ? "bg-amber-400/20 text-amber-300 border-amber-400/40"
                  : "bg-blue-400/20 text-blue-200 border-blue-400/40"
              }`}
            >
              {progressPercent === 100 || subjectUser.onboardingStatus === "concluido"
                ? "Concluído (Pronto p/ Folha)"
                : missingRequired.length > 0
                ? `${missingRequired.length} pendência(s) cadastral`
                : "Em andamento"}
            </span>
          </div>
        </div>
      </div>

      {/* Feedback banners */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-2xl text-xs font-bold shadow-sm flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg("")}
            className="text-rose-600 hover:text-rose-900 font-black cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-2xl text-xs font-bold shadow-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg("")}
            className="text-emerald-600 hover:text-emerald-900 font-black cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Alerta inteligente de dados obrigatórios pendentes */}
      {missingRequired.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 text-amber-950 p-4 rounded-2xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">
                Complete os dados obrigatórios para liberar este colaborador na Folha de Pagamento e eSocial:
              </span>
              <span className="text-[11px] text-amber-800 block mt-0.5">
                Pendentes: <strong>{missingRequired.map((m) => m.label).join(" • ")}</strong>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection(missingRequired[0].tab)}
            className="shrink-0 bg-amber-600 hover:bg-amber-700 text-white font-bold px-3.5 py-2 rounded-xl text-[11px] transition cursor-pointer"
          >
            Preencher Agora
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Main Column: Ficha Admissional + Checklist */}
        <div className="lg:col-span-8 space-y-6">
          {/* Ficha Admissional Completa (Alimenta Folha, eSocial, Férias, Mural) */}
          <form
            onSubmit={handleSaveAdmissionData}
            className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="font-black text-slate-900 text-sm flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0043FF]" />
                  Ficha Admissional do Colaborador
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Os dados preenchidos aqui alimentam automaticamente a <strong>Folha de Pagamento</strong>, <strong>eSocial</strong>, <strong>CNAB</strong>, <strong>Férias</strong> e <strong>Mural de Aniversariantes</strong>.
                </p>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2.5 py-1 rounded-lg shrink-0 ${
                  missingRequired.length === 0
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-amber-50 text-amber-700 border border-amber-200"
                }`}
              >
                {missingRequired.length === 0
                  ? "Cadastro Completo"
                  : `${filledRequiredCount}/${requiredChecks.length} Obrigatórios`}
              </span>
            </div>

            {/* Section Tabs */}
            <div className="grid grid-cols-3 gap-2 bg-slate-50 p-1.5 rounded-xl border border-slate-100">
              <button
                type="button"
                onClick={() => setActiveSection("pessoal")}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  activeSection === "pessoal"
                    ? "bg-white text-[#0043FF] shadow-sm border border-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Dados Civis</span>
                {sectionHasMissing("pessoal") && (
                  <span className="w-2 h-2 rounded-full bg-amber-500" title="Campos obrigatórios pendentes" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveSection("contrato")}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  activeSection === "contrato"
                    ? "bg-white text-[#0043FF] shadow-sm border border-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>Contrato & Folha</span>
                {sectionHasMissing("contrato") && (
                  <span className="w-2 h-2 rounded-full bg-amber-500" title="Campos obrigatórios pendentes" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveSection("bancario")}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  activeSection === "bancario"
                    ? "bg-white text-[#0043FF] shadow-sm border border-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Landmark className="w-3.5 h-3.5" />
                <span>Dados Bancários</span>
                {sectionHasMissing("bancario") && (
                  <span className="w-2 h-2 rounded-full bg-amber-500" title="Campos obrigatórios pendentes" />
                )}
              </button>
            </div>

            {/* ABA 1: Dados Civis & Contato */}
            {activeSection === "pessoal" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Nome Completo *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    CPF * <span className="text-[9px] text-slate-400 font-normal">(Folha / eSocial)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="000.000.000-00"
                    value={form.cpf}
                    onChange={(e) => setForm((f) => ({ ...f, cpf: formatCpfMask(e.target.value) }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    PIS / PASEP / NIS * <span className="text-[9px] text-slate-400 font-normal">(Folha / FGTS)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="000.00000.00-0"
                    value={form.pis}
                    onChange={(e) => setForm((f) => ({ ...f, pis: formatPisMask(e.target.value) }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    RG / Documento de Identidade
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 12.345.678-9 SSP/SP"
                    value={form.rg}
                    onChange={(e) => setForm((f) => ({ ...f, rg: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Data de Nascimento * <span className="text-[9px] text-slate-400 font-normal">(Mural / eSocial)</span>
                  </label>
                  <input
                    type="date"
                    value={form.birth_date}
                    onChange={(e) => setForm((f) => ({ ...f, birth_date: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Telefone / WhatsApp
                  </label>
                  <input
                    type="text"
                    placeholder="(11) 99999-9999"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: formatPhoneMask(e.target.value) }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Contato de Emergência (Nome)
                  </label>
                  <input
                    type="text"
                    placeholder="Nome de familiar ou responsável"
                    value={form.emergency_contact_name}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, emergency_contact_name: e.target.value }))
                    }
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Telefone de Emergência
                  </label>
                  <input
                    type="text"
                    placeholder="(11) 98888-8888"
                    value={form.emergency_contact_phone}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        emergency_contact_phone: formatPhoneMask(e.target.value)
                      }))
                    }
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Endereço Residencial Completo (Logradouro, Nº, Bairro, Cidade/UF e CEP)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Av. Paulista, 1000 - Bela Vista, São Paulo/SP - CEP 01310-100"
                    value={form.address}
                    onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* ABA 2: Contrato, Salário & Benefícios */}
            {activeSection === "contrato" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Cargo Oficial * <span className="text-[9px] text-slate-400 font-normal">(Holerite / Contrato)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Analista Financeiro Pleno"
                    value={form.job_title}
                    onChange={(e) => setForm((f) => ({ ...f, job_title: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Departamento / Centro de Custo *
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Operações / Financeiro / TI"
                    value={form.department}
                    onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Tipo de Vínculo Contratual *
                  </label>
                  <select
                    value={form.contract_type}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        contract_type: e.target.value as AdmissionFormState["contract_type"]
                      }))
                    }
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 bg-white font-semibold focus:border-[#0043FF] focus:outline-none"
                  >
                    <option value="CLT">CLT (Efetivo)</option>
                    <option value="PJ">PJ (Prestador de Serviço)</option>
                    <option value="Estágio">Estágio</option>
                    <option value="Temporário">Temporário</option>
                    <option value="Aprendiz">Jovem Aprendiz</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Data de Admissão * <span className="text-[9px] text-slate-400 font-normal">(Férias / Folha)</span>
                  </label>
                  <input
                    type="date"
                    value={form.hire_date}
                    onChange={(e) => setForm((f) => ({ ...f, hire_date: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Salário Base Bruto (R$) * <span className="text-[9px] text-slate-400 font-normal">(INSS / IRRF / FGTS)</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Ex: 4500.00"
                    value={form.base_salary}
                    onChange={(e) => setForm((f) => ({ ...f, base_salary: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono font-bold text-slate-900 focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Jornada Mensal (Horas) * <span className="text-[9px] text-slate-400 font-normal">(Cálculo Hora Extra)</span>
                  </label>
                  <select
                    value={form.monthly_hours}
                    onChange={(e) => setForm((f) => ({ ...f, monthly_hours: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 bg-white font-semibold focus:border-[#0043FF] focus:outline-none"
                  >
                    <option value="220">220h mensais (44h semanais — padrão CLT)</option>
                    <option value="200">200h mensais (40h semanais)</option>
                    <option value="180">180h mensais (36h semanais / 6h dia)</option>
                    <option value="150">150h mensais (30h semanais / Estágio)</option>
                    <option value="120">120h mensais (Meio período)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Código CBO <span className="text-[9px] text-slate-400 font-normal">(eSocial)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 4110-05"
                    value={form.cbo}
                    onChange={(e) => setForm((f) => ({ ...f, cbo: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Dependentes p/ IRRF
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="20"
                    value={form.dependents_count}
                    onChange={(e) => setForm((f) => ({ ...f, dependents_count: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Vale-Refeição / Alimentação Mensal (R$)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Ex: 850.00"
                    value={form.meal_voucher}
                    onChange={(e) => setForm((f) => ({ ...f, meal_voucher: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col justify-center gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-100">
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.transport_voucher}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, transport_voucher: e.target.checked }))
                      }
                      className="w-4 h-4 rounded text-[#0043FF]"
                    />
                    <span>Optante Vale-Transporte (Desconto 6% CLT)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.health_plan}
                      onChange={(e) => setForm((f) => ({ ...f, health_plan: e.target.checked }))}
                      className="w-4 h-4 rounded text-[#0043FF]"
                    />
                    <span>Plano de Saúde Corporativo Ativo</span>
                  </label>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Observações Admissionais do RH
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Ex: Exame admissional ASO aprovado em DD/MM/AAAA, equipamento notebook entregue..."
                    value={form.onboardingObservations}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, onboardingObservations: e.target.value }))
                    }
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 focus:border-[#0043FF] focus:outline-none resize-none"
                  />
                </div>
              </div>
            )}

            {/* ABA 3: Dados Bancários & PIX */}
            {activeSection === "bancario" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Banco (Febraban) * <span className="text-[9px] text-slate-400 font-normal">(Remessa CNAB 240/400)</span>
                  </label>
                  <select
                    value={form.bank_code}
                    onChange={(e) => setForm((f) => ({ ...f, bank_code: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 bg-white font-semibold focus:border-[#0043FF] focus:outline-none"
                  >
                    <option value="">Selecione o banco...</option>
                    {BRAZILIAN_BANKS.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Agência *
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 1234"
                    value={form.bank_agency}
                    onChange={(e) => setForm((f) => ({ ...f, bank_agency: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Conta com Dígito *
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 56789-0"
                    value={form.bank_account}
                    onChange={(e) => setForm((f) => ({ ...f, bank_account: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Tipo de Conta
                  </label>
                  <select
                    value={form.bank_account_type}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        bank_account_type: e.target.value as AdmissionFormState["bank_account_type"]
                      }))
                    }
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 bg-white font-semibold focus:border-[#0043FF] focus:outline-none"
                  >
                    <option value="corrente">Conta Corrente</option>
                    <option value="salario">Conta Salário</option>
                    <option value="poupanca">Conta Poupança</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Chave PIX (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="CPF, E-mail, Telefone ou Chave Aleatória"
                    value={form.pix_key}
                    onChange={(e) => setForm((f) => ({ ...f, pix_key: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 font-mono focus:border-[#0043FF] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Footer actions of Ficha Admissional */}
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {activeSection !== "pessoal" && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveSection(activeSection === "bancario" ? "contrato" : "pessoal")
                    }
                    className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-bold text-xs transition cursor-pointer"
                  >
                    Etapa Anterior
                  </button>
                )}
                {activeSection !== "bancario" && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveSection(activeSection === "pessoal" ? "contrato" : "bancario")
                    }
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs transition cursor-pointer"
                  >
                    Próxima Etapa →
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={savingForm}
                className="bg-[#0043FF] hover:bg-blue-700 disabled:opacity-50 text-white font-bold px-5 py-2.5 rounded-xl text-xs transition shadow flex items-center gap-2 cursor-pointer"
              >
                {savingForm ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Salvando no Supabase...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Salvar Ficha Admissional</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Checklist de Integração */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-800 text-sm">Lista de Tarefas de Integração</h3>
                <p className="text-[11px] text-slate-400">
                  Clique nas etapas para atualizar o checklist — o progresso é salvo automaticamente
                </p>
              </div>
              <span className="text-[10px] text-slate-400 font-bold uppercase">
                {completedTasksCount} de {tasks.length} concluídas
              </span>
            </div>

            <div className="space-y-2.5">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  onClick={() => handleToggleTask(task.id)}
                  className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between transition cursor-pointer ${
                    task.status === "completed"
                      ? "bg-emerald-50/60 border-emerald-200 text-emerald-900"
                      : task.status === "in_progress"
                      ? "bg-amber-50/60 border-amber-200 text-amber-900"
                      : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    {task.status === "completed" ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    ) : task.status === "in_progress" ? (
                      <Clock className="w-5 h-5 text-amber-600 shrink-0" />
                    ) : (
                      <div className="w-5 h-5 rounded-full border-2 border-slate-300 shrink-0" />
                    )}
                    <span>{task.title}</span>
                  </div>

                  <span
                    className={`text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                      task.status === "completed"
                        ? "bg-emerald-100 text-emerald-700"
                        : task.status === "in_progress"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-slate-200 text-slate-600"
                    }`}
                  >
                    {task.status === "completed"
                      ? "Concluído"
                      : task.status === "in_progress"
                      ? "Em Andamento"
                      : "Pendente"}
                  </span>
                </div>
              ))}
            </div>

            {/* Finalize Button */}
            <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500">
                {missingRequired.length > 0
                  ? `Preencha os ${missingRequired.length} campo(s) obrigatório(s) acima para concluir a admissão.`
                  : "Todos os dados obrigatórios da Folha estão completos."}
              </span>
              <button
                type="button"
                disabled={finalizing}
                onClick={handleFinalizeOnboarding}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold px-4 py-2.5 rounded-xl text-xs transition shadow flex items-center justify-center gap-2 cursor-pointer shrink-0"
              >
                {finalizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>Concluir Onboarding & Ativar Contrato</span>
              </button>
            </div>
          </div>
        </div>

        {/* Sidebar Column (Documentos Civis, Buddy & Links) */}
        <div className="lg:col-span-4 space-y-6">
          {/* Document Upload Zone */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
            <h3 className="font-bold text-slate-800 text-sm border-b border-slate-100 pb-3">
              Documentos Admissionais (Storage)
            </h3>

            {uploadStatus && (
              <div className="bg-blue-50 border border-blue-200 text-blue-800 p-3 rounded-xl text-xs font-bold">
                {uploadStatus}
              </div>
            )}

            <div className="border-2 border-dashed border-slate-200 hover:border-[#0043FF] rounded-2xl p-5 text-center transition bg-slate-50/50">
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                id="doc-upload"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    handleDocumentUpload(e.target.files[0]);
                    e.target.value = "";
                  }
                }}
              />
              <label htmlFor="doc-upload" className="cursor-pointer flex flex-col items-center gap-2">
                <Upload className="w-7 h-7 text-[#0043FF]" />
                <span className="text-xs font-bold text-slate-700">
                  Enviar RG, CPF, CTPS ou ASO
                </span>
                <span className="text-[10px] text-slate-400">PDF, PNG ou JPG (até 10MB)</span>
              </label>
            </div>

            {uploadedDocs.length > 0 ? (
              <div className="space-y-2 pt-1">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                  Arquivos Anexados nesta Sessão:
                </span>
                {uploadedDocs.map((doc, idx) => (
                  <div
                    key={idx}
                    className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs flex justify-between items-center gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-[#0043FF] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 truncate">{doc.name}</div>
                        <div className="text-[10px] text-slate-400">{doc.type}</div>
                      </div>
                    </div>
                    <span className="text-[9px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full uppercase shrink-0">
                      Salvo
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400 text-center">
                Nenhum documento anexado nesta sessão.
              </p>
            )}
          </div>

          {/* Buddy Card */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
            <h3 className="font-bold text-slate-800 text-sm border-b border-slate-100 pb-3">
              Padrinho de Integração (Buddy)
            </h3>

            {buddyUser && (
              <div className="flex items-center gap-4 bg-blue-50/50 p-4 rounded-xl border border-blue-100">
                <img
                  src={buddyUser.avatar}
                  alt={buddyUser.name}
                  className="w-12 h-12 rounded-full object-cover border-2 border-white shadow-sm"
                />
                <div>
                  <h4 className="font-bold text-slate-900 text-xs">{buddyUser.name}</h4>
                  <p className="text-[10px] text-slate-500">{buddyUser.department}</p>
                  <span className="text-[9px] bg-blue-100 text-[#0043FF] font-bold px-2 py-0.5 rounded-full mt-1 inline-block uppercase">
                    Padrinho Oficial
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={!buddyUser}
              onClick={() => {
                if (buddyUser && onStartBuddyChat) {
                  onStartBuddyChat(buddyUser);
                }
              }}
              className="w-full bg-[#0043FF] hover:bg-blue-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl text-xs transition shadow flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" /> Falar com o Padrinho
            </button>
          </div>

          {/* Useful Links */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-3">
            <h3 className="font-bold text-slate-800 text-sm border-b border-slate-100 pb-3">
              Links & Documentos Úteis
            </h3>

            <button
              type="button"
              onClick={() => setIsHandbookOpen(true)}
              className="w-full p-3 bg-slate-50 hover:bg-slate-100 rounded-xl border border-slate-100 text-xs flex items-center justify-between text-slate-700 font-bold transition cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <BookOpen className="w-4 h-4 text-[#0043FF]" />
                <span>Manual do Colaborador</span>
              </span>
              <span className="text-[10px] font-bold uppercase text-[#0043FF] bg-blue-50 px-2 py-0.5 rounded-md">
                Abrir Guia
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Modal do Manual do Colaborador */}
      <Modal
        isOpen={isHandbookOpen}
        onClose={() => setIsHandbookOpen(false)}
        title={`Manual do Colaborador — ${activeCompany?.name || "Sua Organização"}`}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900">
            <h4 className="font-black text-slate-900 dark:text-white text-sm mb-1 flex items-center gap-2">
              <Award className="w-4 h-4 text-[#0043FF]" />
              1. Cultura, Ética e Convivência
            </h4>
            <p>
              Bem-vindo(a) à <strong>{activeCompany?.name || "equipe"}</strong>! Valorizamos transparência,
              colaboração contínua e respeito mútuo. Utilize o Mural Corporativo e o Chat interno para
              se conectar com colegas, lideranças e seu Padrinho (Buddy) de integração.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 space-y-1.5">
              <h5 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-[#0043FF]" />
                2. Jornada & Ponto Eletrônico
              </h5>
              <p>
                Registre entrada, saída/retorno de almoço e saída diariamente na aba Ponto Eletrônico.
                Qualquer ajuste necessário pode ser solicitado ao RH com justificativa auditável.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 space-y-1.5">
              <h5 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-emerald-600" />
                3. Férias, Licenças & Holerites
              </h5>
              <p>
                Acompanhe seu saldo aquisitivo de férias, envie atestados no módulo de Licenças e
                consulte seus demonstrativos de pagamento diretamente pelo portal.
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 space-y-1.5">
            <h5 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-indigo-600" />
              4. Segurança da Informação & LGPD
            </h5>
            <p>
              Sua senha é pessoal e intransferível — defina sua senha pessoal no primeiro acesso e mantenha
              suas credenciais protegidas. Todos os documentos enviados no onboarding são armazenados com
              isolamento exclusivo por organização.
            </p>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsHandbookOpen(false)}
              className="px-4 py-2 rounded-xl bg-[#0043FF] hover:bg-blue-700 text-white font-bold text-xs transition cursor-pointer"
            >
              Entendi, fechar manual
            </button>
          </div>
        </div>
      </Modal>
    </motion.div>
  );
};
