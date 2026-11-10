import { useState, useEffect } from "react";
import { UserProfile, Company, UserRole } from "../types";
import { dataService } from "../services/dataService";
import { syncLoginPresence, syncLogoutPresence } from "./useUserPresence";

export function useAuth(initialUsers?: UserProfile[], initialCompanies?: Company[]) {
  const users = initialUsers || dataService.getUsers();
  const _companies = initialCompanies || dataService.getCompanies();

  // Always demand authentication on initial load - initial screen is strictly Login
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);

  const [currentUser, setCurrentUser] = useState<UserProfile>(() => {
    const savedUser = localStorage.getItem("flow_current_user");
    if (savedUser) {
      try {
        return JSON.parse(savedUser);
      } catch {
        // Fallback
      }
    }
    return users[0];
  });

  const [activeCompanyId, setActiveCompanyId] = useState<string>(() => {
    return currentUser?.company_id || "company-1";
  });

  useEffect(() => {
    if (currentUser) {
      setActiveCompanyId(currentUser.company_id);
      localStorage.setItem("flow_current_user", JSON.stringify(currentUser));
    }
  }, [currentUser]);

  useEffect(() => {
    localStorage.setItem("flow_is_logged_in", isLoggedIn ? "true" : "false");
  }, [isLoggedIn]);

  const handleLogout = () => {
    // Transition logged-out collaborator to Offline in real time for all other users
    syncLogoutPresence(currentUser);
    setIsLoggedIn(false);
    localStorage.removeItem("flow_is_logged_in");
    localStorage.removeItem("flow_current_user");
  };

  const handleLoginSuccess = (user: UserProfile) => {
    setCurrentUser(user);
    setIsLoggedIn(true);
    setActiveCompanyId(user.company_id);
    localStorage.setItem("flow_is_logged_in", "true");
    localStorage.setItem("flow_current_user", JSON.stringify(user));
    // Automatically set collaborator status to "available" (Disponível) upon login
    syncLoginPresence(user);
  };

  const switchCompany = (companyId: string) => {
    setActiveCompanyId(companyId);

    // O Super ADMIN (Suporte Flow) mantém seu perfil e privilégios administrativos
    // ao alternar a organização ativa para realizar correções e suporte técnico.
    if (currentUser?.role === UserRole.SUPER_ADMIN || (currentUser?.role as string) === "super_admin") {
      const updated = { ...currentUser, company_id: companyId };
      setCurrentUser(updated);
      localStorage.setItem("flow_current_user", JSON.stringify(updated));
      return;
    }

    const tenantUser = users.find((u) => u.company_id === companyId);
    if (tenantUser) {
      if (currentUser && currentUser.id !== tenantUser.id) {
        syncLogoutPresence(currentUser);
      }
      setCurrentUser(tenantUser);
      localStorage.setItem("flow_current_user", JSON.stringify(tenantUser));
      syncLoginPresence(tenantUser);
    } else if (currentUser) {
      const updated = { ...currentUser, company_id: companyId };
      setCurrentUser(updated);
      localStorage.setItem("flow_current_user", JSON.stringify(updated));
      syncLoginPresence(updated);
    }
  };

  return {
    isLoggedIn,
    setIsLoggedIn,
    currentUser,
    setCurrentUser,
    activeCompanyId,
    setActiveCompanyId,
    loginCompanyId: activeCompanyId,
    setLoginCompanyId: setActiveCompanyId,
    logout: handleLogout,
    handleLogout,
    handleLoginSuccess,
    switchCompany
  };
}
