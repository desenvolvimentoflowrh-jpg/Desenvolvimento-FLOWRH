import { useState, useEffect, useCallback } from "react";
import { Payslip, UserProfile, Company } from "../types";
import { payrollService } from "../services/payrollService";
import { downloadPayslipPDF } from "../utils/payslipPdfGenerator";
import { isSuperAdminRole } from "../utils/payrollValidation";

export function useMyPayslips(currentUser: UserProfile, activeCompany?: Company | string) {
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPayslip, setSelectedPayslip] = useState<Payslip | null>(null);

  const companyId =
    typeof activeCompany === "object" && activeCompany?.id
      ? activeCompany.id
      : currentUser.company_id;
  const companyName =
    typeof activeCompany === "object" && activeCompany?.name
      ? activeCompany.name
      : "Empresa";
  const companyCnpj =
    typeof activeCompany === "object" && activeCompany?.cnpj
      ? activeCompany.cnpj
      : "";

  const fetchPayslips = useCallback(async () => {
    if (!currentUser?.id) return;
    // Usuários Super Admin não são membros da empresa e não possuem holerites
    if (isSuperAdminRole(currentUser.role)) {
      setPayslips([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      payrollService.clearLegacyLocalCache();
      const list = await payrollService.getMyPayslips(companyId);
      setPayslips(list);
    } catch (err: any) {
      setError(err?.message || "Erro ao carregar seus holerites.");
    } finally {
      setLoading(false);
    }
  }, [currentUser?.id, currentUser?.role, companyId]);

  useEffect(() => {
    fetchPayslips();
  }, [fetchPayslips]);

  const handleDownloadPDF = (payslip: Payslip) => {
    try {
      downloadPayslipPDF(payslip, companyName, companyCnpj);
    } catch (e) {
      console.error("Erro ao gerar PDF:", e);
    }
  };

  const handleContest = async (payslipId: string, reason: string) => {
    try {
      const updated = await payrollService.contestPayslip(payslipId, reason, companyId);
      setPayslips((prev) => prev.map((p) => (p.id === payslipId ? updated : p)));
      if (selectedPayslip?.id === payslipId) {
        setSelectedPayslip(updated);
      }
      return true;
    } catch (err: any) {
      setError(err?.message || "Erro ao contestar holerite.");
      return false;
    }
  };

  return {
    payslips,
    loading,
    error,
    selectedPayslip,
    setSelectedPayslip,
    fetchPayslips,
    handleDownloadPDF,
    handleContest
  };
}
