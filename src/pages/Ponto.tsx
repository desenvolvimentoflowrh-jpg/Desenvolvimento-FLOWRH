import React, { useState, useEffect, useRef } from "react";
import { motion } from "framer-motion";
import {
  Clock,
  MapPin,
  Camera,
  RefreshCw,
  UserCheck,
  CheckCircle,
  Calendar,
  AlertCircle,
  FileText,
  ChevronRight,
  VideoOff,
  Lock,
  Sparkles,
  TrendingUp,
  TrendingDown,
  Sun,
  Sunset,
  Plus,
  Edit2,
  Trash2,
  ShieldCheck,
  LogIn,
  LogOut,
  Coffee,
  RotateCcw,
  Utensils,
  Check,
  HelpCircle,
  Banknote,
  Eye,
  Download,
  FileDown,
  AlertTriangle
} from "lucide-react";
import { UserProfile, TimeRecord, UserRole, PontoAuditLog, Payslip, Company } from "../types";
import { canManagePontoFull } from "../utils/rbac";
import { useClock } from "../hooks/useClock";
import { ReceiptModal } from "../components/ReceiptModal";
import { AjustePontoModal } from "../components/AjustePontoModal";
import { ManualPontoModal } from "../components/ManualPontoModal";
import { PontoAuditTable } from "../components/PontoAuditTable";
import { PontoTourModal } from "../components/PontoTourModal";
import { ExportTimesheetModal } from "../components/ExportTimesheetModal";
import { ActionPromptModal } from "../components/ActionPromptModal";
import { ConfirmModal } from "../components/ConfirmModal";
import { Modal } from "../components/Modal";
import { PayslipCard } from "../components/folha/PayslipCard";
import { PayslipDetailModal } from "../components/folha/PayslipDetailModal";
import { useMyPayslips } from "../hooks/useMyPayslips";
import { generatePayslipPDF } from "../utils/payslipPdfGenerator";
import { dataService } from "../services/dataService";
import {
  getTodayRecords,
  getNextSuggestedPunch,
  isPunchStepAllowed,
  calculateDailyWork,
  calculateBankOfHours,
  getPontoPendingAlert,
  PunchType,
  MIN_PUNCH_INTERVAL_MINUTES,
  PROXIMITY_WARNING_MINUTES,
  getPunchTypeLabel,
  evaluatePunchInterval
} from "../utils/pontoUtils";

interface PontoProps {
  currentUser: UserProfile;
  timeRecords: TimeRecord[];
  activeCompanyId: string;
  activeCompany?: Company;
  users?: UserProfile[];
  initialPointType?: "entrada" | "almoco_ida" | "almoco_volta" | "saida";
  auditLogs?: PontoAuditLog[];
  onAddRecord: (
    record: TimeRecord & { proximity_acknowledged?: boolean }
  ) => Promise<{
    ok: boolean;
    record?: TimeRecord;
    error?: string;
    code?:
      | "PHOTO_REQUIRED"
      | "PUNCH_COOLDOWN_ACTIVE"
      | "PUNCH_PROXIMITY_CONFIRMATION_REQUIRED";
    elapsedMinutes?: number;
    remainingSeconds?: number;
    lastRecordTimestamp?: string;
    lastRecordType?: string;
  }> | void;
  onUpdateRecord?: (record: TimeRecord) => void;
  onDeleteRecord?: (
    recordId: string,
    reason: string,
    fallbackAuditLog?: PontoAuditLog
  ) => Promise<PontoAuditLog | undefined> | void;
  onAddAuditLog?: (log: PontoAuditLog) => void;
}

function hasVerifiedCameraPhoto(record: TimeRecord): boolean {
  if (record.photo_verified === true) return true;
  if (record.capture_method === "manual") return false;
  return (
    typeof record.face_photo === "string" &&
    /^data:image\/(jpeg|jpg|png|webp);base64,/.test(record.face_photo.trim())
  );
}

function isManualTimeRecord(record: TimeRecord): boolean {
  if (record.capture_method === "manual") return true;
  return (
    typeof record.location === "string" &&
    record.location.toLowerCase().includes("alteração manual")
  );
}

export const Ponto: React.FC<PontoProps> = ({
  currentUser,
  timeRecords,
  activeCompanyId,
  activeCompany,
  users = [],
  initialPointType = "entrada",
  auditLogs: propAuditLogs,
  onAddRecord,
  onUpdateRecord,
  onDeleteRecord,
  onAddAuditLog
}) => {
  const { currentTime, dateFormatted, timeFormatted } = useClock();

  // Calcular registros de hoje, regras de sequência inteligente e validação de intervalo mínimo/proximidade
  const todayRecords = getTodayRecords(timeRecords, currentUser.id, currentTime);
  const suggestedNext = getNextSuggestedPunch(todayRecords);
  const pontoAlert = getPontoPendingAlert(timeRecords, currentUser.id, currentTime);
  const punchInterval = evaluatePunchInterval(timeRecords, currentUser.id, currentTime);

  const [pontoType, setPontoType] = useState<PunchType>(
    suggestedNext.isFinished ? "saida" : (suggestedNext.type as PunchType)
  );
  const [lockError, setLockError] = useState<string | null>(null);

  const [proximityConfirmModal, setProximityConfirmModal] = useState<{
    isOpen: boolean;
    elapsedMinutes: number;
    lastTimeFormatted: string;
    lastRecordTypeLabel: string;
    pendingPhoto: string | null;
  }>({
    isOpen: false,
    elapsedMinutes: 0,
    lastTimeFormatted: "",
    lastRecordTypeLabel: "Ponto",
    pendingPhoto: null
  });
  const [isProximityAcknowledged, setIsProximityAcknowledged] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [photoAlertModal, setPhotoAlertModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    offerCameraAction: boolean;
  }>({
    isOpen: false,
    title: "Foto Obrigatória no Registro de Ponto",
    message: "",
    offerCameraAction: true
  });
  const [pontoLoading, setPontoLoading] = useState(false);
  const [pontoSuccess, setPontoSuccess] = useState(false);
  const [geolocation, setGeolocation] = useState<{
    lat: number;
    lng: number;
    address: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const todayIsoStr = new Date().toISOString().split("T")[0];
  const [dateFilter, setDateFilter] = useState<
    "hoje" | "7dias" | "este_mes" | "mes_anterior" | "personalizado"
  >("hoje");
  const [customStartDate, setCustomStartDate] = useState(todayIsoStr);
  const [customEndDate, setCustomEndDate] = useState(todayIsoStr);

  const [selectedRecordForReceipt, setSelectedRecordForReceipt] =
    useState<TimeRecord | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [isAjusteModalOpen, setIsAjusteModalOpen] = useState(false);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [isExportPdfModalOpen, setIsExportPdfModalOpen] = useState(false);
  const [editingRecordForManual, setEditingRecordForManual] = useState<TimeRecord | null>(null);

  // Aba principal: Bater Ponto vs Meus Holerites
  const [activeMainTab, setActiveMainTab] = useState<"ponto" | "holerites">("ponto");
  const [selectedPayslipForModal, setSelectedPayslipForModal] = useState<Payslip | null>(null);

  const {
    payslips: myPayslips,
    loading: loadingPayslips,
    handleDownloadPDF: downloadMyPayslipPDF,
    handleContest: handleContestMyPayslip
  } = useMyPayslips(currentUser, activeCompanyId);

  // Verificar se é o primeiro acesso do usuário à tela de Ponto para abrir o Tour Guia
  useEffect(() => {
    try {
      const tourSeen = localStorage.getItem(`flow_ponto_tour_seen_${currentUser.id}`);
      if (!tourSeen) {
        setIsTourOpen(true);
      }
    } catch (e) {
      console.warn("Não foi possível acessar localStorage:", e);
    }
  }, [currentUser.id]);

  const handleCloseTour = () => {
    setIsTourOpen(false);
    try {
      localStorage.setItem(`flow_ponto_tour_seen_${currentUser.id}`, "true");
    } catch (e) {
      console.warn("Não foi possível salvar no localStorage:", e);
    }
  };

  const [localAuditLogs, setLocalAuditLogs] = useState<PontoAuditLog[]>(() => dataService.getAuditLogs());
  const auditLogs = propAuditLogs ?? localAuditLogs;
  const [deletingRecordTarget, setDeletingRecordTarget] = useState<TimeRecord | null>(null);
  const [auditFeedbackToast, setAuditFeedbackToast] = useState<string | null>(null);

  useEffect(() => {
    if (!propAuditLogs) {
      dataService.saveAuditLogs(localAuditLogs);
    }
  }, [localAuditLogs, propAuditLogs]);

  const handleAddOrUpdateManualRecord = (record: TimeRecord, auditLog: PontoAuditLog) => {
    if (editingRecordForManual && onUpdateRecord) {
      onUpdateRecord(record);
    } else {
      onAddRecord(record);
    }
    if (onAddAuditLog) {
      onAddAuditLog(auditLog);
    } else {
      setLocalAuditLogs((prev) => [auditLog, ...prev]);
    }
  };

  const handleDeleteRecordWithAudit = (record: TimeRecord) => {
    setDeletingRecordTarget(record);
  };

  const handleConfirmDeleteRecord = async (justification?: string) => {
    if (!deletingRecordTarget || !justification) return;

    const record = deletingRecordTarget;
    const auditLog: PontoAuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      modified_by_id: currentUser.id,
      modified_by_name: currentUser.name,
      modified_by_avatar: currentUser.avatar,
      modified_by_role: currentUser.role,
      record_id: record.id,
      target_user_id: record.user_id,
      target_user_name: record.user_name || currentUser.name,
      action_type: "manual_deletion",
      record_type: record.type,
      original_value: new Date(record.timestamp).toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit"
      }),
      new_value: "EXCLUÍDO",
      justification: justification.trim(),
      timestamp: new Date().toISOString()
    };

    if (onDeleteRecord) {
      await onDeleteRecord(record.id, justification.trim(), auditLog);
    } else if (onAddAuditLog) {
      onAddAuditLog(auditLog);
    } else {
      setLocalAuditLogs((prev) => [auditLog, ...prev]);
    }

    setDeletingRecordTarget(null);
    setAuditFeedbackToast("Registro excluído e registrado no log de auditoria com sucesso.");
    setTimeout(() => setAuditFeedbackToast(null), 4000);
  };

  const [isLocating, setIsLocating] = useState(false);

  // Atualizar automaticamente o próximo tipo de registro sugerido quando o histórico do dia muda
  useEffect(() => {
    if (!suggestedNext.isFinished) {
      setPontoType(suggestedNext.type as PunchType);
      setLockError(null);
    }
  }, [todayRecords.length, suggestedNext.type, suggestedNext.isFinished]);

  useEffect(() => {
    fetchGeolocation();
  }, []);

  // Fechar a câmera ao desmontar o componente
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  // Garantir a conexão do srcObject do vídeo quando a câmera está ativa
  useEffect(() => {
    if (cameraActive && streamRef.current && videoRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [cameraActive]);

  // Cálculos dinâmicos em tempo real do tempo trabalhado e do saldo do banco de horas
  const dailyWork = calculateDailyWork(todayRecords, currentTime, 480);
  const bankSummary = calculateBankOfHours(
    timeRecords,
    currentUser.id,
    currentUser.points_balance || 0,
    currentTime,
    480
  );

  const formatStateAbbr = (stateStr: string): string => {
    if (!stateStr) return "SP";
    if (stateStr.length === 2) return stateStr.toUpperCase();
    const stateMap: Record<string, string> = {
      "São Paulo": "SP",
      "Rio de Janeiro": "RJ",
      "Minas Gerais": "MG",
      "Bahia": "BA",
      "Paraná": "PR",
      "Rio Grande do Sul": "RS",
      "Pernambuco": "PE",
      "Ceará": "CE",
      "Pará": "PA",
      "Santa Catarina": "SC",
      "Goiás": "GO",
      "Maranhão": "MA",
      "Paraíba": "PB",
      "Amazonas": "AM",
      "Espírito Santo": "ES",
      "Mato Grosso": "MT",
      "Rio Grande do Norte": "RN",
      "Piauí": "PI",
      "Alagoas": "AL",
      "Distrito Federal": "DF",
      "Mato Grosso do Sul": "MS",
      "Sergipe": "SE",
      "Rondônia": "RO",
      "Tocantins": "TO",
      "Acre": "AC",
      "Amapá": "AP",
      "Roraima": "RR"
    };
    return stateMap[stateStr] || stateStr.slice(0, 2).toUpperCase();
  };

  const fetchGeolocation = async () => {
    setIsLocating(true);

    const defaultFallback = {
      lat: -23.5505,
      lng: -46.6333,
      address: "São Paulo - SP (Lat: -23.5505, Lng: -46.6333)"
    };

    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const coordsStr = `(Lat: ${lat.toFixed(4)}, Lng: ${lng.toFixed(4)})`;

          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 4000);

            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=10&addressdetails=1`,
              {
                signal: controller.signal,
                headers: { "Accept-Language": "pt-BR,pt;q=0.9" }
              }
            );
            clearTimeout(timeoutId);

            if (res.ok) {
              const data = await res.json();
              const addr = data.address || {};
              const city =
                addr.city ||
                addr.town ||
                addr.municipality ||
                addr.village ||
                addr.suburb ||
                addr.city_district ||
                addr.county ||
                "São Paulo";
              const state = addr.state || "SP";
              const stateAbbr = formatStateAbbr(state);
              const formattedLocation = `${city} - ${stateAbbr} ${coordsStr}`;

              setGeolocation({
                lat,
                lng,
                address: formattedLocation
              });
              setIsLocating(false);
              return;
            }
          } catch (err) {
            console.warn("Reverse geocoding timeout/error:", err);
          }

          setGeolocation({
            lat,
            lng,
            address: `São Paulo - SP ${coordsStr}`
          });
          setIsLocating(false);
        },
        async (error) => {
          console.warn("Permissão de GPS recusada ou indisponível:", error);
          try {
            const ipRes = await fetch("https://ipapi.co/json/");
            if (ipRes.ok) {
              const ipData = await ipRes.json();
              if (ipData.city && ipData.region_code) {
                const ipLat = (ipData.latitude || defaultFallback.lat).toFixed(4);
                const ipLng = (ipData.longitude || defaultFallback.lng).toFixed(4);
                setGeolocation({
                  lat: ipData.latitude || defaultFallback.lat,
                  lng: ipData.longitude || defaultFallback.lng,
                  address: `${ipData.city} - ${ipData.region_code} (Lat: ${ipLat}, Lng: ${ipLng})`
                });
                setIsLocating(false);
                return;
              }
            }
          } catch (e) {
            console.warn("Erro no IP location:", e);
          }

          setGeolocation(defaultFallback);
          setIsLocating(false);
        },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
      );
    } else {
      setGeolocation(defaultFallback);
      setIsLocating(false);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const startCamera = async () => {
    setCameraError(null);
    setLockError(null);
    setCapturedPhoto(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        "Este navegador ou dispositivo não oferece suporte à câmera. A foto real pela câmera é obrigatória para registrar o ponto."
      );
      setCameraActive(false);
      return;
    }

    if (navigator.mediaDevices.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const hasVideoInput = devices.some((d) => d.kind === "videoinput");
        if (!hasVideoInput && devices.length > 0) {
          setCameraError(
            "Nenhuma câmera física foi detectada neste dispositivo. A captura de foto real é obrigatória para bater o ponto."
          );
          setCameraActive(false);
          return;
        }
      } catch (enumErr) {
        console.warn("Aviso ao verificar lista de dispositivos de vídeo:", enumErr);
      }
    }

    try {
      let mediaStream: MediaStream;
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 640 },
            height: { ideal: 480 }
          }
        });
      } catch (firstErr) {
        console.warn("Tentando abrir câmera com parâmetros genéricos...", firstErr);
        mediaStream = await navigator.mediaDevices.getUserMedia({ video: true });
      }

      streamRef.current = mediaStream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
        }
      }, 100);
    } catch (err) {
      console.warn("Câmera não pôde ser ativada:", err);
      const errObj = err as Error;
      if (
        errObj?.name === "NotFoundError" ||
        errObj?.name === "DevicesNotFoundError" ||
        String(errObj).includes("Requested device not found")
      ) {
        setCameraError(
          "Nenhuma câmera foi encontrada neste dispositivo. Conecte uma câmera ou solicite ajuste de ponto ao RH."
        );
      } else if (errObj?.name === "NotAllowedError" || errObj?.name === "PermissionDeniedError") {
        setCameraError(
          "Permissão da câmera negada no navegador. Libere o acesso à câmera nas configurações do navegador para poder registrar o ponto."
        );
      } else {
        setCameraError(
          "Não foi possível acessar a câmera no momento. Verifique se outro aplicativo está usando a câmera e tente novamente."
        );
      }
      setCameraActive(false);
    }
  };

  const capturePhotoFromVideo = (): { dataUrl?: string; error?: string } => {
    const stream = streamRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!stream || !video || !canvas) {
      return { error: "A câmera não está ativa. Ative a câmera antes de capturar a foto." };
    }

    const liveVideoTrack = stream
      .getVideoTracks()
      .find((t) => t.readyState === "live" && t.enabled);
    if (!liveVideoTrack) {
      return {
        error: "O sinal de vídeo da câmera foi interrompido. Ative a câmera novamente."
      };
    }

    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return {
        error: "A câmera ainda está inicializando a imagem. Aguarde 1 segundo e tente capturar novamente."
      };
    }

    const maxWidth = 640;
    const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { error: "Não foi possível processar o quadro da câmera." };
    }

    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, width, height);
    ctx.restore();

    // Verifica se o quadro capturado não está totalmente preto ou congelado sem sinal
    try {
      const sample = ctx.getImageData(0, 0, width, height).data;
      let nonBlackPixels = 0;
      let minLuma = 255;
      let maxLuma = 0;
      const step = Math.max(4, Math.floor(sample.length / 4 / 800)) * 4;
      for (let i = 0; i < sample.length; i += step) {
        const luma = 0.299 * sample[i] + 0.587 * sample[i + 1] + 0.114 * sample[i + 2];
        if (luma > 8) nonBlackPixels++;
        if (luma < minLuma) minLuma = luma;
        if (luma > maxLuma) maxLuma = luma;
      }
      if (nonBlackPixels < 10 || maxLuma - minLuma < 3) {
        return {
          error:
            "A imagem da câmera apareceu totalmente escura ou obstruída. Verifique a lente/iluminação e tente novamente."
        };
      }
    } catch {
      // Se getImageData falhar por restrição do navegador, continua para a exportação do canvas
    }

    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    if (!dataUrl || !dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length < 3000) {
      return {
        error: "Não foi possível gerar uma foto válida da câmera. Tente novamente."
      };
    }

    return { dataUrl };
  };

  const handleSnapPhoto = () => {
    setCameraError(null);
    setLockError(null);
    const capture = capturePhotoFromVideo();
    if (capture.dataUrl) {
      setCapturedPhoto(capture.dataUrl);
      stopCamera();
    } else {
      setCameraError(capture.error || "Não foi possível capturar a foto da câmera.");
    }
  };

  const handleSelectPontoType = (type: PunchType) => {
    const check = isPunchStepAllowed(type, todayRecords);
    if (!check.allowed) {
      setLockError(check.reason || "Marcação fora de sequência.");
    } else {
      setLockError(null);
    }
    setPontoType(type);
  };

  const openPhotoRequiredAlert = (message: string, offerCameraAction = true) => {
    setPhotoAlertModal({
      isOpen: true,
      title: "Foto Obrigatória pela Câmera",
      message,
      offerCameraAction
    });
  };

  const submitPontoRecord = async (finalPhoto: string, proximityAcknowledged: boolean) => {
    setLockError(null);
    setCameraError(null);
    setPontoLoading(true);

    try {
      const newRecord: TimeRecord & { proximity_acknowledged?: boolean } = {
        id: `rec-${Date.now()}`,
        user_id: currentUser.id,
        user_name: currentUser.name,
        company_id: activeCompanyId,
        type: pontoType,
        timestamp: new Date().toISOString(),
        location: geolocation?.address || "Localização Padrão",
        face_photo: finalPhoto,
        capture_method: "camera",
        status: "approved",
        proximity_acknowledged: proximityAcknowledged
      };

      const res = await onAddRecord(newRecord);
      if (res && !res.ok) {
        if (res.code === "PUNCH_COOLDOWN_ACTIVE") {
          setLockError(
            res.error ||
              `Intervalo mínimo de ${MIN_PUNCH_INTERVAL_MINUTES} minutos entre marcações ativo. Aguarde antes de bater o ponto novamente.`
          );
          return;
        }

        if (res.code === "PUNCH_PROXIMITY_CONFIRMATION_REQUIRED") {
          const lastTs = res.lastRecordTimestamp
            ? new Date(res.lastRecordTimestamp).toLocaleTimeString("pt-BR", {
                hour: "2-digit",
                minute: "2-digit"
              })
            : punchInterval.lastTimeFormatted || "";
          setIsProximityAcknowledged(false);
          setProximityConfirmModal({
            isOpen: true,
            elapsedMinutes: res.elapsedMinutes ?? punchInterval.elapsedMinutes,
            lastTimeFormatted: lastTs,
            lastRecordTypeLabel: getPunchTypeLabel(res.lastRecordType || punchInterval.lastRecord?.type),
            pendingPhoto: finalPhoto
          });
          return;
        }

        const errMsg =
          res.error ||
          "O registro de ponto foi bloqueado por ausência de imagem válida da câmera. Capture uma nova foto e tente novamente.";
        setLockError(errMsg);
        openPhotoRequiredAlert(errMsg, true);
        return;
      }

      setPontoSuccess(true);
      setCapturedPhoto(null);
      setIsProximityAcknowledged(false);
      setProximityConfirmModal((prev) => ({ ...prev, isOpen: false, pendingPhoto: null }));
      stopCamera();
      setTimeout(() => setPontoSuccess(false), 4000);
    } finally {
      setPontoLoading(false);
    }
  };

  const handleRegisterPonto = async () => {
    // Validar se o passo selecionado é permitido na sequência inteligente
    const check = isPunchStepAllowed(pontoType, todayRecords);
    if (!check.allowed) {
      setLockError(check.reason || "Não é possível realizar este registro fora de ordem.");
      return;
    }

    // Regra 1: Bloqueio rígido de intervalo mínimo de 10 minutos entre marcações
    const liveInterval = evaluatePunchInterval(timeRecords, currentUser.id, new Date());
    if (liveInterval.status === "blocked") {
      setLockError(
        `Intervalo mínimo de ${MIN_PUNCH_INTERVAL_MINUTES} minutos ativo: você bateu o ponto (${getPunchTypeLabel(
          liveInterval.lastRecord?.type
        )}) às ${liveInterval.lastTimeFormatted}. Aguarde ${liveInterval.remainingFormatted} para registrar um novo ponto.`
      );
      return;
    }

    let finalPhoto: string | null = capturedPhoto ? capturedPhoto.trim() : null;

    if (!finalPhoto && cameraActive) {
      const capture = capturePhotoFromVideo();
      if (!capture.dataUrl || !capture.dataUrl.trim()) {
        const msg =
          capture.error ||
          "Não foi possível capturar uma imagem válida pela câmera. Verifique a iluminação/lente e tente novamente.";
        setCameraError(msg);
        setLockError(msg);
        openPhotoRequiredAlert(msg, false);
        return;
      }
      finalPhoto = capture.dataUrl.trim();
      setCapturedPhoto(finalPhoto);
      stopCamera();
    }

    // Bloqueio no frontend caso a string da imagem esteja vazia, nula ou não seja captura real da câmera
    if (
      !finalPhoto ||
      finalPhoto.length === 0 ||
      !/^data:image\/(jpeg|jpg|png|webp);base64,/.test(finalPhoto)
    ) {
      const msg =
        "O registro de ponto foi bloqueado porque nenhuma foto real da câmera foi capturada. Ative a câmera e tire sua foto antes de confirmar a marcação.";
      setLockError(msg);
      openPhotoRequiredAlert(msg, true);
      return;
    }

    // Regra 2: Alerta com confirmação obrigatória de ciência para pontos próximos (entre 10 e 30 minutos)
    if (liveInterval.status === "warning") {
      setIsProximityAcknowledged(false);
      setProximityConfirmModal({
        isOpen: true,
        elapsedMinutes: liveInterval.elapsedMinutes,
        lastTimeFormatted: liveInterval.lastTimeFormatted || "",
        lastRecordTypeLabel: getPunchTypeLabel(liveInterval.lastRecord?.type),
        pendingPhoto: finalPhoto
      });
      return;
    }

    await submitPontoRecord(finalPhoto, false);
  };

  const handleConfirmProximityPonto = async () => {
    if (!isProximityAcknowledged || !proximityConfirmModal.pendingPhoto) return;
    const photoToSubmit = proximityConfirmModal.pendingPhoto;
    setProximityConfirmModal((prev) => ({ ...prev, isOpen: false }));
    await submitPontoRecord(photoToSubmit, true);
  };

  const userRecords = timeRecords.filter((r) => r.user_id === currentUser.id);

  const filteredRecords = userRecords.filter((r) => {
    const recDate = new Date(r.timestamp);
    const now = new Date();

    if (dateFilter === "hoje") {
      return recDate.toDateString() === now.toDateString();
    }

    if (dateFilter === "7dias") {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(now.getDate() - 7);
      sevenDaysAgo.setHours(0, 0, 0, 0);
      return recDate >= sevenDaysAgo && recDate <= now;
    }

    if (dateFilter === "este_mes") {
      return (
        recDate.getMonth() === now.getMonth() &&
        recDate.getFullYear() === now.getFullYear()
      );
    }

    if (dateFilter === "mes_anterior") {
      const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      return (
        recDate.getMonth() === prevMonth.getMonth() &&
        recDate.getFullYear() === prevMonth.getFullYear()
      );
    }

    if (dateFilter === "personalizado") {
      if (!customStartDate && !customEndDate) return true;
      const start = customStartDate
        ? new Date(`${customStartDate}T00:00:00`)
        : new Date(0);
      const end = customEndDate
        ? new Date(`${customEndDate}T23:59:59`)
        : new Date();
      return recDate >= start && recDate <= end;
    }

    return true;
  });

  // Define a competência padrão sugerida para exportação com base no filtro ativo
  const getExportDefaultPeriod = () => {
    const now = new Date();
    if (dateFilter === "mes_anterior") {
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      return { year: prev.getFullYear(), month: prev.getMonth() + 1 };
    }
    if (dateFilter === "personalizado" && customStartDate) {
      const parsed = new Date(`${customStartDate}T00:00:00`);
      if (!Number.isNaN(parsed.getTime())) {
        return { year: parsed.getFullYear(), month: parsed.getMonth() + 1 };
      }
    }
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  };

  const exportDefaultPeriod = getExportDefaultPeriod();

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
      className="space-y-6"
    >
      {/* Header Banner */}
      <div className="bg-[#8B5CF6] text-white p-6 rounded-3xl shadow-lg relative overflow-hidden flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="space-y-1 text-center md:text-left z-10">
          <div className="text-xs text-purple-200 font-bold uppercase tracking-wider flex items-center justify-center md:justify-start gap-1.5">
            <Clock className="w-4 h-4" /> Relógio Ponto com Validade Legal
          </div>
          <h2 className="text-2xl font-black tracking-tight">{dateFormatted}</h2>
          <p className="text-xs text-purple-100">
            Captura de ponto via GPS, Biometria Facial e Criptografia em Tempo Real.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-3 z-10">
          <div className="bg-white/10 backdrop-blur-md border border-white/20 px-6 py-3 rounded-2xl text-center">
            <div className="text-[10px] uppercase font-bold text-purple-200 tracking-wider">
              Hora Oficial do Servidor
            </div>
            <div className="text-3xl font-black font-mono tracking-wider">{timeFormatted}</div>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-2">
            {canManagePontoFull(currentUser) && (
              <button
                type="button"
                onClick={() => {
                  setEditingRecordForManual(null);
                  setIsManualModalOpen(true);
                }}
                className="bg-purple-950/40 hover:bg-purple-950/70 text-white font-bold px-3.5 py-3 rounded-2xl text-xs border border-white/20 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm backdrop-blur-md w-full sm:w-auto"
              >
                <Plus className="w-4 h-4" />
                Inclusão Manual (Auditoria)
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsExportPdfModalOpen(true)}
              className="bg-white hover:bg-purple-50 text-[#7C3AED] font-extrabold px-3.5 py-3 rounded-2xl text-xs border border-white/60 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md backdrop-blur-md w-full sm:w-auto"
              title="Exportar relatório mensal de espelho de ponto em PDF para Folha de Pagamento (Export to PDF)"
            >
              <FileDown className="w-4 h-4" />
              Exportar PDF
            </button>

            <button
              type="button"
              onClick={() => setIsTourOpen(true)}
              className="bg-white/20 hover:bg-white/30 text-white font-bold px-3.5 py-3 rounded-2xl text-xs border border-white/30 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm backdrop-blur-md w-full sm:w-auto"
              title="Ver Guia de Uso da Tela de Ponto"
            >
              <HelpCircle className="w-4 h-4" />
              Como Funciona?
            </button>

            <button
              type="button"
              onClick={() => setIsAjusteModalOpen(true)}
              className="bg-white/20 hover:bg-white/30 text-white font-bold px-3.5 py-3 rounded-2xl text-xs border border-white/30 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm backdrop-blur-md w-full sm:w-auto"
            >
              <FileText className="w-4 h-4" />
              Solicitar ajuste de ponto
            </button>
          </div>
        </div>
      </div>

      {/* Navegação entre Bater Ponto & Histórico vs Meus Holerites */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveMainTab("ponto")}
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeMainTab === "ponto"
              ? "bg-[#8B5CF6] text-white shadow-md"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-100 dark:border-slate-800"
          }`}
        >
          <Clock className="w-4 h-4" /> Registro de Ponto & Espelho
        </button>

        <button
          type="button"
          onClick={() => setActiveMainTab("holerites")}
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeMainTab === "holerites"
              ? "bg-[#8B5CF6] text-white shadow-md"
              : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-100 dark:border-slate-800"
          }`}
        >
          <Banknote className="w-4 h-4" /> Meus Holerites & Pagamentos ({myPayslips.length})
        </button>
      </div>

      {activeMainTab === "holerites" ? (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Banknote className="w-5 h-5 text-[#8B5CF6]" /> Meus Demonstrativos de Pagamento
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Acesse seus holerites mensais oficiais, baixe o PDF e consulte discriminativos de proventos e descontos.
              </p>
            </div>
            <div className="text-xs font-bold text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 rounded-xl">
              {myPayslips.length} demonstrativo(s) disponível(is)
            </div>
          </div>

          {loadingPayslips ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-12 text-center text-slate-400 text-xs">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[#8B5CF6]" />
              Carregando seus demonstrativos de pagamento...
            </div>
          ) : myPayslips.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 p-12 text-center text-slate-500 text-xs">
              <Banknote className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              Nenhum holerite disponível para seu usuário no momento.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {myPayslips.map((p) => (
                <PayslipCard
                  key={p.id}
                  payslip={p}
                  onView={(payslip) => setSelectedPayslipForModal(payslip)}
                  onDownload={(payslip) => downloadMyPayslipPDF(payslip)}
                  onContest={handleContestMyPayslip}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Main Registration Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Registration Form Box */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4 gap-2">
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                Registrar Marcação de Ponto
              </h3>
              <p className="text-[11px] text-slate-400">
                Sequência inteligente e validação em tempo real
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsAjusteModalOpen(true)}
                className="text-[11px] bg-purple-50 dark:bg-purple-950/60 hover:bg-purple-100 dark:hover:bg-purple-900 text-[#8B5CF6] dark:text-purple-300 px-3 py-1.5 rounded-xl font-bold border border-purple-200 dark:border-purple-800 flex items-center gap-1.5 transition-all cursor-pointer shadow-sm"
              >
                <FileText className="w-3.5 h-3.5" />
                Solicitar ajuste de ponto
              </button>
              <span className="hidden sm:inline-block text-[10px] bg-purple-50 dark:bg-purple-950/60 text-[#8B5CF6] dark:text-purple-300 px-2.5 py-1 rounded-full font-bold uppercase border border-purple-200 dark:border-purple-800">
                GPS & Biometria
              </span>
            </div>
          </div>

          {pontoSuccess && (
            <div className="bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 p-4 rounded-xl text-xs font-bold flex items-center gap-2 animate-fade-in">
              <CheckCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <span>Ponto registrado com sucesso!</span>
                <p className="text-[10px] font-normal text-emerald-700 dark:text-emerald-300">
                  Horas recalculadas instantaneamente no banco de horas.
                </p>
              </div>
            </div>
          )}

          {suggestedNext.isFinished && (
            <div className="bg-purple-50 dark:bg-purple-950/70 border border-purple-200 dark:border-purple-800 text-purple-800 dark:text-purple-200 p-4 rounded-xl text-xs font-bold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0" />
              <div>
                <span>Expediente do Dia Concluído!</span>
                <p className="text-[10px] font-normal text-purple-700 dark:text-purple-300">
                  Todas as 4 batidas (Entrada, Ida Almoço, Volta Almoço e Saída) já foram registradas para hoje.
                </p>
              </div>
            </div>
          )}

          {lockError && (
            <div className="bg-amber-50 dark:bg-amber-950/70 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 p-3 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>{lockError}</span>
            </div>
          )}

          {/* Alerta de Notificação / Ponto Pendente do Dia Atual */}
          {pontoAlert.hasAlert && (
            <div
              className={`p-3 rounded-2xl border flex items-start gap-3 transition-all ${
                pontoAlert.severity === "danger"
                  ? "bg-rose-50/90 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/60 text-rose-900 dark:text-rose-100"
                  : "bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-100"
              }`}
            >
              <div
                className={`p-1.5 rounded-xl shrink-0 mt-0.5 ${
                  pontoAlert.severity === "danger"
                    ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                    : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    {pontoAlert.title}
                  </span>
                  <span
                    className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                      pontoAlert.severity === "danger"
                        ? "bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300"
                        : "bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300"
                    }`}
                  >
                    {pontoAlert.shortBadge}
                  </span>
                </div>
                <p className="text-[11px] opacity-90 mt-0.5 leading-snug">
                  {pontoAlert.message}
                </p>
              </div>
            </div>
          )}

          {/* Point Type Selector with Minimalist Module Style & Smart Timeline */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-bold uppercase text-slate-400 dark:text-slate-500 tracking-wider flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-purple-500" />
                Tipo de Marcação (Sequência Inteligente)
              </label>
              {!suggestedNext.isFinished && (
                <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/60 px-2.5 py-0.5 rounded-full border border-purple-200 dark:border-purple-800 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-500 animate-pulse"></span>
                  Próxima sugerida: {suggestedNext.label}
                </span>
              )}
            </div>

            {/* Visual Smart Sequence Progress Bar */}
            <div className="bg-slate-50/80 dark:bg-slate-800/50 rounded-2xl p-2.5 border border-slate-100 dark:border-slate-800/80">
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { id: "entrada", label: "1. Entrada", time: "08:00" },
                  { id: "almoco_ida", label: "2. Início Intervalo", time: "12:00" },
                  { id: "almoco_volta", label: "3. Retorno", time: "13:00" },
                  { id: "saida", label: "4. Saída", time: "17:00" }
                ].map((step, idx) => {
                  const isDone = todayRecords.some((r) => r.type === step.id);
                  const isCurrent = suggestedNext.type === step.id;

                  return (
                    <div
                      key={step.id}
                      className={`flex flex-col items-center justify-center py-1 px-1 rounded-xl text-center transition-all ${
                        isDone
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/20"
                          : isCurrent
                          ? "bg-purple-500/10 text-purple-700 dark:text-purple-300 font-bold border border-purple-500/30"
                          : "text-slate-400 dark:text-slate-500 font-medium"
                      }`}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] leading-none truncate">{step.label}</span>
                        {isDone && <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                      </div>
                      <span className="text-[9px] font-mono opacity-80">{step.time}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Minimalist Punch Option Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                {
                  id: "entrada" as PunchType,
                  title: "Entrada",
                  subtitle: "Início da Jornada",
                  expectedTime: "08:00",
                  icon: LogIn,
                  tag: "Turno 1",
                  iconBg: "bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20",
                  activeStyle: "border-emerald-500 ring-2 ring-emerald-500/20 bg-emerald-50/60 dark:bg-emerald-950/40"
                },
                {
                  id: "almoco_ida" as PunchType,
                  title: "Início do Intervalo",
                  subtitle: "Pausa para Refeição",
                  expectedTime: "12:00",
                  icon: Coffee,
                  tag: "Intervalo",
                  iconBg: "bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/20",
                  activeStyle: "border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/60 dark:bg-amber-950/40"
                },
                {
                  id: "almoco_volta" as PunchType,
                  title: "Retorno do Intervalo",
                  subtitle: "Retorno da Refeição",
                  expectedTime: "13:00",
                  icon: RotateCcw,
                  tag: "Turno 2",
                  iconBg: "bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/20",
                  activeStyle: "border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/60 dark:bg-blue-950/40"
                },
                {
                  id: "saida" as PunchType,
                  title: "Saída",
                  subtitle: "Fim do Expediente",
                  expectedTime: "17:00",
                  icon: LogOut,
                  tag: "Encerramento",
                  iconBg: "bg-purple-500/10 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400 border border-purple-500/20",
                  activeStyle: "border-purple-500 ring-2 ring-purple-500/20 bg-purple-50/60 dark:bg-purple-950/40"
                }
              ].map((item) => {
                const isCompleted = todayRecords.some((r) => r.type === item.id);
                const isSuggested = suggestedNext.type === item.id;
                const isSelected = pontoType === item.id;
                const check = isPunchStepAllowed(item.id, todayRecords);
                const isLocked = !check.allowed && !isCompleted;
                const IconComponent = item.icon;

                const completedRecord = todayRecords.find((r) => r.type === item.id);
                const completedTimeString = completedRecord
                  ? new Date(completedRecord.timestamp).toLocaleTimeString("pt-BR", {
                      hour: "2-digit",
                      minute: "2-digit"
                    })
                  : null;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPontoType(item.id)}
                    className={`p-3.5 rounded-2xl border transition-all duration-200 relative flex flex-col justify-between gap-2.5 text-left cursor-pointer group ${
                      isSelected
                        ? item.activeStyle
                        : isCompleted
                        ? "border-emerald-200/80 dark:border-emerald-800/50 bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50/70"
                        : isSuggested
                        ? "border-purple-300 dark:border-purple-700/80 bg-purple-50/30 dark:bg-purple-950/20 hover:bg-purple-50/60 dark:hover:bg-purple-950/40 shadow-sm"
                        : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                    } ${isLocked ? "opacity-60" : ""}`}
                  >
                    {/* Header with Icon and Badges */}
                    <div className="flex items-center justify-between w-full">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center transition-transform duration-200 group-hover:scale-105 ${item.iconBg}`}
                        >
                          <IconComponent className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="font-bold text-xs text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                            <span>{item.title}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 dark:text-slate-500 font-medium">
                            {item.subtitle}
                          </div>
                        </div>
                      </div>

                      {/* Right Status Badge */}
                      <div className="shrink-0">
                        {isCompleted ? (
                          <span className="text-[10px] font-bold bg-emerald-500 text-white px-2 py-0.5 rounded-full flex items-center gap-1 shadow-sm">
                            <Check className="w-3 h-3" /> {completedTimeString}
                          </span>
                        ) : isSuggested ? (
                          <span className="text-[9px] font-bold bg-purple-600 text-white px-2 py-0.5 rounded-full shadow-sm animate-pulse">
                            Sugerido
                          </span>
                        ) : isLocked ? (
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 flex items-center gap-1 font-mono">
                            <Lock className="w-3 h-3" />
                            {item.expectedTime}
                          </span>
                        ) : (
                          <span className="text-[10px] font-mono font-semibold text-slate-400 dark:text-slate-500">
                            {item.expectedTime}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Footer / Helper Note */}
                    <div className="flex items-center justify-between text-[9px] text-slate-400 dark:text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                      <span className="font-medium">
                        {isCompleted
                          ? "✓ Registrado com sucesso"
                          : isLocked
                          ? "Aguardando etapa anterior"
                          : `Horário padrão: ${item.expectedTime}`}
                      </span>
                      <span className="uppercase text-[8px] font-bold tracking-wider opacity-60">
                        {item.tag}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Camera / Biometric Scan Area */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-[10px] font-bold uppercase text-slate-400 dark:text-slate-500 tracking-wider">
                Foto Obrigatória pela Câmera (Biometria) *
              </label>
              {capturedPhoto ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                  ✓ Foto Real Capturada
                </span>
              ) : cameraActive ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800 animate-pulse">
                  ● Câmera Ao Vivo
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-800">
                  Foto obrigatória pendente
                </span>
              )}
            </div>

            <div className="bg-slate-900 rounded-2xl h-56 relative overflow-hidden flex flex-col items-center justify-center border border-slate-800 shadow-inner">
              <canvas ref={canvasRef} className="hidden" />

              {capturedPhoto ? (
                <div className="relative w-full h-full flex flex-col items-center justify-center p-3">
                  <img
                    src={capturedPhoto}
                    alt="Foto capturada pela câmera"
                    className="h-36 w-auto object-cover rounded-xl border-2 border-emerald-500 shadow-lg"
                  />
                  <div className="absolute top-3 right-3 bg-emerald-500 text-white text-[10px] font-bold px-2.5 py-1 rounded-full flex items-center gap-1 shadow">
                    ✓ Foto da Câmera Validada
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={startCamera}
                      className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-lg transition border border-slate-700 cursor-pointer flex items-center gap-1"
                    >
                      <Camera className="w-3.5 h-3.5" /> Refazer Foto
                    </button>
                    <button
                      type="button"
                      onClick={() => setCapturedPhoto(null)}
                      className="px-3 py-1 bg-slate-800 hover:bg-rose-950 text-rose-300 text-xs font-bold rounded-lg transition border border-slate-700 cursor-pointer"
                    >
                      Remover
                    </button>
                  </div>
                </div>
              ) : cameraActive ? (
                <div className="relative w-full h-full flex items-center justify-center bg-black">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover transform -scale-x-100"
                  />

                  {/* Overlay guider for face */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <div className="w-32 h-40 border-2 border-dashed border-emerald-400/80 rounded-[50%] animate-pulse shadow-[0_0_20px_rgba(16,185,129,0.3)] flex items-center justify-center">
                      <span className="text-[9px] font-bold text-emerald-300/90 bg-black/60 px-2 py-0.5 rounded-full">
                        Posicione o rosto
                      </span>
                    </div>
                  </div>

                  {cameraError && (
                    <div className="absolute top-3 inset-x-3 bg-rose-950/90 border border-rose-700 text-rose-200 text-[11px] font-semibold px-3 py-1.5 rounded-xl text-center">
                      {cameraError}
                    </div>
                  )}

                  {/* Floating Action Buttons */}
                  <div className="absolute bottom-3 inset-x-0 flex items-center justify-center gap-2 px-3 z-10">
                    <button
                      type="button"
                      onClick={handleSnapPhoto}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-lg transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" /> Capturar Foto
                    </button>

                    <button
                      type="button"
                      onClick={stopCamera}
                      className="px-3 py-1.5 bg-slate-800/90 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl border border-slate-600 transition flex items-center gap-1 cursor-pointer"
                    >
                      <VideoOff className="w-3.5 h-3.5" /> Fechar Câmera
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center p-5 space-y-2.5">
                  <div className="p-3 bg-slate-800/80 rounded-2xl w-12 h-12 mx-auto flex items-center justify-center border border-slate-700">
                    <Camera className="w-6 h-6 text-purple-400" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-200">
                      Foto pela Câmera Obrigatória
                    </p>
                    <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                      Ative a câmera e capture sua foto real para liberar o registro do ponto.
                    </p>
                  </div>

                  {cameraError && (
                    <div className="space-y-2 max-w-xs mx-auto">
                      <div className="text-[11px] text-rose-300 bg-rose-950/70 border border-rose-800 p-2 rounded-xl font-medium">
                        {cameraError}
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsAjusteModalOpen(true)}
                        className="w-full px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-700/60 font-bold text-[11px] rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Sem câmera? Solicitar ajuste de ponto ao RH
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={startCamera}
                    className="px-4 py-2 bg-[#8B5CF6] hover:bg-purple-700 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center gap-2 mx-auto cursor-pointer"
                  >
                    <Camera className="w-4 h-4" /> Ativar Câmera
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Geolocation Button */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] font-bold uppercase text-slate-400 dark:text-slate-500 tracking-wider">
                Geolocalização (Cidade - Estado)
              </label>
              {geolocation && (
                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                  GPS Confirmado
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={fetchGeolocation}
              disabled={isLocating}
              className="w-full text-left text-xs border border-slate-200 dark:border-slate-700/80 rounded-xl px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold flex items-center justify-between transition-all cursor-pointer shadow-sm"
            >
              <div className="flex items-center gap-2 truncate">
                <MapPin className="w-4 h-4 text-[#8B5CF6] shrink-0" />
                <span className="truncate font-bold text-slate-800 dark:text-slate-100">
                  {isLocating
                    ? "Obtendo Cidade e Estado..."
                    : geolocation
                    ? geolocation.address
                    : "Clique para obter localização"}
                </span>
              </div>
              {isLocating ? (
                <RefreshCw className="w-3.5 h-3.5 text-purple-600 animate-spin shrink-0" />
              ) : (
                <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 hover:underline shrink-0">
                  Atualizar
                </span>
              )}
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            {/* Banner de bloqueio rígido de 10 minutos entre marcações */}
            {!suggestedNext.isFinished && punchInterval.status === "blocked" && (
              <div className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/80 px-3.5 py-2.5 rounded-xl font-semibold flex items-start gap-2">
                <Clock className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div>
                  <div className="font-extrabold">
                    Intervalo mínimo de {MIN_PUNCH_INTERVAL_MINUTES} minutos ativo
                  </div>
                  <p className="text-[11px] font-medium mt-0.5">
                    Você registrou <strong>{getPunchTypeLabel(punchInterval.lastRecord?.type)}</strong> às{" "}
                    <strong>{punchInterval.lastTimeFormatted}</strong>. Aguarde{" "}
                    <span className="font-mono font-extrabold">{punchInterval.remainingFormatted}</span>{" "}
                    para realizar uma nova marcação.
                  </p>
                </div>
              </div>
            )}

            {/* Aviso preventivo de ponto próximo (entre 10 e 30 minutos) */}
            {!suggestedNext.isFinished && punchInterval.status === "warning" && (
              <div className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 px-3.5 py-2.5 rounded-xl font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Última marcação ({getPunchTypeLabel(punchInterval.lastRecord?.type)}) registrada às{" "}
                  <strong>{punchInterval.lastTimeFormatted}</strong> (há{" "}
                  <strong>{punchInterval.elapsedMinutes} minutos</strong>). Ao bater o ponto agora,
                  será solicitada sua confirmação de ciência.
                </span>
              </div>
            )}

            {!capturedPhoto &&
              !cameraActive &&
              !suggestedNext.isFinished &&
              punchInterval.status !== "blocked" && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/80 px-3 py-2 rounded-xl font-semibold flex items-center gap-2">
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Ative a câmera e capture sua foto antes de confirmar o registro de ponto.
                  </span>
                </p>
              )}
            <button
              type="button"
              onClick={handleRegisterPonto}
              disabled={
                pontoLoading ||
                suggestedNext.isFinished ||
                punchInterval.status === "blocked"
              }
              className={`w-full font-bold py-3.5 rounded-xl text-xs transition shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed ${
                !capturedPhoto && !cameraActive && !suggestedNext.isFinished
                  ? "bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/15"
                  : "bg-[#8B5CF6] hover:bg-purple-700 text-white shadow-purple-500/10"
              }`}
            >
              {pontoLoading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" /> Validando Foto e Registrando...
                </>
              ) : suggestedNext.isFinished ? (
                <>
                  <CheckCircle className="w-4 h-4 text-emerald-400" /> Expediente do Dia Concluído
                </>
              ) : punchInterval.status === "blocked" ? (
                <>
                  <Clock className="w-4 h-4" /> Aguarde {punchInterval.remainingFormatted} para bater novo ponto
                </>
              ) : !capturedPhoto && !cameraActive ? (
                <>
                  <Camera className="w-4 h-4" /> Confirmar e Registrar Ponto (Foto Obrigatória)
                </>
              ) : cameraActive && !capturedPhoto ? (
                <>
                  <Camera className="w-4 h-4" /> Capturar Foto Ao Vivo e Registrar Ponto
                </>
              ) : (
                <>
                  <UserCheck className="w-4 h-4" /> Confirmar e Registrar Ponto com Foto
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Info & History Column */}
        <div className="lg:col-span-6 space-y-6">
          {/* Workload & Hour Bank Box */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                Jornada de Trabalho & Banco de Horas
              </h4>
              <span className="text-[10px] font-mono text-slate-400">
                Meta: 08h00 / dia
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {/* Total Worked Today */}
              <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700/80 p-3.5 rounded-xl">
                <span className="text-[10px] text-slate-400 dark:text-slate-500 font-bold uppercase block mb-0.5">
                  Trabalhado Hoje
                </span>
                <span className="text-xl font-black font-mono text-slate-800 dark:text-slate-100">
                  {dailyWork.formattedTotal}
                </span>
                <div className="mt-1 text-[9px] text-slate-400 dark:text-slate-500 flex items-center justify-between">
                  <span>Manhã: {Math.floor(dailyWork.morningMinutes / 60)}h{dailyWork.morningMinutes % 60}m</span>
                  <span>Tarde: {Math.floor(dailyWork.afternoonMinutes / 60)}h{dailyWork.afternoonMinutes % 60}m</span>
                </div>
              </div>

              {/* Saldo do Dia */}
              <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700/80 p-3.5 rounded-xl">
                <span className="text-[10px] text-slate-400 dark:text-slate-500 font-bold uppercase block mb-0.5">
                  Saldo do Dia
                </span>
                <span
                  className={`text-xl font-black font-mono flex items-center gap-1 ${
                    dailyWork.dailyBalanceMinutes >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {dailyWork.dailyBalanceMinutes >= 0 ? (
                    <TrendingUp className="w-4 h-4 shrink-0" />
                  ) : (
                    <TrendingDown className="w-4 h-4 shrink-0" />
                  )}
                  {dailyWork.formattedDailyBalance}
                </span>
                <span className="mt-1 text-[9px] text-slate-400 dark:text-slate-500 block">
                  {dailyWork.dailyBalanceMinutes >= 0 ? "Horas extras" : "Abaixo da jornada"}
                </span>
              </div>
            </div>

            {/* Total Bank of Hours Banner */}
            <div className="bg-slate-900 text-white p-4 rounded-xl flex items-center justify-between shadow-inner">
              <div>
                <span className="text-[10px] text-slate-400 font-bold uppercase block mb-0.5">
                  Saldo Acumulado do Banco de Horas
                </span>
                <div className="text-2xl font-black font-mono tracking-wide flex items-center gap-2">
                  <span
                    className={
                      bankSummary.totalBalanceHours >= 0
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }
                  >
                    {bankSummary.formattedTotalBalance}
                  </span>
                  <span className="text-xs font-sans text-slate-400 font-normal">
                    ({bankSummary.totalBalanceHours >= 0 ? "Crédito a compensar" : "Débito"})
                  </span>
                </div>
              </div>

              <div className="text-right">
                <span className="text-[10px] text-slate-400 font-bold uppercase block">
                  Expediente Vigente
                </span>
                <span className="text-xs font-bold text-slate-200">
                  Comercial (8h/dia)
                </span>
              </div>
            </div>
          </div>

          {/* History Records Table */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                  Minhas Marcações Recentes
                </h4>
                <p className="text-[10px] text-slate-400 dark:text-slate-500">
                  Clique no registro para visualizar o comprovante oficial
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsExportPdfModalOpen(true)}
                  className="text-xs bg-purple-50 dark:bg-purple-950/60 hover:bg-purple-100 dark:hover:bg-purple-900/70 text-[#7C3AED] dark:text-purple-300 border border-purple-200 dark:border-purple-800 rounded-xl px-3 py-1.5 font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
                  title="Exportar Espelho de Ponto Mensal em PDF para envio à Folha de Pagamento"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Exportar PDF</span>
                </button>

                <select
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as any)}
                  className="text-xs border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 bg-white dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-purple-500/20 transition-all cursor-pointer"
                >
                  <option value="hoje">Hoje</option>
                  <option value="7dias">Últimos 7 dias</option>
                  <option value="este_mes">Este Mês</option>
                  <option value="mes_anterior">Mês Anterior</option>
                  <option value="personalizado">Personalizado</option>
                </select>
              </div>
            </div>

            {dateFilter === "personalizado" && (
              <div className="flex flex-wrap items-center gap-3 pt-2 pb-1 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-100 dark:border-slate-700/60">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <span>De:</span>
                  <input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="text-xs border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-500 font-medium"
                  />
                </div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <span>Até:</span>
                  <input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="text-xs border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-500 font-medium"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {filteredRecords.length === 0 ? (
                <div className="text-center py-8 px-4 bg-slate-50/60 dark:bg-slate-800/30 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700/80 my-2 space-y-1">
                  <Calendar className="w-8 h-8 text-slate-400 dark:text-slate-500 mx-auto opacity-60" />
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Nenhuma marcação encontrada para o período selecionado.
                  </p>
                </div>
              ) : (
                filteredRecords.map((rec) => (
                  <div
                    key={rec.id}
                    onClick={() => {
                      setSelectedRecordForReceipt(rec);
                      setIsReceiptOpen(true);
                    }}
                    className="p-3 bg-slate-50 dark:bg-slate-800/60 hover:bg-purple-50/60 dark:hover:bg-slate-800/90 rounded-2xl border border-slate-100 dark:border-slate-700/80 text-xs flex items-center justify-between gap-3 cursor-pointer transition-all hover:shadow-sm group"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                          rec.type === "entrada"
                            ? "bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                            : rec.type === "almoco_ida"
                            ? "bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-500/20"
                            : rec.type === "almoco_volta"
                            ? "bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border-blue-500/20"
                            : "bg-purple-500/10 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400 border-purple-500/20"
                        }`}
                      >
                        {rec.type === "entrada" ? (
                          <LogIn className="w-4 h-4" />
                        ) : rec.type === "almoco_ida" ? (
                          <Coffee className="w-4 h-4" />
                        ) : rec.type === "almoco_volta" ? (
                          <RotateCcw className="w-4 h-4" />
                        ) : (
                          <LogOut className="w-4 h-4" />
                        )}
                      </div>
                      <div>
                        <div className="font-bold text-slate-800 dark:text-slate-200 uppercase text-[11px] flex items-center gap-1.5 flex-wrap">
                          <span>
                            {rec.type === "entrada"
                              ? "Entrada"
                              : rec.type === "almoco_ida"
                              ? "Início do Intervalo"
                              : rec.type === "almoco_volta"
                              ? "Retorno do Intervalo"
                              : "Saída"}
                          </span>
                          {hasVerifiedCameraPhoto(rec) ? (
                            <span className="inline-flex items-center gap-1 normal-case text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <Camera className="w-2.5 h-2.5" /> Foto verificada
                            </span>
                          ) : isManualTimeRecord(rec) ? (
                            <span className="inline-flex items-center gap-1 normal-case text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                              Inclusão manual
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 normal-case text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                              <VideoOff className="w-2.5 h-2.5" /> Sem foto de câmera
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate max-w-[180px] sm:max-w-[220px]">
                          {typeof rec.location === "string"
                            ? rec.location
                            : rec.location?.address ||
                              (rec.location?.lat
                                ? `Lat: ${rec.location.lat}, Lng: ${rec.location.lng}`
                                : "Localização Padrão")}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      <div className="text-right">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100 text-xs">
                          {new Date(rec.timestamp).toLocaleTimeString("pt-BR", {
                            hour: "2-digit",
                            minute: "2-digit"
                          })}
                        </div>
                        <div className="text-[9px] text-slate-400 dark:text-slate-500">
                          {new Date(rec.timestamp).toLocaleDateString("pt-BR")}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="Visualizar Comprovante"
                          onClick={() => {
                            setSelectedRecordForReceipt(rec);
                            setIsReceiptOpen(true);
                          }}
                          className="p-1 rounded-lg text-slate-400 hover:text-purple-600 dark:hover:text-purple-400 hover:bg-purple-100/50 dark:hover:bg-slate-700 transition-all cursor-pointer"
                        >
                          <FileText className="w-4 h-4" />
                        </button>

                        {canManagePontoFull(currentUser) && (
                          <>
                            <button
                              type="button"
                              title="Editar Registro Manualmente"
                              onClick={() => {
                                setEditingRecordForManual(rec);
                                setIsManualModalOpen(true);
                              }}
                              className="p-1 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-100/50 dark:hover:bg-slate-700 transition-all cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              title="Excluir Registro com Justificativa"
                              onClick={() => handleDeleteRecordWithAudit(rec)}
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-100/50 dark:hover:bg-slate-700 transition-all cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tabela de Histórico do Log de Auditoria de Ponto (Apenas Gestores e Super Admins) */}
      {canManagePontoFull(currentUser) && <PontoAuditTable auditLogs={auditLogs} users={users} />}
        </>
      )}

      {/* Demonstrativo Detalhado de Holerite Modal */}
      <PayslipDetailModal
        payslip={selectedPayslipForModal}
        onClose={() => setSelectedPayslipForModal(null)}
        onDownload={downloadMyPayslipPDF}
        onContest={handleContestMyPayslip}
      />

      {/* Comprovante de Registro de Ponto Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        record={selectedRecordForReceipt}
        currentUser={currentUser}
      />

      {/* Modal de Solicitação de Ajuste de Ponto */}
      <AjustePontoModal
        isOpen={isAjusteModalOpen}
        onClose={() => setIsAjusteModalOpen(false)}
        currentUser={currentUser}
      />

      {/* Modal de Inclusão e Edição Manual com Auditoria */}
      <ManualPontoModal
        isOpen={isManualModalOpen}
        onClose={() => {
          setIsManualModalOpen(false);
          setEditingRecordForManual(null);
        }}
        currentUser={currentUser}
        users={users}
        activeCompanyId={activeCompanyId}
        editingRecord={editingRecordForManual}
        onAddOrUpdateRecord={handleAddOrUpdateManualRecord}
      />

      {/* Modal de Exportação do Espelho de Ponto Mensal em PDF (Folha / DP) */}
      <ExportTimesheetModal
        isOpen={isExportPdfModalOpen}
        onClose={() => setIsExportPdfModalOpen(false)}
        currentUser={currentUser}
        users={users}
        timeRecords={timeRecords}
        activeCompany={activeCompany}
        activeCompanyId={activeCompanyId}
        auditLogs={auditLogs}
        defaultYear={exportDefaultPeriod.year}
        defaultMonth={exportDefaultPeriod.month}
      />

      {/* Modal de Tour Rápido / Guia de Boas-Vindas da Tela de Ponto */}
      <PontoTourModal
        isOpen={isTourOpen}
        onClose={handleCloseTour}
        userName={currentUser.name}
      />

      {/* Modal de Exclusão de Registro de Ponto com Justificativa Legal */}
      <ActionPromptModal
        isOpen={Boolean(deletingRecordTarget)}
        onClose={() => setDeletingRecordTarget(null)}
        onConfirm={handleConfirmDeleteRecord}
        title="Excluir Registro de Ponto"
        description={
          deletingRecordTarget
            ? `A exclusão da marcação das ${new Date(deletingRecordTarget.timestamp).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} removerá o registro da folha e gravará esta ação permanentemente na trilha de auditoria.`
            : ""
        }
        mode="prompt"
        variant="danger"
        confirmLabel="Excluir e Registrar Auditoria"
        inputLabel="Justificativa Legal (Obrigatória)"
        inputPlaceholder="Ex: Marcação duplicada em erro de conexão do terminal..."
        minLength={5}
      />

      {/* Modal de Alerta Visual: Bloqueio por Ausência de Foto Obrigatória */}
      <ConfirmModal
        isOpen={photoAlertModal.isOpen}
        onClose={() => setPhotoAlertModal((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={() => {
          if (photoAlertModal.offerCameraAction) {
            startCamera();
          }
        }}
        title={photoAlertModal.title}
        message={photoAlertModal.message}
        confirmText={photoAlertModal.offerCameraAction ? "Ativar Câmera Agora" : "Entendi"}
        cancelText="Fechar"
        hideCancel={!photoAlertModal.offerCameraAction}
        variant="warning"
      />

      {/* Modal de Confirmação de Ciência para Pontos Batidos Próximos (10 a 30 min) */}
      <Modal
        isOpen={proximityConfirmModal.isOpen}
        onClose={() => {
          setProximityConfirmModal((prev) => ({ ...prev, isOpen: false, pendingPhoto: null }));
          setIsProximityAcknowledged(false);
        }}
        title="Atenção: Marcação Próxima ao Último Ponto"
      >
        <div className="space-y-4">
          <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-extrabold">
                Você já registrou um ponto recentemente!
              </p>
              <p className="leading-relaxed">
                Seu último registro (<strong>{proximityConfirmModal.lastRecordTypeLabel}</strong>) foi feito às{" "}
                <strong>{proximityConfirmModal.lastTimeFormatted}</strong> — há{" "}
                <strong>
                  {proximityConfirmModal.elapsedMinutes}{" "}
                  {proximityConfirmModal.elapsedMinutes === 1 ? "minuto" : "minutos"}
                </strong>{" "}
                atrás (intervalo de alerta até {PROXIMITY_WARNING_MINUTES} minutos).
              </p>
              <p className="leading-relaxed">
                Deseja realmente registrar <strong>{getPunchTypeLabel(pontoType)}</strong> agora?
              </p>
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer select-none hover:border-amber-400 transition">
            <input
              type="checkbox"
              checked={isProximityAcknowledged}
              onChange={(e) => setIsProximityAcknowledged(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#8B5CF6] focus:ring-[#8B5CF6] cursor-pointer"
            />
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 leading-relaxed">
              Estou ciente de que bati o ponto há{" "}
              {proximityConfirmModal.elapsedMinutes}{" "}
              {proximityConfirmModal.elapsedMinutes === 1 ? "minuto" : "minutos"} atrás e confirmo o registro desta nova marcação.
            </span>
          </label>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setProximityConfirmModal((prev) => ({
                  ...prev,
                  isOpen: false,
                  pendingPhoto: null
                }));
                setIsProximityAcknowledged(false);
              }}
              className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!isProximityAcknowledged || pontoLoading}
              onClick={handleConfirmProximityPonto}
              className="px-5 py-2 bg-[#8B5CF6] hover:bg-purple-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle className="w-3.5 h-3.5" />
              <span>Confirmar e Registrar Ponto</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Toast de Feedback de Auditoria */}
      {auditFeedbackToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-emerald-600 text-white px-4 py-3 rounded-2xl shadow-xl border border-emerald-500 flex items-center gap-2.5 text-xs font-bold">
          <CheckCircle className="w-4 h-4 shrink-0" />
          <span>{auditFeedbackToast}</span>
        </div>
      )}
    </motion.div>
  );
};
