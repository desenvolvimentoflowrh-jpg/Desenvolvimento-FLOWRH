import React, { useState, useRef, useEffect, useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  MessageSquare,
  ChevronUp,
  ChevronDown,
  Maximize2,
  Minus,
  ArrowLeft,
  Send,
  Search,
  Hash,
  X,
  CheckCheck,
  Users
} from "lucide-react";
import { UserProfile } from "../../types";
import { ChatChannel, ChatMessage, ChatNotificationToast } from "../../types/chat";
import { useUserPresence } from "../../hooks/useUserPresence";
import { AvatarWithStatus } from "../AvatarWithStatus";
import { PRESENCE_STATUS_CONFIG } from "../../types/presence";

export type FloatingChatDockMode = "collapsed" | "list" | "conversation";

interface FloatingChatDockProps {
  currentUser: UserProfile;
  allUsers: UserProfile[];
  channels: ChatChannel[];
  activeChannel?: ChatChannel;
  activeChannelId: string;
  messagesMap: Record<string, ChatMessage[]>;
  totalUnreadCount: number;
  latestToast: ChatNotificationToast | null;
  dockMode: FloatingChatDockMode;
  onDockModeChange: (mode: FloatingChatDockMode) => void;
  onSelectChannel: (channelId: string) => void;
  onSendMessage: (content: string, attachmentUrl?: string, targetChannelId?: string) => void;
  onStartDirectMessage: (targetUser: UserProfile) => Promise<ChatChannel | null | undefined>;
  onMarkAllAsRead: () => void;
  onDismissToast: () => void;
  onOpenFullChat: (channelId?: string) => void;
}

export const FloatingChatDock: React.FC<FloatingChatDockProps> = ({
  currentUser,
  allUsers,
  channels,
  activeChannel,
  activeChannelId,
  messagesMap,
  totalUnreadCount,
  latestToast,
  dockMode,
  onDockModeChange,
  onSelectChannel,
  onSendMessage,
  onStartDirectMessage,
  onMarkAllAsRead,
  onDismissToast,
  onOpenFullChat
}) => {
  const { currentStatus, getUserPresence } = useUserPresence(currentUser);
  const [searchTerm, setSearchTerm] = useState("");
  const [listTab, setListTab] = useState<"conversas" | "colegas">("conversas");
  const [replyText, setReplyText] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const liveCurrentUser =
    allUsers.find((u) => u.id === currentUser.id) || currentUser;

  const getDMUser = (channel?: ChatChannel): UserProfile | undefined => {
    if (!channel || channel.type !== "direct") return undefined;
    const otherEmail = channel.participants.find(
      (e) => e.toLowerCase() !== currentUser.email.toLowerCase()
    );
    return allUsers.find((u) => u.email.toLowerCase() === otherEmail?.toLowerCase());
  };

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || activeChannel,
    [channels, activeChannelId, activeChannel]
  );

  const currentMessages = selectedChannel
    ? messagesMap[selectedChannel.id] || []
    : [];

  // Auto-scroll ao abrir conversa ou receber nova mensagem
  useEffect(() => {
    if (dockMode === "conversation") {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [dockMode, currentMessages.length, selectedChannel?.id]);

  // Foca campo de resposta ao abrir conversa
  useEffect(() => {
    if (dockMode === "conversation") {
      setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [dockMode, selectedChannel?.id]);

  const sortedChannels = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return [...channels]
      .filter((c) => {
        if (!term) return true;
        const dm = getDMUser(c);
        return (
          (c.name || "").toLowerCase().includes(term) ||
          (c.sector_name || "").toLowerCase().includes(term) ||
          (dm?.name || "").toLowerCase().includes(term) ||
          (dm?.department || "").toLowerCase().includes(term)
        );
      })
      .sort((a, b) => {
        const unreadDiff = (b.unread_count || 0) - (a.unread_count || 0);
        if (unreadDiff !== 0) return unreadDiff;
        const timeA = a.last_message?.created_at
          ? new Date(a.last_message.created_at).getTime()
          : new Date(a.created_at).getTime();
        const timeB = b.last_message?.created_at
          ? new Date(b.last_message.created_at).getTime()
          : new Date(b.created_at).getTime();
        return timeB - timeA;
      });
  }, [channels, searchTerm, allUsers, currentUser.email]);

  const companyColleagues = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return allUsers.filter((u) => {
      if (u.email.toLowerCase() === currentUser.email.toLowerCase()) return false;
      if (currentUser.company_id && u.company_id && u.company_id !== currentUser.company_id) {
        return false;
      }
      if (!term) return true;
      return (
        u.name.toLowerCase().includes(term) ||
        (u.department || "").toLowerCase().includes(term) ||
        u.email.toLowerCase().includes(term)
      );
    });
  }, [allUsers, currentUser.email, currentUser.company_id, searchTerm]);

  const formatShortTime = (iso?: string) => {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  };

  const handleOpenConversation = (channelId: string) => {
    onSelectChannel(channelId);
    onDismissToast();
    onDockModeChange("conversation");
  };

  const handleStartColleagueDM = async (colleague: UserProfile) => {
    const chan = await onStartDirectMessage(colleague);
    if (chan?.id) {
      onSelectChannel(chan.id);
      onDockModeChange("conversation");
    }
  };

  const handleSendReply = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!replyText.trim() || !selectedChannel?.id) return;
    onSendMessage(replyText.trim(), undefined, selectedChannel.id);
    setReplyText("");
  };

  const activeDMUser = getDMUser(selectedChannel);
  const activeTitle =
    activeDMUser?.name || selectedChannel?.name || "Conversa Privada";
  const activeAvatar = activeDMUser?.avatar || selectedChannel?.avatar;
  const activePresence = activeDMUser
    ? getUserPresence(activeDMUser.id || activeDMUser.email)
    : "offline";

  const showToastPopup =
    Boolean(latestToast) &&
    !(dockMode === "conversation" && selectedChannel?.id === latestToast?.channelId);

  const toastSenderUser = latestToast
    ? allUsers.find(
        (u) => u.email.toLowerCase() === latestToast.senderEmail.toLowerCase()
      )
    : undefined;

  return (
    <div className="fixed bottom-0 right-4 sm:right-6 z-40 flex flex-col items-end gap-2.5 pointer-events-none">
      {/* Card clicável de nova mensagem recebida acima da aba discreta */}
      <AnimatePresence>
        {showToastPopup && latestToast && (
          <motion.div
            key={latestToast.id}
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            onClick={() => handleOpenConversation(latestToast.channelId)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleOpenConversation(latestToast.channelId);
              }
            }}
            className="pointer-events-auto w-80 sm:w-[340px] bg-white border border-slate-200/90 rounded-2xl shadow-xl p-3.5 cursor-pointer hover:border-[#0043FF]/40 transition group"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <AvatarWithStatus
                  src={toastSenderUser?.avatar || latestToast.senderAvatar}
                  alt={toastSenderUser?.name || latestToast.senderName}
                  status={
                    toastSenderUser
                      ? getUserPresence(toastSenderUser.id)
                      : "available"
                  }
                  size="md"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 bg-[#0043FF] text-white text-[9px] font-black uppercase rounded-md shrink-0">
                      Nova
                    </span>
                    <span className="text-xs font-extrabold text-slate-900 truncate">
                      {toastSenderUser?.name || latestToast.senderName}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 truncate mt-0.5">
                    {latestToast.channelType === "group"
                      ? `Em #${latestToast.channelName}`
                      : "Mensagem Direta"}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissToast();
                }}
                className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer shrink-0"
                title="Dispensar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="mt-2 text-xs text-slate-700 bg-slate-50 rounded-xl px-3 py-2 border border-slate-100 line-clamp-2">
              {latestToast.content}
            </p>

            <div className="mt-2.5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissToast();
                  onOpenFullChat(latestToast.channelId);
                }}
                className="text-[11px] font-bold text-slate-500 hover:text-[#0043FF] transition cursor-pointer"
              >
                Abrir tela cheia
              </button>
              <span className="inline-flex items-center gap-1 px-3 py-1 bg-[#0043FF] group-hover:bg-blue-700 text-white text-[11px] font-extrabold rounded-lg transition">
                <MessageSquare className="w-3 h-3" />
                <span>Responder agora</span>
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Aba Discreta / Janela de Chat Estilo Facebook no Canto Inferior Direito */}
      <div className="pointer-events-auto">
        {dockMode === "collapsed" && (
          <button
            type="button"
            onClick={() => onDockModeChange("list")}
            className="w-64 sm:w-72 bg-white hover:bg-slate-50/90 border border-b-0 border-slate-200/90 rounded-t-2xl shadow-[0_-4px_24px_rgba(15,23,42,0.10)] px-3.5 py-2.5 flex items-center justify-between gap-3 transition cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AvatarWithStatus
                src={liveCurrentUser.avatar}
                alt={liveCurrentUser.name}
                status={currentStatus}
                size="sm"
              />
              <div className="text-left min-w-0">
                <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <span>Mensagens</span>
                  {totalUnreadCount > 0 && (
                    <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 bg-rose-600 text-white text-[10px] font-black rounded-full">
                      {totalUnreadCount > 99 ? "99+" : totalUnreadCount}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {totalUnreadCount > 0
                    ? `${totalUnreadCount} ${
                        totalUnreadCount === 1 ? "mensagem pendente" : "mensagens pendentes"
                      }`
                    : "Acesso rápido às conversas"}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {totalUnreadCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse mr-1" />
              )}
              <span className="p-1 rounded-lg text-slate-500 hover:bg-slate-100">
                <ChevronUp className="w-4 h-4" />
              </span>
            </div>
          </button>
        )}

        {dockMode === "list" && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.16 }}
            className="w-80 sm:w-[340px] h-[440px] bg-white border border-b-0 border-slate-200/90 rounded-t-2xl shadow-[0_-8px_32px_rgba(15,23,42,0.14)] flex flex-col overflow-hidden"
          >
            {/* Header da lista de conversas */}
            <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-white shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <AvatarWithStatus
                  src={liveCurrentUser.avatar}
                  alt={liveCurrentUser.name}
                  status={currentStatus}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                    <span>Mensagens</span>
                    {totalUnreadCount > 0 && (
                      <span className="px-1.5 py-0.5 bg-rose-600 text-white text-[9px] font-black rounded-full">
                        {totalUnreadCount}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 font-medium">
                    Chat rápido da equipe
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {totalUnreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllAsRead}
                    className="p-1.5 text-slate-400 hover:text-[#0043FF] hover:bg-blue-50 rounded-lg transition cursor-pointer"
                    title="Marcar todas como lidas"
                  >
                    <CheckCheck className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenFullChat()}
                  className="p-1.5 text-slate-400 hover:text-[#0043FF] hover:bg-blue-50 rounded-lg transition cursor-pointer"
                  title="Abrir Chat em tela cheia"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDockModeChange("collapsed")}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  title="Minimizar"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Busca e alternância Conversas / Colegas */}
            <div className="p-2.5 border-b border-slate-100 space-y-2 bg-slate-50/50 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar conversa ou colega..."
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200/80 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0043FF]/25"
                />
              </div>

              <div className="grid grid-cols-2 gap-1 bg-slate-100/90 p-0.5 rounded-xl">
                <button
                  type="button"
                  onClick={() => setListTab("conversas")}
                  className={`py-1 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1 ${
                    listTab === "conversas"
                      ? "bg-white text-[#0043FF] shadow-2xs"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  <MessageSquare className="w-3 h-3" />
                  <span>Conversas ({sortedChannels.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setListTab("colegas")}
                  className={`py-1 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1 ${
                    listTab === "colegas"
                      ? "bg-white text-[#0043FF] shadow-2xs"
                      : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  <Users className="w-3 h-3" />
                  <span>Equipe ({companyColleagues.length})</span>
                </button>
              </div>
            </div>

            {/* Lista */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100/80">
              {listTab === "conversas" ? (
                sortedChannels.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400">
                    <MessageSquare className="w-8 h-8 text-slate-300 mb-2" />
                    <p className="text-xs font-bold text-slate-600">
                      Nenhuma conversa encontrada
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Acesse a aba Equipe para iniciar uma mensagem direta.
                    </p>
                  </div>
                ) : (
                  sortedChannels.map((chan) => {
                    const dmUser = getDMUser(chan);
                    const title = dmUser?.name || chan.name || "Conversa Privada";
                    const avatar = dmUser?.avatar || chan.avatar;
                    const unread = chan.unread_count || 0;
                    const preview =
                      chan.last_message?.content ||
                      (chan.type === "group" ? "Canal de grupo" : "Clique para conversar");
                    const timeStr = formatShortTime(
                      chan.last_message?.created_at || chan.created_at
                    );

                    return (
                      <button
                        key={chan.id}
                        type="button"
                        onClick={() => handleOpenConversation(chan.id)}
                        className={`w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left transition cursor-pointer ${
                          unread > 0
                            ? "bg-blue-50/50 hover:bg-blue-50/90"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        {chan.type === "group" ? (
                          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0043FF] to-indigo-600 text-white flex items-center justify-center shrink-0">
                            <Hash className="w-4 h-4" />
                          </div>
                        ) : (
                          <AvatarWithStatus
                            src={avatar}
                            alt={title}
                            status={
                              dmUser
                                ? getUserPresence(dmUser.id || dmUser.email)
                                : "offline"
                            }
                            size="md"
                          />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs truncate ${
                                unread > 0
                                  ? "font-extrabold text-slate-900"
                                  : "font-bold text-slate-800"
                              }`}
                            >
                              {title}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {timeStr}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span
                              className={`text-[11px] truncate ${
                                unread > 0
                                  ? "font-semibold text-slate-700"
                                  : "text-slate-500"
                              }`}
                            >
                              {preview}
                            </span>
                            {unread > 0 && (
                              <span className="min-w-[18px] h-[18px] px-1.5 bg-rose-600 text-white text-[9px] font-black rounded-full inline-flex items-center justify-center shrink-0">
                                {unread > 99 ? "99+" : unread}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )
              ) : companyColleagues.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-400">
                  <Users className="w-8 h-8 text-slate-300 mb-2" />
                  <p className="text-xs font-bold text-slate-600">
                    Nenhum colega encontrado
                  </p>
                </div>
              ) : (
                companyColleagues.map((colleague) => {
                  const status = getUserPresence(colleague.id || colleague.email);
                  return (
                    <button
                      key={colleague.id}
                      type="button"
                      onClick={() => handleStartColleagueDM(colleague)}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 transition text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarWithStatus
                          src={colleague.avatar}
                          alt={colleague.name}
                          status={status}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-800 truncate">
                            {colleague.name}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {PRESENCE_STATUS_CONFIG[status].label}
                            {colleague.department ? ` • ${colleague.department}` : ""}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-[#0043FF] bg-blue-50 px-2 py-1 rounded-lg shrink-0">
                        Conversar
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}

        {dockMode === "conversation" && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.16 }}
            className="w-80 sm:w-[360px] h-[460px] bg-white border border-b-0 border-slate-200/90 rounded-t-2xl shadow-[0_-8px_32px_rgba(15,23,42,0.16)] flex flex-col overflow-hidden"
          >
            {/* Header da conversa ativa */}
            <div className="px-3 py-2.5 bg-white border-b border-slate-200/80 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => onDockModeChange("list")}
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition cursor-pointer shrink-0"
                  title="Voltar para conversas"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>

                {selectedChannel?.type === "group" ? (
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#0043FF] to-indigo-600 text-white flex items-center justify-center shrink-0">
                    <Hash className="w-4 h-4" />
                  </div>
                ) : (
                  <AvatarWithStatus
                    src={activeAvatar}
                    alt={activeTitle}
                    status={activePresence}
                    size="sm"
                  />
                )}

                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 truncate">
                    {activeTitle}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {selectedChannel?.type === "group"
                      ? `${selectedChannel.participants.length} participantes`
                      : PRESENCE_STATUS_CONFIG[activePresence].label}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenFullChat(selectedChannel?.id)}
                  className="p-1.5 text-slate-400 hover:text-[#0043FF] hover:bg-blue-50 rounded-lg transition cursor-pointer"
                  title="Abrir na tela cheia do Chat"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDockModeChange("collapsed")}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  title="Minimizar"
                >
                  <Minus className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Histórico de Mensagens */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50/60">
              {!selectedChannel ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">
                  Selecione uma conversa para visualizar.
                </div>
              ) : currentMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 text-slate-400">
                  <MessageSquare className="w-7 h-7 text-slate-300 mb-1.5" />
                  <p className="text-xs font-bold text-slate-600">
                    Nenhuma mensagem ainda
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Envie a primeira mensagem abaixo para iniciar a conversa.
                  </p>
                </div>
              ) : (
                currentMessages.map((msg) => {
                  const isMe =
                    msg.sender_email.toLowerCase() === currentUser.email.toLowerCase();
                  const senderProfile = allUsers.find(
                    (u) => u.email.toLowerCase() === msg.sender_email.toLowerCase()
                  );
                  const senderName = isMe
                    ? "Você"
                    : senderProfile?.name ||
                      msg.sender_name ||
                      msg.sender_email.split("@")[0];
                  const senderAvatar = isMe
                    ? liveCurrentUser.avatar
                    : senderProfile?.avatar || msg.sender_avatar;
                  const timeStr = formatShortTime(msg.created_at);

                  return (
                    <div
                      key={msg.id}
                      className={`flex items-end gap-1.5 ${
                        isMe ? "justify-end" : "justify-start"
                      }`}
                    >
                      {!isMe && (
                        <img
                          src={senderAvatar}
                          alt={senderName}
                          className="w-6 h-6 rounded-full object-cover border border-white shadow-2xs shrink-0 mb-0.5"
                        />
                      )}

                      <div
                        className={`max-w-[78%] rounded-2xl px-3 py-2 text-xs shadow-2xs ${
                          isMe
                            ? "bg-[#0043FF] text-white rounded-br-sm"
                            : "bg-white border border-slate-200/80 text-slate-800 rounded-bl-sm"
                        }`}
                      >
                        {!isMe && selectedChannel.type === "group" && (
                          <div className="text-[10px] font-extrabold text-[#0043FF] mb-0.5">
                            {senderName}
                          </div>
                        )}
                        {msg.content && (
                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                            {msg.content}
                          </p>
                        )}
                        {msg.attachment_url && (
                          <img
                            src={msg.attachment_url}
                            alt="Anexo"
                            className="mt-1.5 max-h-32 rounded-lg object-cover border border-black/10"
                          />
                        )}
                        <div
                          className={`text-[9px] mt-1 text-right ${
                            isMe ? "text-blue-100" : "text-slate-400"
                          }`}
                        >
                          {timeStr}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Campo de Resposta Rápida */}
            <form
              onSubmit={handleSendReply}
              className="p-2.5 bg-white border-t border-slate-200/80 flex items-center gap-2 shrink-0"
            >
              <input
                ref={inputRef}
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={`Responder para ${activeTitle}...`}
                className="flex-1 bg-slate-100/80 border border-slate-200/80 rounded-xl px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#0043FF]"
              />
              <button
                type="submit"
                disabled={!replyText.trim() || !selectedChannel}
                className="p-2 bg-[#0043FF] hover:bg-blue-700 disabled:opacity-40 text-white rounded-xl transition cursor-pointer shrink-0"
                title="Enviar mensagem"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </motion.div>
        )}
      </div>
    </div>
  );
};
