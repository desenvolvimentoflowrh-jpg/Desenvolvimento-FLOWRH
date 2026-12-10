import React from "react";
import { AlertTriangle } from "lucide-react";
import { Modal } from "./Modal";

interface ConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  hideCancel?: boolean;
  variant?: "danger" | "warning" | "primary";
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = "Excluir",
  cancelText = "Cancelar",
  hideCancel = false,
  variant = "danger"
}) => {
  const boxStyle =
    variant === "warning"
      ? "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60"
      : variant === "primary"
      ? "bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-900/60"
      : "bg-rose-50 dark:bg-rose-950/30 border-rose-100 dark:border-rose-900/50";

  const iconStyle =
    variant === "warning"
      ? "text-amber-500"
      : variant === "primary"
      ? "text-[#8B5CF6]"
      : "text-rose-500";

  const textStyle =
    variant === "warning"
      ? "text-amber-900 dark:text-amber-200"
      : variant === "primary"
      ? "text-purple-900 dark:text-purple-200"
      : "text-rose-800 dark:text-rose-300";

  const btnStyle =
    variant === "warning"
      ? "bg-amber-600 hover:bg-amber-700 shadow-amber-500/20"
      : variant === "primary"
      ? "bg-[#8B5CF6] hover:bg-purple-700 shadow-purple-500/20"
      : "bg-rose-600 hover:bg-rose-700 shadow-rose-500/20";

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title}>
      <div className="space-y-4">
        <div className={`flex items-start gap-3 border p-4 rounded-2xl ${boxStyle}`}>
          <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${iconStyle}`} />
          <p className={`text-xs font-medium leading-relaxed ${textStyle}`}>{message}</p>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 mt-6 flex items-center justify-end gap-3">
          {!hideCancel && (
            <button
              type="button"
              onClick={onClose}
              className="text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium rounded-xl px-4 py-2.5 text-xs transition-all cursor-pointer"
            >
              {cancelText}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className={`${btnStyle} text-white font-medium rounded-xl px-6 py-2.5 text-xs shadow-md transition-all flex items-center gap-2 cursor-pointer`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </Modal>
  );
};
