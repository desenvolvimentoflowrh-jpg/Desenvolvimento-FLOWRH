import React, { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Shield } from "lucide-react";

import { useAuth } from "./hooks/useAuth";
import { useHRData } from "./hooks/useHRData";
import { useChat } from "./hooks/useChat";
import { UserProfile, UserRole } from "./types";
import { canAccessGestao } from "./utils/rbac";

// Extracted UI Components
import { Header } from "./components/Header";
import { Sidebar } from "./components/Sidebar";
import { SelfProfileModal } from "./components/SelfProfileModal";
import { EditUserModal } from "./components/EditUserModal";
import { SupportModal } from "./components/SupportModal";
import { ConfirmModal } from "./components/ConfirmModal";
import { ForcePasswordChangeModal } from "./components/ForcePasswordChangeModal";
import { FallingSwirlSnowflakes } from "./components/FallingSwirlSnowflakes";
import { FloatingChatDock, FloatingChatDockMode } from "./components/chat/FloatingChatDock";

// Pages (Login síncrono para first-paint rápido; módulos internos sob demanda)
import { Login } from "./pages/Login";

const lazyNamed = <T extends React.ComponentType<any>>(
  loader: () => Promise<Record<string, any>>,
  exportName: string
) => React.lazy(() => loader().then((m) => ({ default: m[exportName] as T })));

const Dashboard = lazyNamed(() => import("./pages/Dashboard"), "Dashboard");
const Mural = lazyNamed(() => import("./pages/Mural"), "Mural");
const ChatPage = lazyNamed(() => import("./pages/Chat"), "ChatPage");
const Ponto = lazyNamed(() => import("./pages/Ponto"), "Ponto");
const Ferias = lazyNamed(() => import("./pages/Ferias"), "Ferias");
const Funcionarios = lazyNamed(() => import("./pages/Funcionarios"), "Funcionarios");
const PDI = lazyNamed(() => import("./pages/PDI"), "PDI");
const Onboarding = lazyNamed(() => import("./pages/Onboarding"), "Onboarding");
const FlowAI = lazyNamed(() => import("./pages/FlowAI"), "FlowAI");
const SuperAdmin = lazyNamed(() => import("./pages/SuperAdmin"), "SuperAdmin");
const Configuracoes = lazyNamed(() => import("./pages/Configuracoes"), "Configuracoes");
const FolhaPagamento = lazyNamed(() => import("./pages/FolhaPagamento"), "FolhaPagamento");
const LGPDPortal = lazyNamed(() => import("./pages/LGPDPortal"), "LGPDPortal");
import { LGPDConsentModal } from "./components/LGPDConsentModal";

export function App() {
  const {
    isLoggedIn,
    authChecking,
    currentUser,
    loginCompanyId,
    setCurrentUser,
    setLoginCompanyId,
    revocationNotice,
    clearRevocationNotice,
    handleLoginSuccess,
    handleLogout,
    switchCompany
  } = useAuth();

  const {
    users,
    companies,
    posts,
    timeRecords,
    auditLogs,
    setAuditLogs,
    goals,
    trainings,
    invitations,
    addUser,
    updateUser,
    unlockUser,
    deleteUser,
    addCompany,
    updateCompany,
    addPost,
    updatePost,
    deletePost,
    addRecord,
    updateRecord,
    deleteRecord,
    addInvitation,
    resendInvitation,
    revokeInvitation,
    syncFromDatabase
  } = useHRData(isLoggedIn);

  const [currentTab, setCurrentTab] = useState<string>("dashboard");
  const [floatingChatMode, setFloatingChatMode] = useState<FloatingChatDockMode>("collapsed");
  const [isOnboarding, setIsOnboarding] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [pageTheme, setPageTheme] = useState<string>(() => {
    return localStorage.getItem("flowrh_theme") || "blue";
  });

  // Global Chat & Real-Time Unread Notification Engine (ativo na tela de Chat ou no mini-chat inferior)
  const isActivelyViewingChat =
    currentTab === "chat" || floatingChatMode === "conversation";
  const chatState = useChat(isLoggedIn ? currentUser : null, isActivelyViewingChat);

  React.useEffect(() => {
    localStorage.setItem("flowrh_theme", pageTheme);
    const root = document.documentElement;

    if (pageTheme === "dark") {
      root.classList.add("dark");
      root.setAttribute("data-theme", "dark");
    } else {
      root.classList.remove("dark");
      root.setAttribute("data-theme", pageTheme);
    }
  }, [pageTheme]);

  // Mantém currentUser sempre sincronizado com alterações de foto/perfil vindas de users ou SSE
  React.useEffect(() => {
    if (!currentUser?.id || users.length === 0) return;
    const latest = users.find((u) => u.id === currentUser.id);
    if (!latest) return;

    const changed =
      latest.avatar !== currentUser.avatar ||
      latest.name !== currentUser.name ||
      latest.department !== currentUser.department ||
      latest.birth_date !== currentUser.birth_date;

    if (changed) {
      setCurrentUser((prev) =>
        prev
          ? {
              ...prev,
              avatar: latest.avatar,
              name: latest.name,
              department: latest.department,
              birth_date: latest.birth_date
            }
          : prev
      );
    }
  }, [users, currentUser?.id, currentUser?.avatar, currentUser?.name, currentUser?.department, currentUser?.birth_date, setCurrentUser]);

  const [initialPointType, setInitialPointType] = useState<
    "entrada" | "almoco_ida" | "almoco_volta" | "saida"
  >("entrada");

  // Modals state
  const [isSelfProfileOpen, setIsSelfProfileOpen] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [onboardingTargetUser, setOnboardingTargetUser] = useState<UserProfile | null>(null);

  // Empresa ativa (protegida contra undefined enquanto o Supabase carrega a lista)
  const activeCompany =
    companies.find((c) => c.id === (currentUser?.company_id || loginCompanyId)) ||
    companies[0];

  if (authChecking) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-slate-50 text-slate-700 gap-3">
        <div className="w-9 h-9 border-3 border-[#0043FF] border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-semibold text-slate-500">
          Validando sessão no Supabase...
        </p>
      </div>
    );
  }

  if (!isLoggedIn || !currentUser) {
    return (
      <Login
        users={users}
        companies={companies}
        revocationNotice={revocationNotice}
        onDismissRevocation={clearRevocationNotice}
        onLoginSuccess={(user) => {
          handleLoginSuccess(user);
          setCurrentTab("dashboard");
        }}
      />
    );
  }

  const activeCompanyId = activeCompany?.id || currentUser.company_id || loginCompanyId;

  const isSuperAdminUser =
    currentUser.role === UserRole.SUPER_ADMIN ||
    (currentUser.role as string) === "super_admin";

  return (
    <div className="h-screen w-full flex flex-col bg-slate-50 font-sans text-slate-800 antialiased selection:bg-[#0043FF] selection:text-white overflow-hidden">
      {/* Decorative background effects */}
      <FallingSwirlSnowflakes />

      {/* Barra Fixa de Modo Suporte para Super Admin (Previne alterações no cliente errado) */}
      {isSuperAdminUser && activeCompany && (
        <div className="bg-slate-900 text-white px-4 py-1.5 text-[11px] border-b border-purple-500/40 flex flex-wrap items-center justify-between gap-2 shrink-0 z-40">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-600/30 border border-purple-400/40 text-purple-200 font-black uppercase text-[9px] tracking-wider shrink-0">
              <Shield className="w-3 h-3" /> Modo Suporte
            </span>
            <span className="text-slate-300 truncate">
              Ambiente ativo:{" "}
              <strong className="text-white">{activeCompany.name}</strong>
              {activeCompany.domain ? (
                <span className="text-slate-400 font-mono ml-1.5">({activeCompany.domain})</span>
              ) : null}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Alternar organização em modo suporte"
              value={activeCompany.id}
              onChange={(e) => {
                switchCompany(e.target.value, "Troca rápida pela barra de Modo Suporte");
                setLoginCompanyId(e.target.value);
              }}
              className="bg-slate-800 border border-slate-700 text-white text-[11px] font-bold rounded-lg px-2 py-1 focus:outline-none focus:border-purple-400 cursor-pointer"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.active === false ? "(Inativa)" : ""}
                </option>
              ))}
            </select>

            {currentTab !== "superadmin" && (
              <button
                type="button"
                onClick={() => setCurrentTab("superadmin")}
                className="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-[10px] transition cursor-pointer"
              >
                Painel Super Admin
              </button>
            )}
          </div>
        </div>
      )}

      {/* Header Bar */}
      <Header
        currentUser={currentUser}
        companies={companies}
        activeCompanyId={activeCompanyId}
        users={users}
        posts={posts}
        timeRecords={timeRecords}
        onNavigateTab={(tab) => setCurrentTab(tab)}
        onSwitchCompany={(id) => {
          switchCompany(id);
          setLoginCompanyId(id);
        }}
        onSelectCompany={(id) => {
          switchCompany(id);
          setLoginCompanyId(id);
        }}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        onOpenProfileModal={() => setIsSelfProfileOpen(true)}
        onOpenSelfProfile={() => setIsSelfProfileOpen(true)}
        onOpenSupportModal={() => setIsSupportOpen(true)}
        onOpenSupport={() => setIsSupportOpen(true)}
        onLogout={handleLogout}
        pageTheme={pageTheme}
        setPageTheme={setPageTheme}
        unreadChatCount={chatState.totalUnreadCount}
        unreadChannels={chatState.unreadChannels}
        onSelectChatChannel={(channelId) => chatState.selectChannel(channelId)}
        onMarkAllChatRead={() => chatState.markAllAsRead()}
      />

      <div className="flex-1 flex h-full w-full overflow-hidden">
        {/* Navigation Sidebar */}
        <Sidebar
          currentTab={currentTab}
          setCurrentTab={(tab) => setCurrentTab(tab)}
          onSelectTab={(tab) => setCurrentTab(tab)}
          isOnboarding={isOnboarding}
          setIsOnboarding={setIsOnboarding}
          currentUser={currentUser}
          timeRecords={timeRecords}
          unreadChatCount={chatState.totalUnreadCount}
          unreadChannels={chatState.unreadChannels}
        />

        {/* Main Content View Container */}
        <main className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <React.Suspense
            fallback={
              <div className="flex items-center justify-center py-16 text-sm text-slate-400">
                Carregando módulo...
              </div>
            }
          >
            <AnimatePresence mode="wait">
            {currentTab === "dashboard" && (
              <Dashboard
                key="dashboard"
                currentUser={currentUser}
                companies={companies}
                activeCompanyId={activeCompanyId}
                users={users}
                invitations={invitations}
                posts={posts}
                trainings={trainings}
                onNavigateTab={(tab) => setCurrentTab(tab)}
                onSetPointType={(type) => setInitialPointType(type)}
              />
            )}

            {currentTab === "mural" && (
              <Mural
                key="mural"
                currentUser={currentUser}
                users={users}
                posts={posts}
                activeCompanyId={activeCompanyId}
                onAddPost={addPost}
                onUpdatePost={updatePost}
                onDeletePost={deletePost}
              />
            )}

            {currentTab === "chat" && (
              <ChatPage
                key="chat"
                currentUser={currentUser}
                allUsers={users}
                chatState={chatState}
              />
            )}

            {currentTab === "ponto" && (
              <Ponto
                key="ponto"
                currentUser={currentUser}
                timeRecords={timeRecords}
                auditLogs={auditLogs}
                onAddAuditLog={(log) => setAuditLogs((prev) => [log, ...prev])}
                activeCompanyId={activeCompanyId}
                activeCompany={activeCompany}
                users={users}
                initialPointType={initialPointType}
                onAddRecord={addRecord}
                onUpdateRecord={updateRecord}
                onDeleteRecord={deleteRecord}
              />
            )}

            {currentTab === "ferias" && (
              <Ferias
                key="ferias"
                currentUser={currentUser}
                users={users}
              />
            )}

            {currentTab === "funcionarios" && canAccessGestao(currentUser) && (
              <Funcionarios
                key="funcionarios"
                currentUser={currentUser}
                users={users}
                invitations={invitations}
                posts={posts}
                activeCompanyId={activeCompanyId}
                activeCompany={activeCompany}
                onAddUser={addUser}
                onUpdateUser={updateUser}
                onUnlockUser={unlockUser}
                onDeleteUser={(userId) => setDeletingUserId(userId)}
                onAddInvitation={addInvitation}
                onResendInvitation={resendInvitation}
                onRevokeInvitation={revokeInvitation}
                onSyncDatabase={syncFromDatabase}
                onEditUserClick={(user) => setEditingUser(user)}
                onOpenOnboardingForUser={(target) => {
                  setOnboardingTargetUser(target);
                  setCurrentTab("onboarding");
                }}
              />
            )}

            {currentTab === "folha" && canAccessGestao(currentUser) && (
              <FolhaPagamento
                key="folha"
                currentUser={currentUser}
                activeCompany={activeCompany}
                allUsers={users}
                timeRecords={timeRecords}
                onEditUserClick={(user) => setEditingUser(user)}
                onOpenOnboardingForUser={(target) => {
                  setOnboardingTargetUser(target);
                  setCurrentTab("onboarding");
                }}
                onNavigateToPonto={() => setCurrentTab("ponto")}
              />
            )}

            {currentTab === "pdi" && (
              <PDI
                key="pdi"
                currentUser={currentUser}
                goals={goals}
                trainings={trainings}
              />
            )}

            {currentTab === "onboarding" && canAccessGestao(currentUser) && (
              <Onboarding
                key="onboarding"
                currentUser={currentUser}
                users={users}
                targetUser={onboardingTargetUser}
                activeCompany={activeCompany}
                onUpdateUser={updateUser}
                onBackToGestao={() => setCurrentTab("funcionarios")}
                onStartBuddyChat={async (buddy) => {
                  await chatState.startDirectMessage(buddy);
                  setCurrentTab("chat");
                }}
              />
            )}

            {currentTab === "flowai" && (
              <FlowAI
                key="flowai"
                currentUser={currentUser}
                activeCompany={activeCompany}
                companies={companies}
                users={users}
                onSwitchCompany={(id) => {
                  switchCompany(id);
                  setLoginCompanyId(id);
                }}
              />
            )}

            {currentTab === "superadmin" &&
              (currentUser.role === UserRole.SUPER_ADMIN ||
                (currentUser.role as string) === "super_admin") && (
              <SuperAdmin
                key="superadmin"
                companies={companies}
                users={users}
                onAddCompany={addCompany}
                onUpdateCompany={updateCompany}
                activeCompanyId={activeCompanyId}
                onSwitchCompany={(id) => {
                  switchCompany(id);
                  setLoginCompanyId(id);
                }}
                onNavigateTab={(tab) => setCurrentTab(tab)}
              />
            )}

            {currentTab === "configuracoes" && (
              <Configuracoes
                key="configuracoes"
                currentUser={currentUser}
                activeCompany={activeCompany}
                companies={companies}
                activeCompanyId={activeCompanyId}
                onSwitchCompany={(id) => switchCompany(id)}
                onSyncDatabase={syncFromDatabase}
                users={users}
              />
            )}

            {currentTab === "lgpd" && (
              <LGPDPortal
                key="lgpd"
                currentUser={currentUser}
              />
            )}
            </AnimatePresence>
          </React.Suspense>
        </main>
      </div>

      {/* Consentimento & Privacidade LGPD */}
      <LGPDConsentModal
        currentUser={currentUser}
        onOpenPortal={() => setCurrentTab("lgpd")}
      />

      {/* Global Modals */}
      <SelfProfileModal
        isOpen={isSelfProfileOpen}
        onClose={() => setIsSelfProfileOpen(false)}
        currentUser={currentUser}
        users={users}
        onUpdateUser={async (updated) => {
          const res = await updateUser(updated);
          if (res.ok) {
            const persisted = res.user || updated;
            // Preserva company_id ativo caso o Super Admin esteja em Modo Suporte
            setCurrentUser((prev) =>
              prev
                ? {
                    ...persisted,
                    company_id: prev.company_id || persisted.company_id
                  }
                : persisted
            );
          }
          return res;
        }}
      />

      <EditUserModal
        isOpen={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        user={editingUser}
        onSave={async (updated) => {
          const res = await updateUser(updated);
          if (res.ok && currentUser && updated.id === currentUser.id) {
            const persisted = res.user || updated;
            setCurrentUser((prev) =>
              prev
                ? {
                    ...persisted,
                    company_id: prev.company_id || persisted.company_id
                  }
                : persisted
            );
          }
          return res;
        }}
      />

      {/* Regra 3: Obrigatoriedade de Definir Senha no Primeiro Acesso ou após Redefinição */}
      <ForcePasswordChangeModal
        isOpen={Boolean(currentUser && currentUser.mustChangePassword)}
        user={currentUser}
        onPasswordChanged={(updated) => {
          updateUser(updated);
          setCurrentUser(updated);
        }}
      />

      <SupportModal
        isOpen={isSupportOpen}
        onClose={() => setIsSupportOpen(false)}
      />

      <ConfirmModal
        isOpen={Boolean(deletingUserId)}
        onClose={() => setDeletingUserId(null)}
        onConfirm={() => {
          if (deletingUserId) {
            deleteUser(deletingUserId);
            setDeletingUserId(null);
          }
        }}
        title="Excluir Colaborador"
        message="Tem certeza que deseja excluir este colaborador? Esta ação revogará todos os acessos do usuário nesta empresa."
        confirmText="Confirmar Exclusão"
      />

      {/* Aba Discreta de Chat Estilo Facebook no Canto Inferior Direito (visível fora da tela cheia do Chat) */}
      {currentTab !== "chat" && (
        <FloatingChatDock
          currentUser={currentUser}
          allUsers={users}
          channels={chatState.channels}
          activeChannel={chatState.activeChannel}
          activeChannelId={chatState.activeChannelId}
          messagesMap={chatState.messagesMap}
          totalUnreadCount={chatState.totalUnreadCount}
          latestToast={chatState.latestToast}
          dockMode={floatingChatMode}
          onDockModeChange={setFloatingChatMode}
          onSelectChannel={(channelId) => chatState.selectChannel(channelId)}
          onSendMessage={(content, attachmentUrl, targetChannelId) =>
            chatState.sendMessage(content, attachmentUrl, targetChannelId)
          }
          onStartDirectMessage={(target) => chatState.startDirectMessage(target)}
          onMarkAllAsRead={() => chatState.markAllAsRead()}
          onDismissToast={chatState.dismissToast}
          onOpenFullChat={(channelId) => {
            if (channelId) {
              chatState.selectChannel(channelId);
            }
            setFloatingChatMode("collapsed");
            setCurrentTab("chat");
          }}
        />
      )}
    </div>
  );
}

export default App;
