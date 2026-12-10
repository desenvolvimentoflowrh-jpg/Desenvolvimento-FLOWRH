import { useState, useEffect, useCallback } from "react";
import { UserProfile, Company, UserRole } from "../types";
import { syncLoginPresence, syncLogoutPresence, disconnectPresenceStream } from "./useUserPresence";
import { apiFetch, clearSessionToken, onUnauthorized, setSessionToken } from "../services/apiClient";
import { supabase } from "../services/supabase";

function stripSensitiveFields(user: UserProfile): UserProfile {
  const { password: _pwd, ...safeUser } = user;
  return safeUser;
}

export function useAuth(_initialUsers?: UserProfile[], _initialCompanies?: Company[]) {
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [revocationNotice, setRevocationNotice] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeCompanyId, setActiveCompanyId] = useState<string>("");

  // Restaura sessão ativa do Supabase Auth ao recarregar a página e sincroniza refresh de token
  useEffect(() => {
    let mounted = true;

    const restoreSession = async () => {
      if (!supabase) {
        if (mounted) setAuthChecking(false);
        return;
      }
      try {
        const { data } = await supabase.auth.getSession();
        const session = data?.session;
        if (session?.access_token) {
          setSessionToken(session.access_token);
          const res = await apiFetch("/api/auth/me");
          if (res.ok) {
            const body = await res.json();
            if (body?.user && mounted) {
              const safe = stripSensitiveFields(body.user);
              setCurrentUser(safe);
              setActiveCompanyId(safe.company_id);
              setIsLoggedIn(true);
              syncLoginPresence(safe);
            }
          } else {
            await supabase.auth.signOut().catch(() => {});
            clearSessionToken();
          }
        }
      } catch {
        clearSessionToken();
      } finally {
        if (mounted) setAuthChecking(false);
      }
    };

    restoreSession();

    const authListener = supabase?.auth.onAuthStateChange((event, session) => {
      if (event === "TOKEN_REFRESHED" && session?.access_token) {
        setSessionToken(session.access_token);
      } else if (event === "SIGNED_OUT") {
        clearSessionToken();
        if (mounted) {
          setIsLoggedIn(false);
          setCurrentUser(null);
        }
      }
    });

    return () => {
      mounted = false;
      authListener?.data?.subscription?.unsubscribe();
    };
  }, []);

  const handleLogout = useCallback(() => {
    apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    if (supabase) {
      supabase.auth.signOut().catch(() => {});
    }
    if (currentUser) {
      syncLogoutPresence(currentUser);
    }
    disconnectPresenceStream();
    clearSessionToken();
    setIsLoggedIn(false);
    setCurrentUser(null);
    setActiveCompanyId("");
    localStorage.removeItem("flow_is_logged_in");
    localStorage.removeItem("flow_current_user");
  }, [currentUser]);

  useEffect(() => {
    return onUnauthorized((reason) => {
      if (supabase) {
        supabase.auth.signOut().catch(() => {});
      }
      disconnectPresenceStream();
      clearSessionToken();
      setIsLoggedIn(false);
      setCurrentUser(null);
      localStorage.removeItem("flow_is_logged_in");
      localStorage.removeItem("flow_current_user");
      if (reason) {
        setRevocationNotice(reason);
      }
    });
  }, []);

  const handleLoginSuccess = (user: UserProfile) => {
    const safeUser = stripSensitiveFields(user);
    setRevocationNotice(null);
    setCurrentUser(safeUser);
    setIsLoggedIn(true);
    setActiveCompanyId(safeUser.company_id);
    syncLoginPresence(safeUser);
  };

  const switchCompany = (companyId: string, action?: string) => {
    if (!currentUser) return;
    const isSuper =
      currentUser.role === UserRole.SUPER_ADMIN ||
      (currentUser.role as string) === "super_admin";
    if (!isSuper) {
      return;
    }

    const previousCompanyId = activeCompanyId;
    setActiveCompanyId(companyId);
    const updated = stripSensitiveFields({ ...currentUser, company_id: companyId });
    setCurrentUser(updated);

    if (companyId !== previousCompanyId) {
      apiFetch("/api/superadmin/switch-company", {
        method: "POST",
        body: JSON.stringify({
          companyId,
          action: action || "Alternância de contexto de organização (Modo Suporte)"
        })
      }).catch(() => {});
    }
  };

  return {
    isLoggedIn,
    authChecking,
    setIsLoggedIn,
    currentUser,
    setCurrentUser,
    activeCompanyId,
    setActiveCompanyId,
    loginCompanyId: activeCompanyId,
    setLoginCompanyId: setActiveCompanyId,
    revocationNotice,
    clearRevocationNotice: () => setRevocationNotice(null),
    logout: handleLogout,
    handleLogout,
    handleLoginSuccess,
    switchCompany
  };
}
