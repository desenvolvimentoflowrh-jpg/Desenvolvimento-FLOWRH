export * from "./presence";
export * from "./chat";
export * from "./vacation";
export * from "./payroll";

export enum UserRole {
  COLLABORATOR = "collaborator",
  SUPERVISOR = "supervisor",
  HR_MANAGER = "hr_manager",
  SUPER_ADMIN = "super_admin",

  // Aliases for Portuguese domain requirements
  COLABORADOR = "collaborator",
  LIDER = "supervisor",
  GESTOR = "hr_manager",
}

export interface UserProfile {
  id: string;
  email: string;
  role: UserRole;
  company_id: string;
  name: string;
  department: string;
  hire_date: string;
  avatar: string;
  points_balance: number; // hours balance (positive or negative)
  active_streak: number; // consecutive onboarding or point record days
  birth_date?: string; // YYYY-MM-DD
  active?: boolean; // toggle to active or inactive user
  password?: string; // password for login authentication
  mustChangePassword?: boolean; // requires user to define new password on first login or after reset
  last_login_at?: string; // ISO timestamp of last successful login
  locked_until?: string; // ISO timestamp until account is unlocked after failed attempts
  onboardingStatus?: "pendente" | "em_andamento" | "concluido";
  contractStatus?: "pendente" | "ativo";
  onboardingStartDate?: string;
  onboardingEndDate?: string;
  onboardingObservations?: string;
  // Dados Civis & Contato (Onboarding / eSocial / Mural)
  cpf?: string;
  rg?: string;
  pis?: string;
  phone?: string;
  address?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  // Dados Contratuais & Folha de Pagamento
  job_title?: string;
  cbo?: string;
  contract_type?: "CLT" | "PJ" | "Estágio" | "Temporário" | "Aprendiz";
  base_salary?: number;
  monthly_hours?: number;
  dependents_count?: number;
  transport_voucher?: boolean;
  meal_voucher?: number;
  health_plan?: boolean;
  // Dados Bancários (CNAB / Pagamento)
  bank_code?: string;
  bank_agency?: string;
  bank_account?: string;
  bank_account_type?: "corrente" | "poupanca" | "salario";
  pix_key?: string;
  // Checklist persistido do Onboarding
  onboarding_tasks?: { id: string; title: string; status: "pending" | "in_progress" | "completed" }[];
}

// Alias requested in domain requirements
export type Funcionario = UserProfile;

export interface Company {
  id: string;
  name: string;
  segment: string;
  logo_url: string;
  domain?: string;
  cnpj?: string;
  razao_social?: string;
  created_at?: string;
  active?: boolean; // Se a empresa está ativa no sistema
  inactivationDate?: string; // Data agendada para inativação (YYYY-MM-DD) para controle de assinatura
  inactivationReason?: string; // Motivo da inativação ou suspensão
  planName?: string; // Nome do plano de assinatura
  maxSeats?: number; // Limite máximo de usuários ativos do plano (licenças/seats)
  restrictEmailDomain?: boolean; // Se true, exige que novos usuários/convites pertençam ao domínio corporativo
}

export interface Invitation {
  id: string;
  email: string;
  company_id: string;
  role?: UserRole;
  department?: string;
  status: "pending" | "accepted" | "cancelled" | "expired";
  invited_by: string; // user name who invited
  sent_at: string;
  expires_at?: string;
  accepted_at?: string;
  token?: string; // Token único de ativação (exibido apenas para gestores autorizados)
}

export interface SupportAuditLog {
  id: string;
  admin_id: string;
  admin_name: string;
  admin_email: string;
  target_company_id: string;
  target_company_name: string;
  action: string;
  timestamp: string;
}

export interface TimeRecord {
  id: string;
  user_id: string;
  user_name: string;
  company_id: string;
  timestamp: string;
  photo_url?: string;
  face_photo?: string;
  capture_method?: "camera" | "manual";
  photo_verified?: boolean;
  photo_captured_at?: string;
  location: string | {
    lat: number;
    lng: number;
    address?: string;
  };
  type: "entrada" | "almoco_ida" | "almoco_volta" | "saida";
  status?: "approved" | "pending";
}

export interface PontoAjuste {
  id: string;
  user_id: string;
  motivo: string;
  data: string;
  hora: string;
  file_path: string;
  status: "pendente" | "aprovado" | "rejeitado" | string;
  created_at: string;
}

export interface PontoAuditLog {
  id: string;
  modified_by_id: string;
  modified_by_name: string;
  modified_by_avatar: string;
  modified_by_role: UserRole | string;
  record_id?: string;
  target_user_id: string;
  target_user_name: string;
  action_type: "manual_creation" | "manual_edit" | "manual_deletion" | "ajuste_approval" | "ajuste_rejection";
  record_type?: "entrada" | "almoco_ida" | "almoco_volta" | "saida" | string;
  original_value?: string;
  new_value?: string;
  justification: string;
  timestamp: string;
}

export interface Goal {
  id: string;
  user_id: string;
  title: string;
  description: string;
  progress: number;
}

export interface Comment {
  id: string;
  user_id?: string;
  user_name: string;
  user_avatar: string;
  text: string;
  created_at: string;
}

export interface PollOption {
  id: string;
  text: string;
  votes: string[]; // List of user_ids who voted for this option
}

export interface Poll {
  question: string;
  options: PollOption[];
}

export interface BadgeAward {
  badge_name: string;
  icon: string;
  description: string;
  recipient_name: string;
  recipient_id: string;
}

export interface Post {
  id: string;
  user_id: string;
  user_name: string;
  user_avatar: string;
  user_role: string;
  user_department?: string;
  company_id: string;
  content: string;
  category: "aviso" | "operacao" | "comemoracao" | "treinamento" | "destaque";
  media_url?: string;
  media_type?: "image" | "pdf" | "video" | "none";
  likes: string[]; // List of user_ids who liked this post
  comments: Comment[];
  poll?: Poll;
  badge_award?: BadgeAward;
  created_at: string;
  is_pinned?: boolean;
  is_edited?: boolean;
  updated_at?: string;
}

export interface Training {
  id: string;
  title: string;
  category: "seguranca" | "compliance" | "tecnico" | "soft_skills";
  status: "not_started" | "in_progress" | "completed";
  due_date: string;
  progress: number; // 0 to 100
}

export interface Holerite {
  id: string;
  user_id: string;
  month: string;
  year: number;
  gross_salary: number;
  net_salary: number;
  pdf_url?: string;
  status: "disponivel" | "pendente";
}
