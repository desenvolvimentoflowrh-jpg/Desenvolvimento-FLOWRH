import { TimeRecord } from "../types";

export type PunchType = "entrada" | "almoco_ida" | "almoco_volta" | "saida";

export interface DayWorkSummary {
  morningMinutes: number;
  afternoonMinutes: number;
  totalMinutes: number;
  formattedTotal: string;
  dailyBalanceMinutes: number;
  formattedDailyBalance: string;
}

export interface BankOfHoursSummary {
  totalBalanceMinutes: number;
  totalBalanceHours: number;
  formattedTotalBalance: string;
}

export const MIN_PUNCH_INTERVAL_MINUTES = 10;
export const PROXIMITY_WARNING_MINUTES = 30;

export function getPunchTypeLabel(type?: string): string {
  switch (type) {
    case "entrada":
      return "Entrada";
    case "almoco_ida":
      return "Início do Intervalo";
    case "almoco_volta":
      return "Retorno do Intervalo";
    case "saida":
      return "Saída";
    default:
      return "Ponto";
  }
}

export interface PunchIntervalEvaluation {
  status: "ok" | "blocked" | "warning";
  elapsedMinutes: number;
  remainingSeconds: number;
  remainingFormatted: string;
  lastRecord?: TimeRecord;
  lastTimeFormatted?: string;
}

export function evaluatePunchInterval(
  records: TimeRecord[],
  userId: string,
  now = new Date()
): PunchIntervalEvaluation {
  const nowMs = now.getTime();
  const userRecords = records
    .filter((r) => r.user_id === userId && r.timestamp)
    .map((r) => ({ record: r, ts: new Date(r.timestamp).getTime() }))
    .filter((item) => Number.isFinite(item.ts) && item.ts <= nowMs + 60_000)
    .sort((a, b) => b.ts - a.ts);

  if (userRecords.length === 0) {
    return {
      status: "ok",
      elapsedMinutes: Infinity,
      remainingSeconds: 0,
      remainingFormatted: "00m 00s"
    };
  }

  const latest = userRecords[0];
  const elapsedMs = Math.max(0, nowMs - latest.ts);
  const elapsedMinutes = Math.floor(elapsedMs / 60_000);
  const minIntervalMs = MIN_PUNCH_INTERVAL_MINUTES * 60_000;
  const warningWindowMs = PROXIMITY_WARNING_MINUTES * 60_000;
  const lastTimeFormatted = new Date(latest.ts).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit"
  });

  if (elapsedMs < minIntervalMs) {
    const remainingSeconds = Math.max(1, Math.ceil((minIntervalMs - elapsedMs) / 1000));
    const remMin = Math.floor(remainingSeconds / 60);
    const remSec = remainingSeconds % 60;
    return {
      status: "blocked",
      elapsedMinutes,
      remainingSeconds,
      remainingFormatted: `${String(remMin).padStart(2, "0")}m ${String(remSec).padStart(2, "0")}s`,
      lastRecord: latest.record,
      lastTimeFormatted
    };
  }

  if (elapsedMs < warningWindowMs) {
    return {
      status: "warning",
      elapsedMinutes,
      remainingSeconds: 0,
      remainingFormatted: "00m 00s",
      lastRecord: latest.record,
      lastTimeFormatted
    };
  }

  return {
    status: "ok",
    elapsedMinutes,
    remainingSeconds: 0,
    remainingFormatted: "00m 00s",
    lastRecord: latest.record,
    lastTimeFormatted
  };
}

export function getTodayRecords(records: TimeRecord[], userId: string, targetDate = new Date()): TimeRecord[] {
  const targetDateStr = targetDate.toDateString();
  return records
    .filter((r) => r.user_id === userId && new Date(r.timestamp).toDateString() === targetDateStr)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export function getNextSuggestedPunch(todayRecords: TimeRecord[]): {
  type: PunchType | "concluido";
  label: string;
  isFinished: boolean;
  stepIndex: number;
} {
  const count = todayRecords.length;

  if (count === 0) {
    return { type: "entrada", label: "Entrada", isFinished: false, stepIndex: 0 };
  }
  if (count === 1) {
    return { type: "almoco_ida", label: "Início do Intervalo", isFinished: false, stepIndex: 1 };
  }
  if (count === 2) {
    return { type: "almoco_volta", label: "Retorno do Intervalo", isFinished: false, stepIndex: 2 };
  }
  if (count === 3) {
    return { type: "saida", label: "Saída", isFinished: false, stepIndex: 3 };
  }
  return { type: "concluido", label: "Expediente Concluído", isFinished: true, stepIndex: 4 };
}

export function isPunchStepAllowed(
  targetType: PunchType,
  todayRecords: TimeRecord[]
): { allowed: boolean; reason?: string } {
  const existingTypes = new Set(todayRecords.map((r) => r.type));

  if (existingTypes.has(targetType)) {
    const label =
      targetType === "entrada"
        ? "a Entrada"
        : targetType === "almoco_ida"
        ? "o Início do Intervalo"
        : targetType === "almoco_volta"
        ? "o Retorno do Intervalo"
        : "a Saída";
    return {
      allowed: false,
      reason: `Você já registrou ${label} no dia de hoje.`
    };
  }

  if (targetType === "almoco_ida" && !existingTypes.has("entrada")) {
    return { allowed: false, reason: "É necessário registrar a Entrada antes de iniciar o intervalo." };
  }

  if (targetType === "almoco_volta") {
    if (!existingTypes.has("entrada")) {
      return { allowed: false, reason: "É necessário registrar a Entrada primeiro." };
    }
    if (!existingTypes.has("almoco_ida")) {
      return { allowed: false, reason: "É necessário registrar o Início do Intervalo antes de registrar o retorno." };
    }
  }

  if (targetType === "saida") {
    if (!existingTypes.has("entrada")) {
      return { allowed: false, reason: "É necessário registrar a Entrada primeiro." };
    }
    if (!existingTypes.has("almoco_ida")) {
      return { allowed: false, reason: "É necessário registrar o Início do Intervalo antes do encerramento." };
    }
    if (!existingTypes.has("almoco_volta")) {
      return { allowed: false, reason: "É necessário registrar o Retorno do Intervalo antes da Saída." };
    }
  }

  return { allowed: true };
}

export function calculateDailyWork(
  todayRecords: TimeRecord[],
  now = new Date(),
  expectedDailyMinutes = 480
): DayWorkSummary {
  const sorted = [...todayRecords].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  const entradaRec = sorted.find((r) => r.type === "entrada");
  const almocoIdaRec = sorted.find((r) => r.type === "almoco_ida");
  const almocoVoltaRec = sorted.find((r) => r.type === "almoco_volta");
  const saidaRec = sorted.find((r) => r.type === "saida");

  let morningMinutes = 0;
  if (entradaRec && almocoIdaRec) {
    morningMinutes = Math.max(
      0,
      Math.floor((new Date(almocoIdaRec.timestamp).getTime() - new Date(entradaRec.timestamp).getTime()) / 60000)
    );
  } else if (entradaRec && !almocoIdaRec && !saidaRec) {
    morningMinutes = Math.max(
      0,
      Math.floor((now.getTime() - new Date(entradaRec.timestamp).getTime()) / 60000)
    );
  }

  let afternoonMinutes = 0;
  if (almocoVoltaRec && saidaRec) {
    afternoonMinutes = Math.max(
      0,
      Math.floor((new Date(saidaRec.timestamp).getTime() - new Date(almocoVoltaRec.timestamp).getTime()) / 60000)
    );
  } else if (almocoVoltaRec && !saidaRec) {
    afternoonMinutes = Math.max(
      0,
      Math.floor((now.getTime() - new Date(almocoVoltaRec.timestamp).getTime()) / 60000)
    );
  }

  const totalMinutes = morningMinutes + afternoonMinutes;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const formattedTotal = `${String(hours).padStart(2, "0")}h ${String(mins).padStart(2, "0")}m`;

  const dailyBalanceMinutes = totalMinutes - expectedDailyMinutes;
  const balAbs = Math.abs(dailyBalanceMinutes);
  const balHours = Math.floor(balAbs / 60);
  const balMins = balAbs % 60;
  const sign = dailyBalanceMinutes >= 0 ? "+" : "-";
  const formattedDailyBalance = `${sign}${String(balHours).padStart(2, "0")}h ${String(balMins).padStart(2, "0")}m`;

  return {
    morningMinutes,
    afternoonMinutes,
    totalMinutes,
    formattedTotal,
    dailyBalanceMinutes,
    formattedDailyBalance
  };
}

export function calculateBankOfHours(
  allRecords: TimeRecord[],
  userId: string,
  initialUserPointsBalance = 0,
  now = new Date(),
  expectedDailyMinutes = 480
): BankOfHoursSummary {
  const userRecords = allRecords.filter((r) => r.user_id === userId);

  const dateMap: Record<string, TimeRecord[]> = {};
  userRecords.forEach((r) => {
    const dStr = new Date(r.timestamp).toDateString();
    if (!dateMap[dStr]) dateMap[dStr] = [];
    dateMap[dStr].push(r);
  });

  const todayStr = now.toDateString();
  let accumulatedMinutes = 0;

  Object.entries(dateMap).forEach(([dStr, recs]) => {
    const isToday = dStr === todayStr;
    const workSummary = calculateDailyWork(recs, now, expectedDailyMinutes);

    if (isToday) {
      accumulatedMinutes += workSummary.dailyBalanceMinutes;
    } else {
      if (recs.length >= 2) {
        accumulatedMinutes += workSummary.dailyBalanceMinutes;
      }
    }
  });

  const hoursFromRecords = accumulatedMinutes / 60;
  const totalBalanceHours = initialUserPointsBalance + hoursFromRecords;

  const sign = totalBalanceHours >= 0 ? "+" : "";
  const formattedTotalBalance = `${sign}${totalBalanceHours.toFixed(1)}h`;

  return {
    totalBalanceMinutes: Math.round(totalBalanceHours * 60),
    totalBalanceHours,
    formattedTotalBalance
  };
}

export interface PontoAlertInfo {
  hasAlert: boolean;
  missingInterval: boolean;
  missingSaida: boolean;
  missingEntrada: boolean;
  title: string;
  message: string;
  shortBadge: string;
  severity: "warning" | "danger" | "info";
  stepDescription: string;
}

export function getPontoPendingAlert(
  records: TimeRecord[] = [],
  userId: string,
  targetDate = new Date()
): PontoAlertInfo {
  const today = getTodayRecords(records, userId, targetDate);
  const hasEntrada = today.some((r) => r.type === "entrada");
  const hasAlmocoIda = today.some((r) => r.type === "almoco_ida");
  const hasAlmocoVolta = today.some((r) => r.type === "almoco_volta");
  const hasSaida = today.some((r) => r.type === "saida");

  const missingInterval = !hasAlmocoIda || !hasAlmocoVolta;
  const missingSaida = !hasSaida;
  const missingEntrada = !hasEntrada;

  // 1. Todas as 4 marcações do dia concluídas -> Expediente finalizado
  if (hasEntrada && hasAlmocoIda && hasAlmocoVolta && hasSaida) {
    return {
      hasAlert: false,
      missingInterval: false,
      missingSaida: false,
      missingEntrada: false,
      title: "Jornada Concluída",
      message: "Todas as marcações do dia (entrada, intervalo e saída) foram realizadas.",
      shortBadge: "OK",
      severity: "info",
      stepDescription: "Expediente completo"
    };
  }

  const dayOfWeek = targetDate.getDay(); // 0 = Domingo, 6 = Sábado
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const currentHour = targetDate.getHours();
  const currentMinute = targetDate.getMinutes();
  const currentTotalMinutes = currentHour * 60 + currentMinute;

  // Nos fins de semana, a menos que o colaborador já tenha iniciado uma jornada, não há pendência
  if (isWeekend && !hasEntrada) {
    return {
      hasAlert: false,
      missingInterval: false,
      missingSaida: false,
      missingEntrada: false,
      title: "Fim de Semana",
      message: "Dia de descanso semanal remunerado.",
      shortBadge: "Folga",
      severity: "info",
      stepDescription: "Fim de semana"
    };
  }

  // 2. Colaborador ainda não registrou entrada hoje:
  if (!hasEntrada) {
    // Antes das 08:00 (madrugada ou início do dia): expediente ainda não começou, não alerta
    if (currentTotalMinutes < 8 * 60) {
      return {
        hasAlert: false,
        missingInterval: false,
        missingSaida: false,
        missingEntrada: true,
        title: "Aguardando Início do Expediente",
        message: "O expediente se inicia a partir das 08:00.",
        shortBadge: "Aguardando",
        severity: "info",
        stepDescription: "Início às 08:00"
      };
    }

    // A partir das 08:00: alerta válido de entrada pendente
    const isLate = currentTotalMinutes >= 9 * 60 + 15;
    return {
      hasAlert: true,
      missingInterval: true,
      missingSaida: true,
      missingEntrada: true,
      title: isLate ? "Entrada em Atraso" : "Lembrete de Entrada",
      message: isLate
        ? "Atenção: Seu horário padrão de entrada já passou e nenhum registro foi realizado hoje."
        : "Horário de início de expediente. Não se esqueça de registrar sua entrada.",
      shortBadge: "Entrada",
      severity: isLate ? "danger" : "warning",
      stepDescription: "Registrar Entrada"
    };
  }

  // 3. Colaborador já registrou entrada:
  const entradaRec = today.find((r) => r.type === "entrada");
  const entradaTime = entradaRec ? new Date(entradaRec.timestamp) : targetDate;
  const minutesSinceEntrada = Math.max(0, Math.floor((targetDate.getTime() - entradaTime.getTime()) / 60000));

  // 3a. Não registrou intervalo de almoço ainda:
  if (!hasAlmocoIda) {
    if (hasSaida) {
      return {
        hasAlert: true,
        missingInterval: true,
        missingSaida: false,
        missingEntrada: false,
        title: "Intervalo Não Registrado",
        message: "Atenção: A saída foi registrada, mas o intervalo de refeição não foi apontado hoje.",
        shortBadge: "Intervalo",
        severity: "warning",
        stepDescription: "Intervalo não registrado"
      };
    }

    // Só alerta sobre o almoço se estiver no horário de almoço (a partir das 11:45 ou após 4h de trabalho)
    const isLunchTime = currentTotalMinutes >= 11 * 60 + 45 || minutesSinceEntrada >= 240;
    if (isLunchTime) {
      return {
        hasAlert: true,
        missingInterval: true,
        missingSaida: true,
        missingEntrada: false,
        title: "Horário de Almoço",
        message: "Está no horário de realizar seu intervalo intrajornada. Lembre-se de registrar a ida ao almoço.",
        shortBadge: "Almoço",
        severity: currentTotalMinutes >= 14 * 60 ? "danger" : "warning",
        stepDescription: "Registrar Ida ao Almoço"
      };
    }

    // Antes das 11:45 e menos de 4h: turno da manhã normal em andamento, sem alerta
    return {
      hasAlert: false,
      missingInterval: true,
      missingSaida: true,
      missingEntrada: false,
      title: "Expediente em Andamento",
      message: "Entrada registrada às " + entradaTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ".",
      shortBadge: "Trabalhando",
      severity: "info",
      stepDescription: "Turno da manhã"
    };
  }

  // 3b. Bateu ida para o almoço, mas ainda não bateu o retorno:
  if (hasAlmocoIda && !hasAlmocoVolta) {
    const almocoIdaRec = today.find((r) => r.type === "almoco_ida");
    const almocoIdaTime = almocoIdaRec ? new Date(almocoIdaRec.timestamp) : targetDate;
    const minutesInLunch = Math.max(0, Math.floor((targetDate.getTime() - almocoIdaTime.getTime()) / 60000));

    // Alerta retorno se passou de 50 minutos de intervalo ou se passou das 13:00
    const shouldAlertReturn = minutesInLunch >= 50 || currentTotalMinutes >= 13 * 60;
    return {
      hasAlert: shouldAlertReturn,
      missingInterval: true,
      missingSaida: true,
      missingEntrada: false,
      title: minutesInLunch >= 65 ? "Retorno do Almoço em Atraso" : "Lembrete de Retorno do Almoço",
      message: minutesInLunch >= 65
        ? `Você está em intervalo há ${minutesInLunch} minutos. Não se esqueça de registrar o retorno.`
        : "Seu intervalo de almoço está próximo de completar 1 hora. Lembre-se de registrar o retorno.",
      shortBadge: "Retorno",
      severity: minutesInLunch >= 75 ? "danger" : "warning",
      stepDescription: "Registrar Retorno do Almoço"
    };
  }

  // 3c. Concluiu intervalo (ida e volta), mas ainda não bateu a saída:
  if (hasAlmocoIda && hasAlmocoVolta && !hasSaida) {
    const workMinutesSoFar = calculateDailyWork(today, targetDate).totalMinutes;
    // Só alerta saída se for final de expediente (a partir das 17:00 ou após 7h45 de trabalho)
    const isExitTime = currentTotalMinutes >= 17 * 60 || workMinutesSoFar >= 465;

    if (isExitTime) {
      const isOvertime = currentTotalMinutes >= 18 * 60 + 30 || workMinutesSoFar >= 540;
      return {
        hasAlert: true,
        missingInterval: false,
        missingSaida: true,
        missingEntrada: false,
        title: isOvertime ? "Saída Pendente (Hora Extra)" : "Horário de Saída",
        message: isOvertime
          ? "Atenção: Sua jornada padrão diária foi concluída. Registre a saída para finalizar o espelho de ponto."
          : "Fim do expediente se aproximando. Não se esqueça de registrar sua saída ao encerrar a jornada.",
        shortBadge: "Saída",
        severity: isOvertime ? "danger" : "warning",
        stepDescription: "Registrar Saída"
      };
    }

    // Antes das 17h: turno da tarde em andamento, sem alerta
    return {
      hasAlert: false,
      missingInterval: false,
      missingSaida: true,
      missingEntrada: false,
      title: "Expediente em Andamento",
      message: "Retorno do almoço registrado. Turno da tarde em andamento.",
      shortBadge: "Trabalhando",
      severity: "info",
      stepDescription: "Turno da tarde"
    };
  }

  return {
    hasAlert: false,
    missingInterval: false,
    missingSaida: false,
    missingEntrada: false,
    title: "Situação Regular",
    message: "Nenhuma pendência de ponto detectada para o horário atual.",
    shortBadge: "OK",
    severity: "info",
    stepDescription: "Regular"
  };
}
