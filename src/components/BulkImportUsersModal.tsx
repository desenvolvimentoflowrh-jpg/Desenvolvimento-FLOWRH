import React, { useState, useRef } from "react";
import {
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Users,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck
} from "lucide-react";
import { Company, UserProfile, UserRole } from "../types";
import { Modal } from "./Modal";
import { apiFetch } from "../services/apiClient";

interface BulkImportUsersModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeCompany?: Company;
  activeCompanyId: string;
  existingUsers: UserProfile[];
  onImportComplete: () => void;
}

interface ParsedCsvRow {
  line: number;
  name: string;
  email: string;
  department: string;
  role: string;
  hire_date: string;
  birth_date: string;
  valid: boolean;
  error?: string;
}

interface ServerImportResult {
  importedCount: number;
  skippedCount: number;
  mode: "direct" | "invite";
  errors: { line: number; email?: string; reason: string }[];
}

function normalizeHeader(h: string): string {
  return h
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "_");
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeDomain(domain?: string): string {
  return String(domain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/^@/, "")
    .split("/")[0];
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadEmployeesCsvTemplate(companyDomain?: string): void {
  const sampleDomain = normalizeDomain(companyDomain) || "empresa.com.br";
  const today = new Date().toISOString().split("T")[0];
  const headers = ["nome", "email", "cargo", "departamento", "data_admissao"];
  const exampleRows = [
    ["Mariana Costa", `mariana.costa@${sampleDomain}`, "colaborador", "Engenharia de Software", today],
    ["Rafael Oliveira", `rafael.oliveira@${sampleDomain}`, "supervisor", "Recursos Humanos", today],
    ["Beatriz Almeida", `beatriz.almeida@${sampleDomain}`, "gestor", "Financeiro", today]
  ];

  const csvContent =
    "\uFEFF" +
    [headers.join(","), ...exampleRows.map((row) => row.map(escapeCsvCell).join(","))].join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", "template_colaboradores_flowrh.csv");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const BulkImportUsersModal: React.FC<BulkImportUsersModalProps> = ({
  isOpen,
  onClose,
  activeCompany,
  activeCompanyId,
  existingUsers,
  onImportComplete
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string>("");
  const [parsedRows, setParsedRows] = useState<ParsedCsvRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<"direct" | "invite">("direct");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ServerImportResult | null>(null);

  const activeSeatCount = existingUsers.filter(
    (u) => u.company_id === activeCompanyId && u.active !== false && u.role !== UserRole.SUPER_ADMIN
  ).length;
  const maxSeats = activeCompany?.maxSeats && activeCompany.maxSeats > 0 ? activeCompany.maxSeats : null;
  const remainingSeats = maxSeats !== null ? Math.max(0, maxSeats - activeSeatCount) : null;

  const resetState = () => {
    setFileName("");
    setParsedRows([]);
    setParseError(null);
    setResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleClose = () => {
    if (submitting) return;
    resetState();
    onClose();
  };

  const handleDownloadTemplate = () => {
    downloadEmployeesCsvTemplate(activeCompany?.domain);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setParseError(null);
    setResult(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".csv") && !file.type.includes("csv") && !file.type.includes("text")) {
      setParseError("Selecione um arquivo no formato .CSV válido.");
      return;
    }

    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || "");
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0);

        if (lines.length < 2) {
          setParseError("O arquivo CSV precisa conter o cabeçalho e pelo menos 1 linha de colaborador.");
          setParsedRows([]);
          return;
        }

        const headerLine = lines[0];
        const commaCount = (headerLine.match(/,/g) || []).length;
        const semiCount = (headerLine.match(/;/g) || []).length;
        const delimiter = semiCount > commaCount ? ";" : ",";

        const headers = splitCsvLine(headerLine, delimiter).map(normalizeHeader);
        const colIdx = {
          name: headers.findIndex((h) => ["nome", "name", "nome_completo", "colaborador"].includes(h)),
          email: headers.findIndex((h) => ["email", "e-mail", "e_mail", "email_corporativo"].includes(h)),
          department: headers.findIndex((h) => ["departamento", "setor", "area", "department"].includes(h)),
          role: headers.findIndex((h) => ["cargo", "funcao", "perfil", "role"].includes(h)),
          hire_date: headers.findIndex((h) =>
            ["data_admissao", "data_de_admissao", "admissao", "hire_date"].includes(h)
          ),
          birth_date: headers.findIndex((h) =>
            ["data_nascimento", "data_de_nascimento", "nascimento", "birth_date"].includes(h)
          )
        };

        if (colIdx.name === -1 || colIdx.email === -1) {
          setParseError(
            "Cabeçalho inválido: utilize o arquivo modelo com as colunas obrigatórias 'nome' e 'email'."
          );
          setParsedRows([]);
          return;
        }

        const existingEmails = new Set(existingUsers.map((u) => u.email.toLowerCase()));
        const seenInFile = new Set<string>();
        const expectedDomain = activeCompany?.restrictEmailDomain
          ? normalizeDomain(activeCompany.domain)
          : "";
        let validSoFar = 0;

        const rows: ParsedCsvRow[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = splitCsvLine(lines[i], delimiter);
          const name = (cols[colIdx.name] || "").trim();
          const email = (cols[colIdx.email] || "").trim().toLowerCase();
          const department = colIdx.department >= 0 ? (cols[colIdx.department] || "").trim() : "Operações";
          const role = colIdx.role >= 0 ? (cols[colIdx.role] || "").trim() : "colaborador";
          const hire_date = colIdx.hire_date >= 0 ? (cols[colIdx.hire_date] || "").trim() : "";
          const birth_date = colIdx.birth_date >= 0 ? (cols[colIdx.birth_date] || "").trim() : "";

          let error: string | undefined;
          if (!name || name.length < 2) {
            error = "Nome ausente ou muito curto.";
          } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            error = "E-mail inválido.";
          } else if (existingEmails.has(email)) {
            error = "E-mail já cadastrado no sistema.";
          } else if (seenInFile.has(email)) {
            error = "E-mail duplicado na planilha.";
          } else if (expectedDomain && email.split("@")[1] !== expectedDomain) {
            error = `Domínio obrigatório: @${expectedDomain}.`;
          } else if (remainingSeats !== null && validSoFar + 1 > remainingSeats) {
            error = `Excede o limite de licenças do plano (${maxSeats}).`;
          }

          if (!error) {
            seenInFile.add(email);
            validSoFar++;
          }

          rows.push({
            line: i + 1,
            name,
            email,
            department: department || "Operações",
            role: role || "colaborador",
            hire_date,
            birth_date,
            valid: !error,
            error
          });
        }

        setParsedRows(rows);
      } catch {
        setParseError("Não foi possível ler o arquivo CSV. Verifique a codificação UTF-8 e tente novamente.");
        setParsedRows([]);
      }
    };
    reader.readAsText(file, "UTF-8");
  };

  const validRows = parsedRows.filter((r) => r.valid);
  const invalidRows = parsedRows.filter((r) => !r.valid);

  const handleConfirmImport = async () => {
    if (validRows.length === 0) return;
    setSubmitting(true);
    setParseError(null);

    try {
      const res = await apiFetch("/api/users/bulk-import", {
        method: "POST",
        body: JSON.stringify({
          companyId: activeCompanyId,
          mode: importMode,
          expiresInHours: 48,
          rows: validRows.map((r) => ({
            line: r.line,
            name: r.name,
            email: r.email,
            department: r.department,
            role: r.role,
            hire_date: r.hire_date,
            birth_date: r.birth_date
          }))
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setParseError(data?.error || "Erro ao importar colaboradores.");
        return;
      }

      setResult({
        importedCount: data.importedCount || 0,
        skippedCount: (data.skippedCount || 0) + invalidRows.length,
        mode: data.mode || importMode,
        errors: data.errors || []
      });
      onImportComplete();
    } catch {
      setParseError("Erro de conexão ao enviar importação para o servidor.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Importação em Massa de Colaboradores (CSV)"
      maxWidth="max-w-3xl"
    >
      <div className="space-y-5 text-xs">
        {/* Step 1: Download Template */}
        <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2 text-xs">
              <FileSpreadsheet className="w-4 h-4 text-[#0043FF]" />
              1. Baixe a planilha modelo oficial
            </h4>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              Preencha as colunas padronizadas <span className="font-mono font-bold">nome</span>,{" "}
              <span className="font-mono font-bold">email</span>,{" "}
              <span className="font-mono font-bold">cargo</span> (colaborador, supervisor ou gestor),{" "}
              <span className="font-mono font-bold">departamento</span> e{" "}
              <span className="font-mono font-bold">data_admissao</span> (AAAA-MM-DD).
            </p>
            {activeCompany?.restrictEmailDomain && activeCompany.domain && (
              <p className="text-[11px] text-[#0043FF] font-semibold flex items-center gap-1 pt-0.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                Política ativa: todos os e-mails devem usar o domínio @{normalizeDomain(activeCompany.domain)}.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="shrink-0 bg-[#0043FF] hover:bg-blue-700 text-white font-bold px-4 py-2.5 rounded-xl transition shadow-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Baixar Modelo CSV</span>
          </button>
        </div>

        {/* Mode Selection */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label
            className={`p-3.5 rounded-2xl border-2 cursor-pointer transition flex items-start gap-3 ${
              importMode === "direct"
                ? "border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/30"
                : "border-slate-200 dark:border-slate-700 hover:border-slate-300"
            }`}
          >
            <input
              type="radio"
              name="bulkImportMode"
              checked={importMode === "direct"}
              onChange={() => setImportMode("direct")}
              className="mt-0.5 accent-emerald-600"
            />
            <div>
              <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-emerald-600" />
                Cadastro Direto (Senha Padrão)
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                Cria os colaboradores já ativos com senha inicial padrão e troca obrigatória no 1º acesso.
              </span>
            </div>
          </label>

          <label
            className={`p-3.5 rounded-2xl border-2 cursor-pointer transition flex items-start gap-3 ${
              importMode === "invite"
                ? "border-[#0043FF] bg-blue-50/40 dark:bg-blue-950/30"
                : "border-slate-200 dark:border-slate-700 hover:border-slate-300"
            }`}
          >
            <input
              type="radio"
              name="bulkImportMode"
              checked={importMode === "invite"}
              onChange={() => setImportMode("invite")}
              className="mt-0.5 accent-[#0043FF]"
            />
            <div>
              <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-[#0043FF]" />
                Gerar Convites com Link Único (48h)
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                Gera links exclusivos de ativação para cada colaborador definir a própria senha.
              </span>
            </div>
          </label>
        </div>

        {/* Step 2: Upload CSV */}
        <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-[#0043FF] rounded-2xl p-6 text-center transition bg-slate-50/60 dark:bg-slate-800/40">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            id="bulk-csv-input"
            className="hidden"
            onChange={handleFileChange}
          />
          <label htmlFor="bulk-csv-input" className="cursor-pointer flex flex-col items-center gap-2">
            <Upload className="w-8 h-8 text-[#0043FF]" />
            <span className="font-bold text-slate-800 dark:text-slate-100">
              {fileName ? `Arquivo selecionado: ${fileName}` : "Clique para selecionar o arquivo .CSV preenchido"}
            </span>
            <span className="text-[11px] text-slate-400">
              Aceita separador vírgula (,) ou ponto-e-vírgula (;) • Até 500 colaboradores por lote
            </span>
          </label>
        </div>

        {parseError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{parseError}</span>
          </div>
        )}

        {/* Import Result Summary */}
        {result && (
          <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2">
            <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Importação concluída! {result.importedCount}{" "}
                {result.mode === "invite" ? "convite(s) gerado(s)" : "colaborador(es) cadastrado(s)"} com sucesso
                {result.skippedCount > 0 ? ` (${result.skippedCount} linha(s) ignorada(s)).` : "."}
              </span>
            </div>
            {result.errors.length > 0 && (
              <ul className="list-disc pl-5 text-[11px] text-rose-700 dark:text-rose-300 space-y-0.5">
                {result.errors.slice(0, 5).map((err, idx) => (
                  <li key={idx}>
                    Linha {err.line} ({err.email || "sem e-mail"}): {err.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Live Preview Table */}
        {parsedRows.length > 0 && !result && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px]">
                  {validRows.length} válido(s)
                </span>
                {invalidRows.length > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[11px]">
                    {invalidRows.length} com erro (serão ignorados)
                  </span>
                )}
                {remainingSeats !== null && (
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-bold text-[11px]">
                    Licenças disponíveis: {remainingSeats} de {maxSeats}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={resetState}
                className="text-[11px] font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Trocar arquivo
              </button>
            </div>

            <div className="max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-2.5 font-bold text-slate-600 dark:text-slate-300">Linha</th>
                    <th className="p-2.5 font-bold text-slate-600 dark:text-slate-300">Nome</th>
                    <th className="p-2.5 font-bold text-slate-600 dark:text-slate-300">E-mail</th>
                    <th className="p-2.5 font-bold text-slate-600 dark:text-slate-300">Setor / Perfil</th>
                    <th className="p-2.5 font-bold text-slate-600 dark:text-slate-300">Validação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {parsedRows.map((row) => (
                    <tr
                      key={`${row.line}-${row.email}`}
                      className={row.valid ? "bg-white dark:bg-slate-900" : "bg-rose-50/50 dark:bg-rose-950/20"}
                    >
                      <td className="p-2.5 font-mono text-slate-400">#{row.line}</td>
                      <td className="p-2.5 font-bold text-slate-800 dark:text-slate-100">{row.name || "—"}</td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-300">{row.email || "—"}</td>
                      <td className="p-2.5 text-slate-500 dark:text-slate-400">
                        {row.department} • <span className="capitalize">{row.role}</span>
                      </td>
                      <td className="p-2.5">
                        {row.valid ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Pronto
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-700 font-bold">
                            <XCircle className="w-3.5 h-3.5 shrink-0" /> {row.error}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            disabled={submitting}
            onClick={handleClose}
            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            {result ? "Fechar" : "Cancelar"}
          </button>

          {!result && (
            <button
              type="button"
              disabled={submitting || validRows.length === 0}
              onClick={handleConfirmImport}
              className="px-5 py-2.5 rounded-xl bg-[#0043FF] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition flex items-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Importando...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>
                    Importar {validRows.length} {importMode === "invite" ? "Convite(s)" : "Colaborador(es)"}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};
