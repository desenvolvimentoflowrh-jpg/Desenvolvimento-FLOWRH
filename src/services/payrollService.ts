import { apiFetch } from "./apiClient";
import {
  PayrollPeriod,
  Payslip,
  PayrollEarningRule,
  PayrollCompanySettings
} from "../types";
import { PayrollPreEmissionReport } from "../utils/payrollValidation";

const LEGACY_LOCAL_KEYS = [
  "flow_payroll_periods_v1",
  "flow_payroll_payslips_v1",
  "flow_payroll_rules_v1",
  "flow_payroll_settings_v1"
];

export class PayrollValidationBlockedError extends Error {
  code: string;
  validation?: PayrollPreEmissionReport;

  constructor(message: string, validation?: PayrollPreEmissionReport, code = "PAYROLL_VALIDATION_FAILED") {
    super(message);
    this.name = "PayrollValidationBlockedError";
    this.code = code;
    this.validation = validation;
  }
}

async function parseApiJson<T>(res: Response, fallbackMessage: string): Promise<T> {
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (payload?.code === "PAYROLL_VALIDATION_FAILED") {
      throw new PayrollValidationBlockedError(
        payload?.error || fallbackMessage,
        payload?.validation,
        payload.code
      );
    }
    throw new Error(payload?.error || fallbackMessage);
  }
  return payload as T;
}

export const payrollService = {
  /**
   * Remove quaisquer dados legados/demonstrativos antigos salvos em localStorage
   * para garantir que a folha reflita exclusivamente os dados reais do Supabase.
   */
  clearLegacyLocalCache(): void {
    try {
      LEGACY_LOCAL_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      // ignore storage errors
    }
  },

  /**
   * Valida colaboradores ativos da empresa no banco antes da emissão da folha
   */
  async validatePayrollReadiness(
    companyId: string,
    month: number,
    year: number,
    periodId?: string
  ): Promise<PayrollPreEmissionReport> {
    const qs = new URLSearchParams({
      companyId,
      month: String(month),
      year: String(year)
    });
    if (periodId) qs.set("periodId", periodId);
    const res = await apiFetch(`/api/payroll/validation?${qs.toString()}`);
    const data = await parseApiJson<{ validation: PayrollPreEmissionReport }>(
      res,
      "Erro ao validar colaboradores ativos para a folha."
    );
    return data.validation;
  },

  /**
   * Lista todas as competências persistidas no Supabase para a empresa
   */
  async getPayrollPeriods(companyId: string): Promise<PayrollPeriod[]> {
    const res = await apiFetch(
      `/api/payroll/periods?companyId=${encodeURIComponent(companyId)}`
    );
    const data = await parseApiJson<{ periods: PayrollPeriod[] }>(
      res,
      "Erro ao carregar competências da folha."
    );
    return data.periods || [];
  },

  /**
   * Cria uma nova competência no Supabase e gera os holerites apenas dos colaboradores ativos (sem Super Admin)
   */
  async createPayrollPeriod(
    companyId: string,
    month: number,
    year: number
  ): Promise<{
    period: PayrollPeriod;
    payslips: Payslip[];
    validation: PayrollPreEmissionReport;
  }> {
    const res = await apiFetch("/api/payroll/periods", {
      method: "POST",
      body: JSON.stringify({
        company_id: companyId,
        reference_month: month,
        reference_year: year
      })
    });
    return parseApiJson<{
      period: PayrollPeriod;
      payslips: Payslip[];
      validation: PayrollPreEmissionReport;
    }>(res, "Erro ao criar competência da folha.");
  },

  /**
   * Recalcula todos os holerites de uma competência aberta no Supabase a partir dos colaboradores ativos reais
   */
  async processPayrollPeriod(
    periodId: string,
    companyId: string
  ): Promise<{
    period: PayrollPeriod;
    payslips: Payslip[];
    validation: PayrollPreEmissionReport;
  }> {
    const res = await apiFetch(`/api/payroll/periods/${encodeURIComponent(periodId)}/process`, {
      method: "POST",
      body: JSON.stringify({ company_id: companyId })
    });
    return parseApiJson<{
      period: PayrollPeriod;
      payslips: Payslip[];
      validation: PayrollPreEmissionReport;
    }>(res, "Erro ao recalcular competência da folha.");
  },

  /**
   * Fecha/emite uma competência no Supabase após validação rigorosa dos colaboradores ativos
   */
  async closePayrollPeriod(
    periodId: string,
    companyId: string
  ): Promise<{
    period: PayrollPeriod;
    payslips: Payslip[];
    validation: PayrollPreEmissionReport;
  }> {
    const res = await apiFetch(`/api/payroll/periods/${encodeURIComponent(periodId)}/close`, {
      method: "POST",
      body: JSON.stringify({ company_id: companyId })
    });
    return parseApiJson<{
      period: PayrollPeriod;
      payslips: Payslip[];
      validation: PayrollPreEmissionReport;
    }>(res, "Erro ao fechar/emitir competência da folha.");
  },

  /**
   * Reabre uma competência fechada no Supabase com justificativa obrigatória
   */
  async reopenPayrollPeriod(
    periodId: string,
    reason: string,
    companyId: string
  ): Promise<PayrollPeriod> {
    const res = await apiFetch(`/api/payroll/periods/${encodeURIComponent(periodId)}/reopen`, {
      method: "POST",
      body: JSON.stringify({ company_id: companyId, reason })
    });
    const data = await parseApiJson<{ period: PayrollPeriod }>(
      res,
      "Erro ao reabrir competência da folha."
    );
    return data.period;
  },

  /**
   * Retorna os holerites de um período salvos no Supabase
   */
  async getPayslipsByPeriod(periodId: string, companyId: string): Promise<Payslip[]> {
    const res = await apiFetch(
      `/api/payroll/periods/${encodeURIComponent(periodId)}/payslips?companyId=${encodeURIComponent(companyId)}`
    );
    const data = await parseApiJson<{ payslips: Payslip[] }>(
      res,
      "Erro ao carregar holerites da competência."
    );
    return data.payslips || [];
  },

  /**
   * Retorna os holerites disponibilizados do colaborador logado no Supabase
   */
  async getMyPayslips(companyId?: string): Promise<Payslip[]> {
    const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
    const res = await apiFetch(`/api/payroll/my-payslips${qs}`);
    const data = await parseApiJson<{ payslips: Payslip[] }>(
      res,
      "Erro ao carregar seus holerites."
    );
    return data.payslips || [];
  },

  /**
   * Registra contestação de holerite pelo colaborador no Supabase
   */
  async contestPayslip(
    payslipId: string,
    reason: string,
    companyId?: string
  ): Promise<Payslip> {
    const res = await apiFetch(`/api/payroll/payslips/${encodeURIComponent(payslipId)}/contest`, {
      method: "POST",
      body: JSON.stringify({ reason, company_id: companyId })
    });
    const data = await parseApiJson<{ payslip: Payslip }>(
      res,
      "Erro ao registrar contestação de holerite."
    );
    return data.payslip;
  },

  /**
   * Ajusta manualmente uma verba do holerite e recalcula totais no Supabase
   */
  async updatePayslipVerba(
    payslipId: string,
    verbaCode: string,
    newVal: number,
    newRef: string,
    reason: string,
    companyId: string
  ): Promise<{ payslip: Payslip; period?: PayrollPeriod }> {
    const res = await apiFetch(`/api/payroll/payslips/${encodeURIComponent(payslipId)}/verba`, {
      method: "PATCH",
      body: JSON.stringify({
        company_id: companyId,
        verbaCode,
        newVal,
        newRef,
        reason
      })
    });
    return parseApiJson<{ payslip: Payslip; period?: PayrollPeriod }>(
      res,
      "Erro ao ajustar verba no banco de dados."
    );
  },

  /**
   * Retorna regras de verbas da empresa salvas no Supabase
   */
  async getEarningRules(companyId: string): Promise<PayrollEarningRule[]> {
    const res = await apiFetch(
      `/api/payroll/rules?companyId=${encodeURIComponent(companyId)}`
    );
    const data = await parseApiJson<{ rules: PayrollEarningRule[] }>(
      res,
      "Erro ao carregar catálogo de verbas."
    );
    return data.rules || [];
  },

  /**
   * Salva ou atualiza uma regra de verba no Supabase
   */
  async saveEarningRule(
    rule: Partial<PayrollEarningRule> & { company_id: string }
  ): Promise<PayrollEarningRule> {
    const res = await apiFetch("/api/payroll/rules", {
      method: "POST",
      body: JSON.stringify(rule)
    });
    const data = await parseApiJson<{ rule: PayrollEarningRule }>(
      res,
      "Erro ao salvar regra de verba."
    );
    return data.rule;
  },

  /**
   * Obtém configurações bancárias e gerais da folha no Supabase
   */
  async getCompanySettings(companyId: string): Promise<PayrollCompanySettings> {
    const res = await apiFetch(
      `/api/payroll/settings?companyId=${encodeURIComponent(companyId)}`
    );
    const data = await parseApiJson<{ settings: PayrollCompanySettings }>(
      res,
      "Erro ao carregar configurações bancárias da folha."
    );
    return data.settings;
  },

  /**
   * Salva configurações bancárias e gerais da folha no Supabase
   */
  async saveCompanySettings(settings: PayrollCompanySettings): Promise<PayrollCompanySettings> {
    const res = await apiFetch("/api/payroll/settings", {
      method: "PUT",
      body: JSON.stringify(settings)
    });
    const data = await parseApiJson<{ settings: PayrollCompanySettings }>(
      res,
      "Erro ao salvar configurações da folha."
    );
    return data.settings;
  }
};
