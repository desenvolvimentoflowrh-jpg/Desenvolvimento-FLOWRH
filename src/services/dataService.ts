import {
  Company,
  UserProfile,
  Invitation,
  Training,
  TimeRecord,
  Post,
  PontoAuditLog,
  VacationRequest,
  LicenseRequest,
  VacationParameters
} from "../types";
import { PARAMETROS_PADRAO } from "../utils/vacationCalculations";

/**
 * Cache leve de interface — todos os dados oficiais são carregados exclusivamente do Supabase.
 * Sem fallback para dados fictícios (mock).
 */
export const dataService = {
  getCompanies(): Company[] {
    return [];
  },
  saveCompanies(_companies: Company[]): void {},

  getUsers(): UserProfile[] {
    return [];
  },
  saveUsers(_users: UserProfile[]): void {},

  getInvitations(): Invitation[] {
    return [];
  },
  saveInvitations(_invitations: Invitation[]): void {},

  getTrainings(): Training[] {
    return [];
  },
  saveTrainings(_trainings: Training[]): void {},

  getTimeRecords(): TimeRecord[] {
    return [];
  },
  saveTimeRecords(_records: TimeRecord[]): void {},

  getPosts(): Post[] {
    return [];
  },
  savePosts(_posts: Post[]): void {},

  getAuditLogs(): PontoAuditLog[] {
    return [];
  },
  saveAuditLogs(_logs: PontoAuditLog[]): void {},
  addAuditLog(_log: PontoAuditLog): void {},

  getVacationRequests(): VacationRequest[] {
    return [];
  },
  saveVacationRequests(_requests: VacationRequest[]): void {},

  getLicenseRequests(): LicenseRequest[] {
    return [];
  },
  saveLicenseRequests(_requests: LicenseRequest[]): void {},

  getVacationParameters(): VacationParameters {
    try {
      const saved = localStorage.getItem("flow_vacation_parameters");
      return saved ? JSON.parse(saved) : PARAMETROS_PADRAO;
    } catch {
      return PARAMETROS_PADRAO;
    }
  },
  saveVacationParameters(params: VacationParameters): void {
    localStorage.setItem("flow_vacation_parameters", JSON.stringify(params));
  }
};
