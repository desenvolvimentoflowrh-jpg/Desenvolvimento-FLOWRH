import React, { useState, useEffect } from "react";
import {
  Mail,
  Calendar,
  Lock,
  Upload,
  X,
  Pencil,
  Briefcase,
  UserCheck,
  CheckCircle,
  ArrowLeft
} from "lucide-react";
import { UserProfile } from "../types";
import { Modal } from "./Modal";
import { useUserPresence } from "../hooks/useUserPresence";
import { AvatarWithStatus } from "./AvatarWithStatus";
import { UserStatusSelector } from "./UserStatusSelector";
import { apiFetch } from "../services/apiClient";
import { supabase, isSupabaseConfigured } from "../services/supabase";

interface SelfProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserProfile;
  users: UserProfile[];
  onUpdateUser: (
    updated: UserProfile
  ) => Promise<{ ok: boolean; user?: UserProfile; error?: string } | void> | void;
}

export const SelfProfileModal: React.FC<SelfProfileModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  users,
  onUpdateUser
}) => {
  const { currentStatus, updateStatus } = useUserPresence(currentUser);
  const [isEditing, setIsEditing] = useState(false);
  const [selfName, setSelfName] = useState(currentUser.name);
  const [selfEmail, setSelfEmail] = useState(currentUser.email);
  const [selfBirthDate, setSelfBirthDate] = useState(currentUser.birth_date || "");
  const [selfAvatar, setSelfAvatar] = useState(currentUser.avatar || "");
  const [selfAvatarError, setSelfAvatarError] = useState("");
  // Regra 4: Para alterar a senha, é obrigatório informar a senha anterior e a nova
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [confirmPasswordInput, setConfirmPasswordInput] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [profileError, setProfileError] = useState("");
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    if (isOpen) {
      setSelfName(currentUser.name);
      setSelfEmail(currentUser.email);
      setSelfBirthDate(currentUser.birth_date || "");
      setSelfAvatar(currentUser.avatar || "");
      setSelfAvatarError("");
      setProfileError("");
      setPasswordError("");
    }
  }, [isOpen, currentUser.id, currentUser.name, currentUser.email, currentUser.birth_date, currentUser.avatar]);

  const compressAvatarImage = (
    file: File
  ): Promise<{ dataUrl: string; blob: Blob | null }> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Falha ao ler arquivo de imagem."));
      reader.onload = (e) => {
        const rawDataUrl = e.target?.result as string;
        if (!rawDataUrl) {
          reject(new Error("Arquivo de imagem vazio."));
          return;
        }
        const img = new Image();
        img.onerror = () => resolve({ dataUrl: rawDataUrl, blob: null });
        img.onload = () => {
          const MAX_DIM = 320;
          const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
          const targetW = Math.max(1, Math.round(img.width * scale));
          const targetH = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve({ dataUrl: rawDataUrl, blob: null });
            return;
          }
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressedDataUrl = canvas.toDataURL("image/jpeg", 0.86);
          canvas.toBlob(
            (blob) => resolve({ dataUrl: compressedDataUrl, blob }),
            "image/jpeg",
            0.86
          );
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });
  };

  const handleFileUpload = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      setSelfAvatarError("O arquivo enviado não é uma imagem válida.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setSelfAvatarError("A imagem deve ter no máximo 5MB.");
      return;
    }

    setIsUploadingAvatar(true);
    setSelfAvatarError("");

    try {
      const { dataUrl, blob } = await compressAvatarImage(file);
      let finalAvatarUrl = dataUrl;

      // Tenta enviar para o bucket público "avatars" do Supabase Storage; se falhar, mantém a imagem otimizada em data URL
      if (isSupabaseConfigured && supabase && blob) {
        try {
          const storagePath = `${currentUser.id}/avatar-${Date.now()}.jpg`;
          const { error: uploadErr } = await supabase.storage
            .from("avatars")
            .upload(storagePath, blob, {
              contentType: "image/jpeg",
              cacheControl: "3600",
              upsert: true
            });

          if (!uploadErr) {
            const { data: pubData } = supabase.storage
              .from("avatars")
              .getPublicUrl(storagePath);
            if (pubData?.publicUrl) {
              finalAvatarUrl = pubData.publicUrl;
            }
          }
        } catch {
          // Mantém fallback dataUrl otimizado
        }
      }

      setSelfAvatar(finalAvatarUrl);
    } catch {
      setSelfAvatarError("Não foi possível processar a imagem selecionada.");
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError("");
    setProfileError("");

    if (!selfName.trim() || !selfEmail.trim()) {
      setProfileError("Por favor, preencha os campos obrigatórios (Nome e E-mail).");
      return;
    }

    const emailLower = selfEmail.trim().toLowerCase();
    const exists = users.some(
      (u) => u.id !== currentUser.id && u.email.toLowerCase() === emailLower
    );
    if (exists) {
      setProfileError("Este e-mail já está sendo utilizado por outro usuário.");
      return;
    }

    // Se o colaborador preencheu algum campo de alteração de senha:
    if (newPasswordInput || currentPasswordInput || confirmPasswordInput) {
      if (!currentPasswordInput) {
        setPasswordError("Informe sua senha anterior para autorizar a troca de senha.");
        return;
      }

      if (newPasswordInput.length < 6) {
        setPasswordError("A nova senha deve possuir no mínimo 6 caracteres.");
        return;
      }

      if (newPasswordInput !== confirmPasswordInput) {
        setPasswordError("A confirmação da nova senha não confere com a nova senha digitada.");
        return;
      }

      if (newPasswordInput === "flowrh123") {
        setPasswordError("A nova senha não pode ser a senha padrão (flowrh123). Escolha uma senha pessoal.");
        return;
      }

      try {
        setIsChangingPassword(true);
        const res = await apiFetch("/api/auth/change-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: currentUser.id,
            currentPassword: currentPasswordInput,
            newPassword: newPasswordInput
          })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setPasswordError(data.error || "Senha anterior incorreta. A alteração foi recusada.");
          setIsChangingPassword(false);
          return;
        }
      } catch {
        setPasswordError("Não foi possível validar sua senha no servidor. Verifique a conexão e tente novamente.");
        setIsChangingPassword(false);
        return;
      } finally {
        setIsChangingPassword(false);
      }
    }

    const { password: _removedPwd, ...cleanCurrent } = currentUser;
    const updatedUser: UserProfile = {
      ...cleanCurrent,
      name: selfName.trim(),
      email: emailLower,
      birth_date: selfBirthDate,
      avatar: selfAvatar || currentUser.avatar,
      mustChangePassword: false
    };

    try {
      setIsSavingProfile(true);
      const result = await onUpdateUser(updatedUser);
      if (result && result.ok === false) {
        setProfileError(result.error || "Não foi possível salvar as alterações do perfil.");
        return;
      }
      setIsEditing(false);
      setCurrentPasswordInput("");
      setNewPasswordInput("");
      setConfirmPasswordInput("");
      setSuccessMsg(newPasswordInput ? "Perfil e senha atualizados com sucesso!" : "Perfil atualizado com sucesso!");
      setTimeout(() => setSuccessMsg(""), 4000);
    } finally {
      setIsSavingProfile(false);
    }
  };

  const formattedBirthDate = currentUser.birth_date
    ? new Date(currentUser.birth_date + "T00:00:00").toLocaleDateString("pt-BR")
    : "Não informada";

  const formattedHireDate = currentUser.hire_date
    ? new Date(currentUser.hire_date + "T00:00:00").toLocaleDateString("pt-BR")
    : "Não informada";

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      hideHeader={true}
      containerClassName="bg-white rounded-3xl shadow-2xl border border-slate-100 w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]"
      contentPadding="p-0 overflow-y-auto"
    >
      {/* Decorative Gradient Banner */}
      <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 h-28 rounded-t-3xl relative p-4 flex items-start justify-between">
        <div className="text-white/90 text-xs font-semibold flex items-center gap-1.5 pt-1 px-1">
          {isEditing && (
            <button
              onClick={() => setIsEditing(false)}
              className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white transition flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar</span>
            </button>
          )}
        </div>

        <button
          onClick={onClose}
          className="p-1.5 rounded-full bg-slate-900/20 hover:bg-slate-900/40 text-white backdrop-blur-md transition cursor-pointer"
          title="Fechar"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Header Profile Section with Overlapping Avatar */}
      <div className="px-6 pb-2 pt-0 flex flex-col items-center text-center -mt-12 mb-4">
        <div className="relative group">
          <AvatarWithStatus
            src={isEditing ? selfAvatar || currentUser.avatar : currentUser.avatar}
            alt={currentUser.name}
            status={currentStatus}
            size="xl"
            imgClassName="border-4 border-white shadow-md bg-white"
          />
        </div>

        <h3 className="text-lg font-bold text-slate-800 mt-2">{currentUser.name}</h3>
        <p className="text-sm text-slate-500 font-medium">{currentUser.email}</p>

        {/* Presence Selector in Profile Modal */}
        <div className="mt-3 w-full max-w-xs bg-slate-50 p-2 rounded-2xl border border-slate-100">
          <UserStatusSelector
            currentStatus={currentStatus}
            onStatusChange={(status) => updateStatus(status)}
            variant="compact"
          />
        </div>

        <div className="mt-2.5 flex items-center gap-2 flex-wrap justify-center">
          <span className="bg-blue-50 text-blue-700 text-xs font-semibold px-2.5 py-1 rounded-full uppercase tracking-wider border border-blue-100">
            {currentUser.department}
          </span>
          <span className="bg-slate-100 text-slate-600 text-xs font-semibold px-2.5 py-1 rounded-full capitalize">
            {currentUser.role === "hr_manager"
              ? "Gestor de RH"
              : currentUser.role === "team_leader"
              ? "Líder de Equipe"
              : "Colaborador"}
          </span>
        </div>
      </div>

      {/* Success Notification */}
      {successMsg && (
        <div className="mx-6 mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* VIEW MODE */}
      {!isEditing ? (
        <div className="px-6 pb-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* E-mail Corporativo */}
            <div className="bg-slate-50/80 border border-slate-100 p-3.5 rounded-2xl flex items-start gap-3">
              <div className="p-2 bg-blue-50 text-blue-600 rounded-xl shrink-0">
                <Mail className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block mb-0.5">
                  E-mail Corporativo
                </span>
                <span className="text-sm font-semibold text-slate-700 truncate block">
                  {currentUser.email}
                </span>
              </div>
            </div>

            {/* Cargo / Função */}
            <div className="bg-slate-50/80 border border-slate-100 p-3.5 rounded-2xl flex items-start gap-3">
              <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl shrink-0">
                <Briefcase className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block mb-0.5">
                  Cargo / Função
                </span>
                <span className="text-sm font-semibold text-slate-700 truncate block">
                  {currentUser.role === "hr_manager"
                    ? "Gestor de RH"
                    : currentUser.role === "team_leader"
                    ? "Líder de Equipe"
                    : "Colaborador"}
                </span>
              </div>
            </div>

            {/* Data de Nascimento */}
            <div className="bg-slate-50/80 border border-slate-100 p-3.5 rounded-2xl flex items-start gap-3">
              <div className="p-2 bg-purple-50 text-purple-600 rounded-xl shrink-0">
                <Calendar className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block mb-0.5">
                  Data de Nascimento
                </span>
                <span className="text-sm font-semibold text-slate-700 block">
                  {formattedBirthDate}
                </span>
              </div>
            </div>

            {/* Data de Contratação */}
            <div className="bg-slate-50/80 border border-slate-100 p-3.5 rounded-2xl flex items-start gap-3">
              <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl shrink-0">
                <UserCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block mb-0.5">
                  Data de Contratação
                </span>
                <span className="text-sm font-semibold text-slate-700 block">
                  {formattedHireDate}
                </span>
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="border-t border-slate-100 pt-4 mt-6 flex items-center justify-end gap-3">
            <button
              onClick={onClose}
              className="text-slate-600 hover:bg-slate-100 rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer"
            >
              Fechar
            </button>
            <button
              onClick={() => setIsEditing(true)}
              className="bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl px-5 py-2.5 text-xs shadow-md shadow-blue-500/20 transition-all flex items-center gap-2 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Editar Dados</span>
            </button>
          </div>
        </div>
      ) : (
        /* EDIT MODE FORM */
        <form onSubmit={handleSubmit} className="px-6 pb-6 space-y-4">
          {profileError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
              <span>⚠️</span>
              <span>{profileError}</span>
            </div>
          )}
          <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 space-y-3">
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Foto de Perfil
            </label>
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-2xl p-4 text-center cursor-pointer transition ${
                isDragging
                  ? "border-blue-600 bg-blue-50/60 dark:bg-blue-950/40"
                  : "border-slate-200 dark:border-slate-700 hover:border-slate-300 bg-white dark:bg-slate-800"
              }`}
            >
              <input
                type="file"
                accept="image/*"
                id="avatar-upload"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    handleFileUpload(e.target.files[0]);
                  }
                }}
              />
              <label htmlFor="avatar-upload" className="cursor-pointer flex flex-col items-center">
                <Upload className="w-5 h-5 text-blue-600 mb-1" />
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Arraste uma foto ou clique para selecionar
                </span>
                <span className="text-[10px] text-slate-400">PNG, JPG até 5MB</span>
              </label>
            </div>
            {selfAvatarError && (
              <p className="text-rose-500 text-[10px] font-bold mt-1">⚠️ {selfAvatarError}</p>
            )}
          </div>

          <div>
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
              Nome Completo
            </label>
            <input
              type="text"
              required
              className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
              value={selfName}
              onChange={(e) => setSelfName(e.target.value)}
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
              E-mail Corporativo
            </label>
            <input
              type="email"
              required
              className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
              value={selfEmail}
              onChange={(e) => setSelfEmail(e.target.value)}
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block">
              Data de Nascimento
            </label>
            <input
              type="date"
              className="w-full text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
              value={selfBirthDate}
              onChange={(e) => setSelfBirthDate(e.target.value)}
            />
          </div>

          {/* Regra 4: Alteração de Senha Segura (Exige Senha Anterior e Nova) */}
          <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-blue-600" />
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                Alterar Senha de Acesso
              </label>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Para alterar sua senha, é obrigatório informar a senha anterior correta e cadastrar sua nova senha pessoal.
            </p>

            {passwordError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-2">
                <span>⚠️</span>
                <span>{passwordError}</span>
              </div>
            )}

            <div>
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                Senha Anterior Atual
              </label>
              <div className="relative">
                <input
                  type={showCurrentPassword ? "text" : "password"}
                  placeholder="Digite sua senha anterior"
                  className="w-full text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-xl pl-3.5 pr-10 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
                  value={currentPasswordInput}
                  onChange={(e) => setCurrentPasswordInput(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <Lock className={`w-3.5 h-3.5 ${showCurrentPassword ? "text-blue-600" : ""}`} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                  Nova Senha (Mín. 6 dígitos)
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? "text" : "password"}
                    placeholder="Nova senha pessoal"
                    className="w-full text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-xl pl-3.5 pr-10 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <Lock className={`w-3.5 h-3.5 ${showNewPassword ? "text-blue-600" : ""}`} />
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                  Confirmar Nova Senha
                </label>
                <input
                  type="password"
                  placeholder="Repita a nova senha"
                  className="w-full text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 outline-none transition-all"
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Form Actions */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 mt-6 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium rounded-xl px-4 py-2.5 text-xs transition-all cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSavingProfile || isChangingPassword || isUploadingAvatar}
              className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium rounded-xl px-6 py-2.5 text-xs shadow-md shadow-blue-500/20 transition-all flex items-center gap-2 cursor-pointer"
            >
              <CheckCircle className="w-3.5 h-3.5" />
              <span>
                {isUploadingAvatar
                  ? "Processando foto..."
                  : isSavingProfile || isChangingPassword
                  ? "Salvando..."
                  : "Salvar Alterações"}
              </span>
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

