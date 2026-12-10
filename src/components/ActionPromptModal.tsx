import React, { useState, useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, RefreshCw } from "lucide-react";
import { Modal } from "./Modal";

export interface ActionPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (inputValue?: string) => void | Promise<void>;
  title: string;
  description: string;
  mode?: "confirm" | "prompt" | "info";
  variant?: "danger" | "warning" | "primary" | "success";
  confirmLabel?: string;
  cancelLabel?: string;
  inputLabel?: string;
  inputPlaceholder?: string;
  initialValue?: string;
  minLength?: number;
  multiline?: boolean;
  loading?: boolean;
}

export const ActionPromptModal: React.FC<ActionPromptModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  mode = "confirm",
  variant = "primary",
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  inputLabel = "Justificativa",
  inputPlaceholder = "Digite o motivo...",
  initialValue = "",
  minLength = 0,
  multiline = true,
  loading = false
}) => {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setValue(initialValue);
      setError(null);
      setSubmitting(false);
    }
  }, [isOpen, initialValue]);

  const isBusy = loading || submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === "prompt") {
      const trimmed = value.trim();
      if (minLength > 0 && trimmed.length < minLength) {
        setError(`Informe uma justificativa válida com no mínimo ${minLength} caracteres.`);
        return;
      }
      if (!trimmed && minLength === 0) {
        setError("Este campo é obrigatório para prosseguir.");
        return;
      }
    }

    try {
      setSubmitting(true);
      await onConfirm(mode === "prompt" ? value.trim() : undefined);
    } catch (err: any) {
      setError(err?.message || "Não foi possível concluir a operação. Tente novamente.");
    } finally {
      setSubmitting(false);
    }
  };

  const iconConfig = {
    danger: {
      bg: "bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400",
      button: "bg-rose-600 hover:bg-rose-700 text-white shadow-rose-500/20",
      Icon: ShieldAlert
    },
    warning: {
      bg: "bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800/70 text-amber-600 dark:text-amber-400",
      button: "bg-amber-600 hover:bg-amber-700 text-white shadow-amber-500/20",
      Icon: AlertTriangle
    },
    success: {
      bg: "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/70 text-emerald-600 dark:text-emerald-400",
      button: "bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20",
      Icon: CheckCircle2
    },
    primary: {
      bg: "bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800/70 text-[#0043FF] dark:text-blue-400",
      button: "bg-[#0043FF] hover:bg-blue-700 text-white shadow-blue-500/20",
      Icon: Info
    }
  }[variant];

  const IconComp = iconConfig.Icon;

  return (
    <Modal isOpen={isOpen} onClose={isBusy ? () => {} : onClose} title={title} maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className={`p-3.5 rounded-2xl border flex items-start gap-3 ${iconConfig.bg}`}>
          <IconComp className="w-5 h-5 shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed font-medium text-slate-700 dark:text-slate-200">
            {description}
          </p>
        </div>

        {mode === "prompt" && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {inputLabel}
              </label>
              {minLength > 0 && (
                <span className="text-[10px] font-mono text-slate-400">
                  {value.trim().length}/{minLength} min.
                </span>
              )}
            </div>
            {multiline ? (
              <textarea
                rows={3}
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={inputPlaceholder}
                autoFocus
                className="w-full text-xs border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0043FF]/30 resize-none"
              />
            ) : (
              <input
                type="text"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={inputPlaceholder}
                autoFocus
                className="w-full text-xs border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0043FF]/30"
              />
            )}
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {mode !== "info" && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            >
              {cancelLabel}
            </button>
          )}
          <button
            type="submit"
            disabled={isBusy}
            className={`px-4 py-2 rounded-xl text-xs font-bold shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${iconConfig.button}`}
          >
            {isBusy && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            <span>{mode === "info" ? "Entendi" : confirmLabel}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
