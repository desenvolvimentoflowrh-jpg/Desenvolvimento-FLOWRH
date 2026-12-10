import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { ChatChannel, ChatMessage, ChatNotificationToast } from "../types/chat";
import { UserProfile } from "../types";
import { supabase, isSupabaseConfigured } from "../services/supabase";
import {
  apiFetch,
  getAuthenticatedStreamUrl,
  getSessionToken
} from "../services/apiClient";

// Subtle notification sound via Web Audio API
function playChatNotificationSound() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12); // A5
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Ignore audio context restriction if user hasn't interacted yet
  }
}

type IncomingChatMessage = ChatMessage & {
  client_temp_id?: string;
  channel_type?: "direct" | "group";
  channel_participants?: string[];
};

/**
 * Garante que cada colaborador apareça em no máximo 1 conversa direta (DM)
 * e filtra qualquer DM privado que não pertença ao usuário logado.
 */
function deduplicateChannelsForUser(
  list: ChatChannel[],
  currentUserEmail: string
): ChatChannel[] {
  const me = currentUserEmail.trim().toLowerCase();
  if (!me) return list;

  const groups: ChatChannel[] = [];
  const dmByOtherEmail = new Map<string, ChatChannel>();

  for (const ch of list) {
    if (ch.type !== "direct") {
      if (!groups.some((g) => g.id === ch.id)) {
        groups.push(ch);
      }
      continue;
    }

    const normalizedParts = Array.from(
      new Set((ch.participants || []).map((p) => String(p || "").trim().toLowerCase()).filter(Boolean))
    );
    if (!normalizedParts.includes(me)) continue;

    const otherEmail = normalizedParts.find((p) => p !== me);
    if (!otherEmail) continue;

    const normalizedChannel: ChatChannel = {
      ...ch,
      participants: normalizedParts
    };

    const existing = dmByOtherEmail.get(otherEmail);
    if (!existing) {
      dmByOtherEmail.set(otherEmail, normalizedChannel);
    } else {
      const existingHasMsg = Boolean(existing.last_message);
      const nextHasMsg = Boolean(normalizedChannel.last_message);
      const existingTime = existing.last_message?.created_at
        ? new Date(existing.last_message.created_at).getTime()
        : new Date(existing.created_at).getTime();
      const nextTime = normalizedChannel.last_message?.created_at
        ? new Date(normalizedChannel.last_message.created_at).getTime()
        : new Date(normalizedChannel.created_at).getTime();

      const winner =
        nextHasMsg !== existingHasMsg
          ? nextHasMsg
            ? normalizedChannel
            : existing
          : nextTime > existingTime
          ? normalizedChannel
          : existing;

      dmByOtherEmail.set(otherEmail, {
        ...winner,
        unread_count: Math.max(existing.unread_count || 0, normalizedChannel.unread_count || 0)
      });
    }
  }

  return [...groups, ...Array.from(dmByOtherEmail.values())];
}

/**
 * Insere ou reconcilia uma mensagem de chat sem jamais criar duplicatas
 * (substitui mensagens otimistas `temp-*` quando o servidor confirma o UUID real).
 */
function upsertMessageWithoutDuplicates(
  currentList: ChatMessage[],
  incoming: IncomingChatMessage
): ChatMessage[] {
  // 1) Se já existe pelo mesmo ID real, apenas atualiza campos
  const existingByIdIdx = currentList.findIndex((m) => m.id === incoming.id);
  if (existingByIdIdx >= 0) {
    const updated = [...currentList];
    updated[existingByIdIdx] = {
      ...updated[existingByIdIdx],
      ...incoming
    };
    return updated;
  }

  // 2) Se veio client_temp_id do servidor, substitui a mensagem otimista correspondente
  if (incoming.client_temp_id) {
    const tempIdx = currentList.findIndex((m) => m.id === incoming.client_temp_id);
    if (tempIdx >= 0) {
      const updated = [...currentList];
      const { client_temp_id: _ignored, ...cleanIncoming } = incoming;
      updated[tempIdx] = cleanIncoming;
      return updated;
    }
  }

  // 3) Fallback de reconciliação (ex.: evento vindo via Supabase Realtime sem client_temp_id):
  // substitui qualquer mensagem otimista `temp-` do mesmo remetente com mesmo texto enviada nos últimos 15s
  const incomingEmail = (incoming.sender_email || "").toLowerCase();
  const incomingTime = new Date(incoming.created_at || Date.now()).getTime();
  const matchingOptimisticIdx = currentList.findIndex((m) => {
    if (!m.id.startsWith("temp-")) return false;
    if ((m.sender_email || "").toLowerCase() !== incomingEmail) return false;
    if ((m.content || "").trim() !== (incoming.content || "").trim()) return false;
    const diff = Math.abs(incomingTime - new Date(m.created_at).getTime());
    return diff < 15_000;
  });

  if (matchingOptimisticIdx >= 0) {
    const updated = [...currentList];
    const { client_temp_id: _ignored, ...cleanIncoming } = incoming;
    updated[matchingOptimisticIdx] = cleanIncoming;
    return updated;
  }

  const { client_temp_id: _ignored, ...cleanIncoming } = incoming;
  return [...currentList, cleanIncoming];
}

export function useChat(currentUser: UserProfile | null, isViewingChat: boolean = false) {
  const userEmail = (currentUser?.email || "").toLowerCase();
  const userCompanyId = currentUser?.company_id || "";

  const [channels, setChannels] = useState<ChatChannel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>("");
  const [messagesMap, setMessagesMap] = useState<Record<string, ChatMessage[]>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [latestToast, setLatestToast] = useState<ChatNotificationToast | null>(null);

  const activeChannelRef = useRef(activeChannelId);
  activeChannelRef.current = activeChannelId;

  const isViewingChatRef = useRef(isViewingChat);
  isViewingChatRef.current = isViewingChat;

  const channelsRef = useRef(channels);
  channelsRef.current = channels;

  // Limpa chaves antigas de mock/localStorage que causavam canais fantasmas
  useEffect(() => {
    try {
      localStorage.removeItem("flow_rh_chat_messages_v3");
      localStorage.removeItem("flow_rh_chat_channels_v3");
    } catch {
      // ignore
    }
  }, []);

  // Limpa estado ao deslogar ou trocar usuário
  useEffect(() => {
    if (!userEmail) {
      setChannels([]);
      setActiveChannelId("");
      setMessagesMap({});
      setLatestToast(null);
    }
  }, [userEmail]);

  // Mark a channel as read for current user (both in UI state and Server)
  const markChannelAsRead = useCallback(
    async (channelId: string) => {
      if (!channelId || !userEmail) return;

      setChannels((prev) =>
        prev.map((c) => {
          if (c.id !== channelId) return c;
          const nextUnreadBy = { ...(c.unread_by || {}), [userEmail]: 0 };
          return { ...c, unread_count: 0, unread_by: nextUnreadBy };
        })
      );

      setMessagesMap((prev) => {
        const list = prev[channelId];
        if (!list) return prev;
        return {
          ...prev,
          [channelId]: list.map((m) => {
            const readBy = Array.isArray(m.read_by) ? m.read_by : [];
            if (readBy.includes(userEmail)) return m;
            return { ...m, read_by: [...readBy, userEmail] };
          }),
        };
      });

      try {
        await apiFetch(`/api/chat/channels/${encodeURIComponent(channelId)}/read`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: userEmail }),
        });
      } catch {
        // ignore
      }
    },
    [userEmail]
  );

  // Mark all channels as read for current user
  const markAllAsRead = useCallback(async () => {
    if (!userEmail) return;

    setChannels((prev) =>
      prev.map((c) => ({
        ...c,
        unread_count: 0,
        unread_by: { ...(c.unread_by || {}), [userEmail]: 0 },
      }))
    );
    setLatestToast(null);

    try {
      await apiFetch("/api/chat/read-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: userEmail }),
      });
    } catch {
      // ignore
    }
  }, [userEmail]);

  // Fetch channels & messages exclusivamente via API autenticada do servidor (fonte única no Supabase)
  const fetchDatabaseChat = useCallback(async () => {
    if (!userEmail || !getSessionToken()) return;
    setLoading(true);
    try {
      const companyQuery = userCompanyId
        ? `&companyId=${encodeURIComponent(userCompanyId)}`
        : "";
      const [chanRes, msgRes] = await Promise.all([
        apiFetch(`/api/chat/channels?email=${encodeURIComponent(userEmail)}${companyQuery}`),
        apiFetch(
          `/api/chat/messages${
            userCompanyId ? `?companyId=${encodeURIComponent(userCompanyId)}` : ""
          }`
        ),
      ]);

      if (chanRes.ok) {
        const chanData = await chanRes.json();
        const rawChannels: ChatChannel[] = Array.isArray(chanData)
          ? chanData
          : chanData?.channels || [];
        const serverChannels = deduplicateChannelsForUser(rawChannels, userEmail);
        setChannels(serverChannels);
        if (
          serverChannels.length > 0 &&
          (!activeChannelRef.current ||
            !serverChannels.some((c) => c.id === activeChannelRef.current))
        ) {
          setActiveChannelId(serverChannels[0].id);
        }
      }

      if (msgRes.ok) {
        const msgData = await msgRes.json();
        if (msgData?.messagesMap && typeof msgData.messagesMap === "object") {
          setMessagesMap(msgData.messagesMap);
        }
      }
    } catch (err) {
      console.warn("[Chat] Error syncing chat from database:", err);
    } finally {
      setLoading(false);
    }
  }, [userEmail, userCompanyId]);

  const fetchChannelMessages = useCallback(async (channelId: string) => {
    if (!channelId || channelId.startsWith("temp-") || !getSessionToken()) return;
    try {
      const res = await apiFetch(
        `/api/chat/messages?channelId=${encodeURIComponent(channelId)}`
      );
      if (res.ok) {
        const data = await res.json();
        const msgs: ChatMessage[] = Array.isArray(data) ? data : data?.messages || [];
        setMessagesMap((prev) => ({
          ...prev,
          [channelId]: msgs,
        }));
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchDatabaseChat();
  }, [fetchDatabaseChat]);

  useEffect(() => {
    if (activeChannelId) {
      fetchChannelMessages(activeChannelId);
    }
  }, [activeChannelId, fetchChannelMessages]);

  // Se o usuário abrir o chat (tela cheia ou dock inferior) na conversa ativa, marca como lida
  useEffect(() => {
    if (isViewingChat && activeChannelId) {
      const activeChan = channelsRef.current.find((c) => c.id === activeChannelId);
      if (activeChan && (activeChan.unread_count || 0) > 0) {
        markChannelAsRead(activeChannelId);
      }
      setLatestToast((prev) => (prev?.channelId === activeChannelId ? null : prev));
    }
  }, [isViewingChat, activeChannelId, markChannelAsRead]);

  // Handler idempotente para mensagens recebidas via SSE ou Supabase Realtime
  const handleIncomingMessage = useCallback(
    (rawMsg: IncomingChatMessage) => {
      if (!userEmail || !rawMsg?.id || !rawMsg?.channel_id) return;
      const newMsg: IncomingChatMessage = {
        ...rawMsg,
        sender_email: (rawMsg.sender_email || "").toLowerCase(),
      };
      const isFromMe = newMsg.sender_email === userEmail;
      const isViewingThisChannel =
        isViewingChatRef.current && activeChannelRef.current === newMsg.channel_id;

      // 1) Atualiza mensagens de forma 100% idempotente (sem duplicar otimistas nem reais)
      let wasAlreadyInList = false;
      setMessagesMap((prev) => {
        const currentList = prev[newMsg.channel_id] || [];
        if (currentList.some((m) => m.id === newMsg.id)) {
          wasAlreadyInList = true;
          return prev;
        }
        return {
          ...prev,
          [newMsg.channel_id]: upsertMessageWithoutDuplicates(currentList, newMsg),
        };
      });

      // Evita duplicar som/notificação/contador caso SSE + Supabase Realtime entreguem o mesmo UUID
      if (wasAlreadyInList) return;

      // Se o servidor enviou os participantes do canal no evento SSE e o usuário atual NÃO faz parte do DM, ignora totalmente
      if (
        rawMsg.channel_type === "direct" &&
        Array.isArray(rawMsg.channel_participants) &&
        !rawMsg.channel_participants.some((p) => String(p).toLowerCase() === userEmail)
      ) {
        return;
      }

      const targetChannel = channelsRef.current.find((c) => c.id === newMsg.channel_id);

      // Se o canal ainda não estava na lista local, apenas sincroniza do servidor (só injeta imediatamente se confirmado que pertence ao usuário)
      if (!targetChannel) {
        const confirmedParticipant =
          Array.isArray(rawMsg.channel_participants) &&
          rawMsg.channel_participants.some((p) => String(p).toLowerCase() === userEmail);

        if (!confirmedParticipant) {
          fetchDatabaseChat();
          return;
        }

        const synthesizedChannel: ChatChannel = {
          id: newMsg.channel_id,
          company_id: userCompanyId,
          type: rawMsg.channel_type || "direct",
          name: newMsg.sender_name || newMsg.sender_email.split("@")[0] || "Colaborador",
          avatar: newMsg.sender_avatar,
          created_at: newMsg.created_at || new Date().toISOString(),
          participants: rawMsg.channel_participants || Array.from(new Set([userEmail, newMsg.sender_email])),
          last_message: newMsg,
          unread_count: isFromMe || isViewingThisChannel ? 0 : 1,
        };
        setChannels((prev) =>
          deduplicateChannelsForUser(
            prev.some((c) => c.id === newMsg.channel_id) ? prev : [synthesizedChannel, ...prev],
            userEmail
          )
        );
        fetchDatabaseChat();
      } else {
        const isUserInChannel =
          targetChannel.participants.some((p) => p.toLowerCase() === userEmail) ||
          (targetChannel.type === "group" &&
            (!targetChannel.company_id || targetChannel.company_id === userCompanyId));

        if (!isUserInChannel) return;

        setChannels((prev) =>
          prev.map((c) => {
            if (c.id !== newMsg.channel_id) return c;
            const nextCount =
              isFromMe || isViewingThisChannel ? 0 : (c.unread_count || 0) + 1;
            return {
              ...c,
              last_message: newMsg,
              unread_count: nextCount,
            };
          })
        );
      }

      if (isViewingThisChannel && !isFromMe) {
        markChannelAsRead(newMsg.channel_id);
      } else if (!isFromMe) {
        playChatNotificationSound();
        const senderDisplay =
          newMsg.sender_name || newMsg.sender_email.split("@")[0] || "Colaborador";
        const chanName =
          targetChannel?.type === "group"
            ? targetChannel.name || "Grupo do Setor"
            : senderDisplay;

        setLatestToast({
          id: `toast-${newMsg.id}`,
          channelId: newMsg.channel_id,
          channelName: chanName,
          channelType: targetChannel?.type || "direct",
          senderName: senderDisplay,
          senderEmail: newMsg.sender_email,
          senderAvatar: newMsg.sender_avatar,
          content: newMsg.content || "📎 Enviou um anexo",
          createdAt: newMsg.created_at,
        });
      }
    },
    [userEmail, userCompanyId, markChannelAsRead, fetchDatabaseChat]
  );

  // Real-time Server-Sent Events (SSE) subscription
  useEffect(() => {
    if (!userEmail || !getSessionToken()) return;
    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource(getAuthenticatedStreamUrl("/api/realtime/stream"));
      eventSource.onmessage = (e) => {
        try {
          const parsed = JSON.parse(e.data);
          const eventType = parsed.event || parsed.type;
          const eventPayload = parsed.payload || parsed.data;

          if (eventType === "chat:message_created" && eventPayload) {
            handleIncomingMessage(eventPayload as IncomingChatMessage);
          } else if (eventType === "chat:channel_created" && eventPayload) {
            const newChan: ChatChannel = eventPayload;
            const isParticipant =
              Array.isArray(newChan.participants) &&
              newChan.participants.some((p) => p.toLowerCase() === userEmail);
            const isSameCompanyGroup =
              newChan.type === "group" &&
              (!newChan.company_id || newChan.company_id === userCompanyId);

            if (isParticipant || isSameCompanyGroup) {
              setChannels((prev) =>
                deduplicateChannelsForUser(
                  prev.some((c) => c.id === newChan.id) ? prev : [newChan, ...prev],
                  userEmail
                )
              );
            }
          } else if (eventType === "chat:channel_read" && eventPayload) {
            const { channel_id, email } = eventPayload;
            if (email && channel_id) {
              const emailNorm = String(email).toLowerCase();
              setMessagesMap((prev) => {
                const list = prev[channel_id];
                if (!list) return prev;
                return {
                  ...prev,
                  [channel_id]: list.map((m) => {
                    const readBy = Array.isArray(m.read_by) ? m.read_by : [];
                    if (readBy.includes(emailNorm)) return m;
                    return { ...m, read_by: [...readBy, emailNorm] };
                  }),
                };
              });
            }
          }
        } catch {
          // ignore malformed event
        }
      };
    } catch (err) {
      console.warn("[Chat] SSE connection error:", err);
    }

    return () => {
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [userEmail, userCompanyId, handleIncomingMessage]);

  // Supabase Realtime Subscription (fallback idempotente; handleIncomingMessage deduplica por ID)
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !userEmail) return;

    const channelName = `public:chat_messages_global:${userEmail}`;
    try {
      const existing = supabase
        .getChannels()
        .find((c) => c.topic === `realtime:${channelName}`);
      if (existing) {
        supabase.removeChannel(existing);
      }
    } catch {
      // ignore
    }

    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "chat_messages",
        },
        (payload) => {
          handleIncomingMessage(payload.new as IncomingChatMessage);
        }
      )
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch {
        // ignore
      }
    };
  }, [userEmail, handleIncomingMessage]);

  // Auto-hide toast after 10 seconds
  useEffect(() => {
    if (!latestToast) return;
    const timer = setTimeout(() => {
      setLatestToast(null);
    }, 10000);
    return () => clearTimeout(timer);
  }, [latestToast]);

  // Seleciona canal, garante carregamento de mensagens e marca como lido
  const selectChannel = useCallback(
    (channelId: string) => {
      if (!channelId) return;
      setActiveChannelId(channelId);
      markChannelAsRead(channelId);
      fetchChannelMessages(channelId);
      if (!channelsRef.current.some((c) => c.id === channelId)) {
        fetchDatabaseChat();
      }
      setLatestToast((prev) => (prev?.channelId === channelId ? null : prev));
    },
    [markChannelAsRead, fetchChannelMessages, fetchDatabaseChat]
  );

  // Envia mensagem EXCLUSIVAMENTE pela API do servidor (persiste 1x no Supabase + reconcilia otimista sem duplicar)
  const sendMessage = useCallback(
    async (content: string, attachmentUrl?: string, targetChannelId?: string) => {
      const chanId = targetChannelId || activeChannelRef.current;
      if ((!content.trim() && !attachmentUrl) || !chanId || !currentUser) return;

      const tempId = `temp-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const optimisticMsg: ChatMessage = {
        id: tempId,
        channel_id: chanId,
        sender_email: currentUser.email.toLowerCase(),
        sender_name: currentUser.name,
        sender_avatar: currentUser.avatar,
        content: content.trim() || (attachmentUrl ? "📎 Anexo enviado" : ""),
        attachment_url: attachmentUrl,
        read_by: [currentUser.email.toLowerCase()],
        created_at: new Date().toISOString(),
      };

      // Atualiza otimisticamente para resposta instantânea na interface
      setMessagesMap((prev) => ({
        ...prev,
        [chanId]: upsertMessageWithoutDuplicates(prev[chanId] || [], optimisticMsg),
      }));

      setChannels((prev) =>
        prev.map((c) =>
          c.id === chanId ? { ...c, last_message: optimisticMsg, unread_count: 0 } : c
        )
      );

      try {
        const res = await apiFetch("/api/chat/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            channel_id: chanId,
            content: optimisticMsg.content,
            attachment_url: attachmentUrl || undefined,
            client_temp_id: tempId,
          }),
        });

        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          const savedMsg: IncomingChatMessage | undefined = data?.message;
          if (savedMsg?.id) {
            setMessagesMap((prev) => ({
              ...prev,
              [chanId]: upsertMessageWithoutDuplicates(prev[chanId] || [], {
                ...savedMsg,
                client_temp_id: tempId,
              }),
            }));
            setChannels((prev) =>
              prev.map((c) =>
                c.id === chanId ? { ...c, last_message: savedMsg, unread_count: 0 } : c
              )
            );
          }
        } else {
          // Remove otimista em caso de erro do servidor
          setMessagesMap((prev) => ({
            ...prev,
            [chanId]: (prev[chanId] || []).filter((m) => m.id !== tempId),
          }));
        }
      } catch (err) {
        console.warn("[Chat] Error saving message to server API:", err);
        setMessagesMap((prev) => ({
          ...prev,
          [chanId]: (prev[chanId] || []).filter((m) => m.id !== tempId),
        }));
      }
    },
    [currentUser]
  );

  // Cria ou reutiliza canal EXCLUSIVAMENTE pela API do servidor (sem duplicar no Supabase!)
  const createChannel = useCallback(
    async (
      type: "direct" | "group",
      name: string,
      participantEmails: string[],
      sectorId?: string,
      sectorName?: string,
      avatar?: string
    ) => {
      if (!currentUser) return null;
      const allParticipants = Array.from(
        new Set([...participantEmails, currentUser.email].map((e) => e.toLowerCase()))
      );

      // Reutiliza DM já existente localmente
      if (type === "direct" && allParticipants.length === 2) {
        const existingDM = channelsRef.current.find(
          (c) =>
            c.type === "direct" &&
            c.participants.length === 2 &&
            allParticipants.every((email) =>
              c.participants.some((p) => p.toLowerCase() === email)
            )
        );
        if (existingDM) {
          selectChannel(existingDM.id);
          return existingDM;
        }
      }

      try {
        const res = await apiFetch("/api/chat/channels", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            company_id: currentUser.company_id,
            type,
            name: type === "direct" ? name : name || "Novo Grupo",
            participants: allParticipants,
            sector_id: sectorId,
            sector_name: sectorName,
            avatar,
          }),
        });

        if (res.ok) {
          const json = await res.json();
          const savedChan: ChatChannel | undefined = json?.channel || json;
          if (savedChan?.id) {
            setChannels((prev) =>
              deduplicateChannelsForUser(
                prev.some((c) => c.id === savedChan.id)
                  ? prev.map((c) => (c.id === savedChan.id ? savedChan : c))
                  : [savedChan, ...prev],
                userEmail
              )
            );
            setActiveChannelId(savedChan.id);
            fetchChannelMessages(savedChan.id);
            return savedChan;
          }
        }
      } catch (err) {
        console.warn("[Chat] Error saving channel to server API:", err);
      }

      return null;
    },
    [currentUser, selectChannel, fetchChannelMessages]
  );

  // Quick helper to open or create a 1-on-1 DM with any company collaborator
  const startDirectMessage = useCallback(
    async (targetUser: UserProfile) => {
      if (
        !currentUser ||
        !targetUser ||
        targetUser.email.toLowerCase() === currentUser.email.toLowerCase()
      ) {
        return null;
      }
      return createChannel(
        "direct",
        targetUser.name,
        [targetUser.email],
        undefined,
        undefined,
        targetUser.avatar
      );
    },
    [currentUser, createChannel]
  );

  const companyChannels = useMemo(
    () =>
      channels.filter(
        (c) => !c.company_id || !userCompanyId || c.company_id === userCompanyId
      ),
    [channels, userCompanyId]
  );

  const unreadChannels = useMemo(
    () => companyChannels.filter((c) => (c.unread_count || 0) > 0),
    [companyChannels]
  );

  const totalUnreadCount = useMemo(
    () => companyChannels.reduce((acc, c) => acc + (c.unread_count || 0), 0),
    [companyChannels]
  );

  const activeChannel =
    companyChannels.find((c) => c.id === activeChannelId) || companyChannels[0];
  const currentMessages = activeChannel ? messagesMap[activeChannel.id] || [] : [];

  return {
    channels: companyChannels,
    activeChannel,
    activeChannelId,
    selectChannel,
    messages: currentMessages,
    messagesMap,
    sendMessage,
    createChannel,
    startDirectMessage,
    markChannelAsRead,
    markAllAsRead,
    fetchChannelMessages,
    refreshChat: fetchDatabaseChat,
    totalUnreadCount,
    unreadChannels,
    latestToast,
    dismissToast: () => setLatestToast(null),
    loading,
  };
}
