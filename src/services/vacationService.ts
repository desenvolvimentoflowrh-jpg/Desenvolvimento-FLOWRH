import { supabase, isSupabaseConfigured } from "./supabase";
import { apiFetch } from "./apiClient";
import { dataService } from "./dataService";

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === "string" ? data.error : `Erro na requisição (${res.status})`);
  }
  return data as T;
}
import {
  VacationPeriod,
  VacationRequest,
  LicenseRequest,
  VacationBalance,
  CalendarEvent,
  OverlappingValidationResult,
  ESocialEventData,
  UserProfile,
  TimeRecord
} from "../types";
import {
  calcularPeriodosAquisitivos,
  calcularSaldoFerias,
  validarRegrasCLTFerias,
  somarDiasDataISO
} from "../utils/vacationCalculations";
import { getFeriadosNacionais } from "../utils/brazilianHolidays";

export const vacationService = {
  /**
   * Retorna os períodos aquisitivos do colaborador
   */
  async getVacationPeriods(user: UserProfile): Promise<VacationPeriod[]> {
    const requests = await this.getMyVacationRequests(user.id);

    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from("vacation_periods")
          .select("*")
          .eq("user_id", user.id)
          .order("aquisitivo_inicio", { ascending: true });

        if (!error && data && data.length > 0) {
          return data as VacationPeriod[];
        }
      } catch (err) {
        console.warn("Supabase fetch vacation_periods fallback to local calculation:", err);
      }
    }

    return calcularPeriodosAquisitivos(user.hire_date, user.id, user.company_id, requests);
  },

  /**
   * Retorna o saldo consolidado de férias
   */
  async getVacationBalance(user: UserProfile): Promise<VacationBalance> {
    const requests = await this.getMyVacationRequests(user.id);

    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from("vacation_balances")
          .select("*")
          .eq("user_id", user.id)
          .maybeSingle();

        if (!error && data) {
          return data as VacationBalance;
        }
      } catch (err) {
        console.warn("Supabase fetch vacation_balance fallback to local calculation:", err);
      }
    }

    return calcularSaldoFerias(user.hire_date, user.id, user.company_id, requests);
  },

  /**
   * Retorna solicitações de férias do usuário logado
   */
  async getMyVacationRequests(_userId: string): Promise<VacationRequest[]> {
    const res = await apiJson<{ requests: VacationRequest[] }>("/api/ferias/minhas");
    return res.requests || [];
  },

  /**
   * Retorna solicitações de férias de toda a equipe (para gestores e RH)
   */
  async getTeamVacationRequests(_companyId: string): Promise<VacationRequest[]> {
    const res = await apiJson<{ requests: VacationRequest[] }>("/api/ferias/equipe");
    return res.requests || [];
  },

  /**
   * Envia uma nova solicitação de férias
   */
  async createVacationRequest(
    user: UserProfile,
    dados: {
      data_inicio: string;
      data_fim: string;
      dias_solicitados: number;
      abono_pecuniario: boolean;
      dias_abono: number;
      adiantamento_decimo_terceiro: boolean;
      observacao?: string;
    }
  ): Promise<VacationRequest> {
    const params = dataService.getVacationParameters();
    const balance = await this.getVacationBalance(user);

    // Validação CLT
    const cltValidation = validarRegrasCLTFerias(
      dados.data_inicio,
      dados.dias_solicitados,
      dados.abono_pecuniario,
      dados.dias_abono,
      balance.dias_disponiveis,
      params
    );

    if (!cltValidation.isValid) {
      throw new Error(cltValidation.erros.join(" "));
    }

    const res = await apiJson<{ request: VacationRequest }>("/api/ferias/solicitar", {
      method: "POST",
      body: JSON.stringify(dados)
    });
    return res.request;
  },

  /**
   * Aprovação de solicitação de férias por gestor/RH
   */
  async approveVacationRequest(
    requestId: string,
    _manager: UserProfile
  ): Promise<VacationRequest> {
    const res = await apiJson<{ request: VacationRequest }>(`/api/ferias/${requestId}/aprovar`, {
      method: "PUT"
    });
    return res.request;
  },

  /**
   * Rejeição de solicitação de férias
   */
  async rejectVacationRequest(
    requestId: string,
    motivo: string,
    _manager: UserProfile
  ): Promise<VacationRequest> {
    if (!motivo || motivo.trim().length < 5) {
      throw new Error("O motivo da recusa é obrigatório e deve ter no mínimo 5 caracteres.");
    }

    const res = await apiJson<{ request: VacationRequest }>(`/api/ferias/${requestId}/rejeitar`, {
      method: "PUT",
      body: JSON.stringify({ motivo_rejeicao: motivo })
    });
    return res.request;
  },

  /**
   * Cancelamento de solicitação pelo colaborador
   */
  async cancelVacationRequest(requestId: string, _userId: string): Promise<VacationRequest> {
    const res = await apiJson<{ request: VacationRequest }>(`/api/ferias/${requestId}/cancelar`, {
      method: "PUT"
    });
    return res.request;
  },

  /**
   * Retorna solicitações de licenças do usuário
   */
  async getMyLicenseRequests(_userId: string): Promise<LicenseRequest[]> {
    const res = await apiJson<{ licenses: LicenseRequest[] }>("/api/licencas/minhas");
    return res.licenses || [];
  },

  /**
   * Retorna solicitações de licenças da equipe
   */
  async getTeamLicenseRequests(_companyId: string): Promise<LicenseRequest[]> {
    const res = await apiJson<{ licenses: LicenseRequest[] }>("/api/licencas/equipe");
    return res.licenses || [];
  },

  /**
   * Envia uma nova solicitação de licença/atestado médico
   */
  async createLicenseRequest(
    _user: UserProfile,
    dados: Omit<LicenseRequest, "id" | "user_id" | "company_id" | "status" | "created_at">
  ): Promise<LicenseRequest> {
    const res = await apiJson<{ license: LicenseRequest }>("/api/licencas/solicitar", {
      method: "POST",
      body: JSON.stringify(dados)
    });
    return res.license;
  },

  /**
   * Aprovação de licença
   */
  async approveLicenseRequest(
    licenseId: string,
    _manager: UserProfile
  ): Promise<LicenseRequest> {
    const res = await apiJson<{ license: LicenseRequest }>(`/api/licencas/${licenseId}/aprovar`, {
      method: "PUT"
    });
    return res.license;
  },

  /**
   * Rejeição de licença
   */
  async rejectLicenseRequest(
    licenseId: string,
    motivo: string,
    _manager: UserProfile
  ): Promise<LicenseRequest> {
    if (!motivo || motivo.trim().length < 5) {
      throw new Error("O motivo da recusa é obrigatório.");
    }

    const res = await apiJson<{ license: LicenseRequest }>(`/api/licencas/${licenseId}/rejeitar`, {
      method: "PUT",
      body: JSON.stringify({ motivo_rejeicao: motivo })
    });
    return res.license;
  },

  /**
   * Upload de atestados e documentos médicos no Supabase Storage (respeitando RLS por pasta user_id)
   */
  async uploadLicenseDocument(file: File, userId?: string): Promise<{ url: string; name: string }> {
    const safeName = `${Date.now()}_${file.name.replace(/\s+/g, "_")}`;

    if (isSupabaseConfigured && supabase) {
      try {
        let ownerId = userId;
        if (!ownerId) {
          const { data: authData } = await supabase.auth.getUser();
          ownerId = authData.user?.id;
        }
        const storagePath = ownerId ? `${ownerId}/${safeName}` : safeName;

        const { data, error } = await supabase.storage
          .from("licencas-docs")
          .upload(storagePath, file, {
            cacheControl: "3600",
            upsert: false
          });

        if (!error && data) {
          const { data: signedData } = await supabase.storage
            .from("licencas-docs")
            .createSignedUrl(data.path, 60 * 60 * 24 * 7);

          return {
            url: signedData?.signedUrl || `licencas-docs/${data.path}`,
            name: file.name
          };
        }
      } catch (err) {
        console.warn("Storage upload fallback to data URI:", err);
      }
    }

    // Fallback data URL para ambiente local ou offline
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve({
          url: (reader.result as string) || "",
          name: file.name
        });
      };
      reader.readAsDataURL(file);
    });
  },

  /**
   * Validação de sobreposição entre solicitações, registros de ponto e feriados
   */
  validateOverlaps(
    inicioStr: string,
    fimStr: string,
    userId: string,
    existingVacations: VacationRequest[] = [],
    existingLicenses: LicenseRequest[] = [],
    existingTimeRecords: TimeRecord[] = []
  ): OverlappingValidationResult {
    const conflicts: OverlappingValidationResult["conflicts"] = [];

    // 1. Checar sobreposição com outras férias aprovadas ou pendentes
    existingVacations.forEach((v) => {
      if (v.user_id === userId && (v.status === "aprovada" || v.status === "pendente")) {
        if (!(fimStr < v.data_inicio || inicioStr > v.data_fim)) {
          conflicts.push({
            type: "ferias",
            message: `Conflito com outra solicitação de férias (${v.data_inicio} até ${v.data_fim}) em status ${v.status}.`,
            details: v
          });
        }
      }
    });

    // 2. Checar sobreposição com licenças aprovadas ou pendentes
    existingLicenses.forEach((l) => {
      if (l.user_id === userId && (l.status === "aprovada" || l.status === "pendente")) {
        if (!(fimStr < l.data_inicio || inicioStr > l.data_fim)) {
          conflicts.push({
            type: "licenca",
            message: `Conflito com licença registrada (${l.tipo}) no período de ${l.data_inicio} a ${l.data_fim}.`,
            details: l
          });
        }
      }
    });

    // 3. Checar sobreposição com pontos já batidos no passado
    existingTimeRecords.forEach((tr) => {
      const recordDate = tr.timestamp ? tr.timestamp.substring(0, 10) : "";
      if (tr.user_id === userId && recordDate >= inicioStr && recordDate <= fimStr) {
        conflicts.push({
          type: "ponto",
          message: `Há registro de ponto realizado no dia ${recordDate}.`,
          details: tr
        });
      }
    });

    return {
      hasOverlap: conflicts.length > 0,
      conflicts,
      warningMessage: conflicts.length > 0 ? conflicts[0].message : undefined
    };
  },

  /**
   * Retorna todos os eventos para o Calendário Unificado
   */
  async getUnifiedCalendarEvents(
    companyId: string,
    ano: number = new Date().getFullYear()
  ): Promise<CalendarEvent[]> {
    const feriados = getFeriadosNacionais(ano);
    const ferias = await this.getTeamVacationRequests(companyId);
    const licencas = await this.getTeamLicenseRequests(companyId);

    const events: CalendarEvent[] = [];

    // Feriados
    feriados.forEach((f) => {
      events.push({
        id: `feriado-${f.date}`,
        title: `🇧🇷 ${f.name}`,
        start: f.date,
        end: f.date,
        type: "feriado",
        details: f,
        color: f.type === "facultativo" ? "#94A3B8" : "#0D9488"
      });
    });

    // Férias aprovadas
    ferias
      .filter((v) => v.status === "aprovada")
      .forEach((v) => {
        events.push({
          id: `ferias-${v.id}`,
          title: `🌴 Férias: ${v.user_name || "Colaborador"}`,
          start: v.data_inicio,
          end: v.data_fim,
          type: "ferias",
          status: v.status,
          user_id: v.user_id,
          user_name: v.user_name,
          user_avatar: v.user_avatar,
          department: v.user_department,
          details: v,
          color: "#0043FF"
        });
      });

    // Licenças aprovadas
    licencas
      .filter((l) => l.status === "aprovada")
      .forEach((l) => {
        const icon = l.tipo === "medica" ? "🏥" : l.tipo === "maternidade" ? "👶" : "📋";
        events.push({
          id: `licenca-${l.id}`,
          title: `${icon} Licença ${l.tipo.toUpperCase()}: ${l.user_name || "Colaborador"}`,
          start: l.data_inicio,
          end: l.data_fim,
          type: "licenca",
          status: l.status,
          user_id: l.user_id,
          user_name: l.user_name,
          user_avatar: l.user_avatar,
          department: l.user_department,
          details: l,
          color: "#D97706"
        });
      });

    return events;
  },

  /**
   * Gerador de XML de Evento eSocial (S-2230 / S-2299) para conformidade legal
   */
  generateESocialXML(
    request: VacationRequest | LicenseRequest,
    companyCnpj: string = "12.345.678/0001-90"
  ): ESocialEventData {
    const isFerias = "dias_solicitados" in request;
    const tipoEvento = isFerias ? "S-2230" : "S-2230";
    const motivo = isFerias ? "15 - Férias" : `Licença ${request.tipo}`;
    const dataTermino = isFerias ? request.data_fim : request.data_fim;

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtAfastTemp/v_S_01_02_00">
  <evtAfastTemp id="ID1${companyCnpj.replace(/\D/g, "")}${Date.now()}">
    <ideEvento>
      <indRetif>1</indRetif>
      <tpAmb>1</tpAmb>
      <procEmi>1</procEmi>
      <verProc>FlowRH_v2.5</verProc>
    </ideEvento>
    <ideEmpregador>
      <tpInsc>1</tpInsc>
      <nrInsc>${companyCnpj.replace(/\D/g, "")}</nrInsc>
    </ideEmpregador>
    <ideTrabalhador>
      <cpfTrab>${request.user_id}</cpfTrab>
      <nmTrab>${request.user_name || "Colaborador Flow"}</nmTrab>
    </ideTrabalhador>
    <infoAfastamento>
      <iniAfastamento>
        <dtIniAfast>${request.data_inicio}</dtIniAfast>
        <codMotAfast>${isFerias ? "15" : "01"}</codMotAfast>
        <infoMesmoMtv>N</infoMesmoMtv>
      </iniAfastamento>
      <fimAfastamento>
        <dtTermAfast>${dataTermino}</dtTermAfast>
      </fimAfastamento>
    </infoAfastamento>
  </evtAfastTemp>
</eSocial>`;

    return {
      id: `esoc-${request.id}`,
      tipoEvento,
      descricao: `Afastamento Temporário (${motivo})`,
      colaboradorCpf: request.user_id,
      colaboradorNome: request.user_name || "Colaborador",
      dataInicio: request.data_inicio,
      dataTermino: dataTermino,
      motivoAfastamento: motivo,
      xmlPayload: xml,
      status: "gerado",
      criadoEm: new Date().toISOString()
    };
  }
};
