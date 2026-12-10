import { useState, useEffect, useCallback, useMemo } from "react";
import {
  PayrollPeriod,
  Payslip,
  PayrollEarningRule,
  PayrollCompanySettings,
  UserProfile,
  Company,
  TimeRecord,
  VacationRequest,
  LicenseRequest
} from "../types";
import {
  payrollService,
  PayrollValidationBlockedError
} from "../services/payrollService";
import {
  PayrollPreEmissionReport,
  validateCompanyPayrollReadiness
} from "../utils/payrollValidation";
import { generateCNAB240, generateBankPaymentCSV } from "../utils/bankLayout";
import { downloadPayslipPDF } from "../utils/payslipPdfGenerator";

const DEFAULT_SETTINGS = (companyId: string): PayrollCompanySettings => ({
  company_id: companyId,
  bank_code: "001",
  bank_agency: "",
  bank_account: "",
  bank_layout_cnab: "240",
  payment_day: 5,
  advance_payment_day: 20,
  allow_online_contest: true,
  template_model: "padrao_clt"
});

export function usePayrollPeriods(
  currentUser: UserProfile,
  activeCompany?: Company,
  allUsers: UserProfile[] = [],
  timeRecords: TimeRecord[] = [],
  vacations: VacationRequest[] = [],
  licenses: LicenseRequest[] = []
) {
  const companyId = activeCompany?.id || currentUser.company_id || "";

  const [periods, setPeriods] = useState<PayrollPeriod[]>([]);
  const [activePeriod, setActivePeriod] = useState<PayrollPeriod | null>(null);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [earningRules, setEarningRules] = useState<PayrollEarningRule[]>([]);
  const [companySettings, setCompanySettings] = useState<PayrollCompanySettings>(
    DEFAULT_SETTINGS(companyId)
  );
  const [serverValidation, setServerValidation] = useState<PayrollPreEmissionReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [processing, setProcessing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const showSuccess = (msg: string) => {
    setSuccessMessage(msg);
    setTimeout(() => setSuccessMessage(null), 4000);
  };

  // Validação ao vivo instantânea (recalcula automaticamente ao editar cadastro de colaborador, férias/licenças ou ponto)
  const liveValidation: PayrollPreEmissionReport = useMemo(() => {
    const now = new Date();
    const refMonth = activePeriod?.reference_month || now.getMonth() + 1;
    const refYear = activePeriod?.reference_year || now.getFullYear();

    return validateCompanyPayrollReadiness({
      company: activeCompany,
      companyId,
      users: allUsers,
      timeRecords,
      vacations,
      licenses,
      referenceMonth: refMonth,
      referenceYear: refYear,
      payslips: activePeriod ? payslips : undefined
    });
  }, [activeCompany, companyId, allUsers, timeRecords, vacations, licenses, activePeriod, payslips]);

  const loadData = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setError(null);
    try {
      payrollService.clearLegacyLocalCache();

      const [list, rules, settings] = await Promise.all([
        payrollService.getPayrollPeriods(companyId),
        payrollService.getEarningRules(companyId),
        payrollService.getCompanySettings(companyId)
      ]);

      setPeriods(list);
      setEarningRules(rules);
      setCompanySettings(settings);

      if (list.length > 0) {
        const initial = list[0];
        setActivePeriod(initial);
        const [psList, valReport] = await Promise.all([
          payrollService.getPayslipsByPeriod(initial.id, companyId),
          payrollService.validatePayrollReadiness(
            companyId,
            initial.reference_month,
            initial.reference_year,
            initial.id
          )
        ]);
        setPayslips(psList);
        setServerValidation(valReport);
      } else {
        setActivePeriod(null);
        setPayslips([]);
        const now = new Date();
        const valReport = await payrollService.validatePayrollReadiness(
          companyId,
          now.getMonth() + 1,
          now.getFullYear()
        );
        setServerValidation(valReport);
      }
    } catch (err: any) {
      setError(err?.message || "Erro ao carregar dados da folha no banco de dados.");
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectPeriod = async (period: PayrollPeriod) => {
    setActivePeriod(period);
    setLoading(true);
    setError(null);
    try {
      const [psList, valReport] = await Promise.all([
        payrollService.getPayslipsByPeriod(period.id, companyId),
        payrollService.validatePayrollReadiness(
          companyId,
          period.reference_month,
          period.reference_year,
          period.id
        )
      ]);
      setPayslips(psList);
      setServerValidation(valReport);
    } catch (err: any) {
      setError(err?.message || "Erro ao buscar holerites da competência.");
    } finally {
      setLoading(false);
    }
  };

  const handleCreatePeriod = async (
    month: number,
    year: number
  ): Promise<{ ok: boolean; validation?: PayrollPreEmissionReport }> => {
    setProcessing(true);
    setError(null);
    try {
      const { period, payslips: createdPayslips, validation } =
        await payrollService.createPayrollPeriod(companyId, month, year);
      setPeriods((prev) => [period, ...prev.filter((p) => p.id !== period.id)]);
      setActivePeriod(period);
      setPayslips(createdPayslips);
      setServerValidation(validation);
      showSuccess(
        `Competência ${String(month).padStart(2, "0")}/${year} salva no banco com ${createdPayslips.length} colaborador(es) ativo(s)!`
      );
      return { ok: true, validation };
    } catch (err: any) {
      if (err instanceof PayrollValidationBlockedError && err.validation) {
        setServerValidation(err.validation);
        setError(err.message);
        return { ok: false, validation: err.validation };
      }
      setError(err?.message || "Erro ao criar competência no banco.");
      return { ok: false };
    } finally {
      setProcessing(false);
    }
  };

  const handleProcessPeriod = async (periodId: string) => {
    setProcessing(true);
    setError(null);
    try {
      const { period, payslips: updatedPayslips, validation } =
        await payrollService.processPayrollPeriod(periodId, companyId);
      setPeriods((prev) => prev.map((p) => (p.id === periodId ? period : p)));
      setActivePeriod(period);
      setPayslips(updatedPayslips);
      setServerValidation(validation);
      showSuccess(
        `Folha recalculada e salva no Supabase (${updatedPayslips.length} colaborador(es) ativo(s))!`
      );
    } catch (err: any) {
      if (err instanceof PayrollValidationBlockedError && err.validation) {
        setServerValidation(err.validation);
      }
      setError(err?.message || "Erro ao recalcular folha.");
    } finally {
      setProcessing(false);
    }
  };

  const handleClosePeriod = async (
    periodId: string
  ): Promise<{ ok: boolean; validation?: PayrollPreEmissionReport }> => {
    setProcessing(true);
    setError(null);
    try {
      const { period, payslips: updatedPayslips, validation } =
        await payrollService.closePayrollPeriod(periodId, companyId);
      setPeriods((prev) => prev.map((p) => (p.id === periodId ? period : p)));
      setActivePeriod(period);
      setPayslips(updatedPayslips);
      setServerValidation(validation);
      showSuccess("Competência fechada e emitida com sucesso! Holerites gravados e disponibilizados no banco.");
      return { ok: true, validation };
    } catch (err: any) {
      if (err instanceof PayrollValidationBlockedError) {
        if (err.validation) setServerValidation(err.validation);
        setError(err.message);
        return { ok: false, validation: err.validation };
      }
      setError(err?.message || "Erro ao fechar competência.");
      return { ok: false };
    } finally {
      setProcessing(false);
    }
  };

  const handleReopenPeriod = async (periodId: string, reason: string) => {
    setProcessing(true);
    setError(null);
    try {
      const updated = await payrollService.reopenPayrollPeriod(periodId, reason, companyId);
      setPeriods((prev) => prev.map((p) => (p.id === periodId ? updated : p)));
      setActivePeriod(updated);
      showSuccess("Competência reaberta no banco de dados para ajustes.");
    } catch (err: any) {
      setError(err?.message || "Erro ao reabrir competência.");
    } finally {
      setProcessing(false);
    }
  };

  const handleUpdateVerba = async (
    payslipId: string,
    verbaCode: string,
    newVal: number,
    newRef: string,
    reason: string
  ) => {
    setProcessing(true);
    setError(null);
    try {
      const { payslip: updatedPayslip, period: updatedPeriod } =
        await payrollService.updatePayslipVerba(
          payslipId,
          verbaCode,
          newVal,
          newRef,
          reason,
          companyId
        );
      setPayslips((prev) => prev.map((p) => (p.id === payslipId ? updatedPayslip : p)));
      if (updatedPeriod) {
        setPeriods((prev) => prev.map((p) => (p.id === updatedPeriod.id ? updatedPeriod : p)));
        setActivePeriod(updatedPeriod);
      }
      showSuccess("Verba ajustada e salva no banco com sucesso!");
    } catch (err: any) {
      setError(err?.message || "Erro ao ajustar verba.");
    } finally {
      setProcessing(false);
    }
  };

  const handleSaveRule = async (rule: Partial<PayrollEarningRule>) => {
    try {
      const saved = await payrollService.saveEarningRule({ ...rule, company_id: companyId });
      const refreshed = await payrollService.getEarningRules(companyId);
      setEarningRules(refreshed);
      showSuccess(`Regra "${saved.description}" salva no Supabase!`);
    } catch (err: any) {
      setError(err?.message || "Erro ao salvar regra de verba.");
    }
  };

  const handleSaveCompanySettings = async (settings: PayrollCompanySettings) => {
    try {
      const saved = await payrollService.saveCompanySettings({
        ...settings,
        company_id: companyId
      });
      setCompanySettings(saved);
      showSuccess("Configurações bancárias da folha salvas no Supabase!");
    } catch (err: any) {
      setError(err?.message || "Erro ao salvar configurações.");
    }
  };

  const exportCNAB = () => {
    if (!activePeriod || payslips.length === 0) return;
    if (!liveValidation.canEmit) {
      setError(
        `Existem ${liveValidation.summary.totalErrors} pendência(s) cadastrais nos colaboradores ativos. Corrija antes de gerar a remessa CNAB.`
      );
      return;
    }
    try {
      const content = generateCNAB240(payslips, {
        bankCode: companySettings.bank_code,
        bankName: "Banco Homologado",
        companyName: activeCompany?.name || "Empresa",
        companyCnpj: activeCompany?.cnpj || "",
        companyAgency: companySettings.bank_agency,
        companyAccount: companySettings.bank_account,
        paymentDate: `${activePeriod.reference_year}-${String(activePeriod.reference_month).padStart(2, "0")}-${String(companySettings.payment_day).padStart(2, "0")}`,
        layout: companySettings.bank_layout_cnab
      });

      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `REMESSA_CNAB240_${activePeriod.reference_year}_${activePeriod.reference_month}.REM`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showSuccess("Arquivo CNAB 240 gerado com sucesso!");
    } catch {
      setError("Erro ao exportar arquivo bancário CNAB.");
    }
  };

  const exportCSV = () => {
    if (!activePeriod || payslips.length === 0) return;
    try {
      const content = generateBankPaymentCSV(payslips, {
        bankCode: companySettings.bank_code,
        bankName: "Banco Homologado",
        companyName: activeCompany?.name || "Empresa",
        companyCnpj: activeCompany?.cnpj || "",
        companyAgency: companySettings.bank_agency,
        companyAccount: companySettings.bank_account,
        paymentDate: `${activePeriod.reference_year}-${String(activePeriod.reference_month).padStart(2, "0")}-05`,
        layout: "240"
      });

      const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Relatorio_Folha_${activePeriod.reference_year}_${activePeriod.reference_month}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showSuccess("Relatório CSV exportado com sucesso!");
    } catch {
      setError("Erro ao exportar planilha CSV.");
    }
  };

  const downloadAllPDFs = () => {
    if (payslips.length === 0) return;
    payslips.forEach((ps, idx) => {
      setTimeout(() => {
        downloadPayslipPDF(
          ps,
          activeCompany?.name || "Empresa",
          activeCompany?.cnpj || ""
        );
      }, idx * 250);
    });
    showSuccess(`Iniciando download dos ${payslips.length} holerites em PDF...`);
  };

  return {
    periods,
    activePeriod,
    payslips,
    earningRules,
    companySettings,
    validation: liveValidation,
    serverValidation,
    loading,
    processing,
    error,
    successMessage,
    selectPeriod,
    handleCreatePeriod,
    handleProcessPeriod,
    handleClosePeriod,
    handleReopenPeriod,
    handleUpdateVerba,
    handleSaveRule,
    handleSaveCompanySettings,
    exportCNAB,
    exportCSV,
    downloadAllPDFs,
    loadData
  };
}
