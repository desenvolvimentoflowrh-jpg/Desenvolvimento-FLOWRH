import { useState, useEffect, useCallback } from "react";
import {
  Company,
  UserProfile,
  Invitation,
  Training,
  TimeRecord,
  PontoAuditLog,
  Post,
  Goal
} from "../types";
import {
  fetchPostsService,
  updatePostService,
  deletePostService
} from "../services/muralService";
import { supabase, isSupabaseConfigured } from "../services/supabase";
import {
  apiFetch,
  getAuthenticatedStreamUrl,
  getSessionToken,
  notifySessionRevoked
} from "../services/apiClient";

export function useHRData(isLoggedIn: boolean = false) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [trainings, setTrainings] = useState<Training[]>([]);
  const [timeRecords, setTimeRecords] = useState<TimeRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<PontoAuditLog[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);

  // Sincronização completa com o Supabase ao autenticar
  const syncFromDatabase = useCallback(async () => {
    if (!isLoggedIn || !getSessionToken()) return;

    try {
      const [dbPosts, usersRes, companiesRes, recordsRes, auditRes, invRes, goalsRes, trainingsRes] =
        await Promise.all([
          fetchPostsService(),
          apiFetch("/api/users"),
          apiFetch("/api/companies"),
          apiFetch("/api/time-records"),
          apiFetch("/api/ponto/audit-logs"),
          apiFetch("/api/invitations"),
          apiFetch("/api/goals"),
          apiFetch("/api/trainings")
        ]);

      if (dbPosts) {
        setPosts(dbPosts);
      }

      if (usersRes.ok) {
        const usersJson = await usersRes.json();
        if (Array.isArray(usersJson.users)) {
          setUsers(usersJson.users);
        }
      }

      if (companiesRes.ok) {
        const companiesJson = await companiesRes.json();
        if (Array.isArray(companiesJson)) {
          setCompanies(companiesJson);
        }
      }

      if (recordsRes.ok) {
        const recordsJson = await recordsRes.json();
        if (Array.isArray(recordsJson.records)) {
          setTimeRecords(recordsJson.records);
        }
      }

      if (auditRes.ok) {
        const auditJson = await auditRes.json();
        if (Array.isArray(auditJson.auditLogs)) {
          setAuditLogs(auditJson.auditLogs);
        }
      }

      if (invRes.ok) {
        const invJson = await invRes.json();
        if (Array.isArray(invJson.invitations)) {
          setInvitations(invJson.invitations);
        }
      }

      if (goalsRes.ok) {
        const goalsJson = await goalsRes.json();
        if (Array.isArray(goalsJson.goals)) {
          setGoals(goalsJson.goals);
        }
      }

      if (trainingsRes.ok) {
        const trainingsJson = await trainingsRes.json();
        if (Array.isArray(trainingsJson.trainings)) {
          setTrainings(trainingsJson.trainings);
        }
      }
    } catch (err) {
      console.warn("[useHRData] Erro ao sincronizar dados iniciais do Supabase:", err);
    }
  }, [isLoggedIn]);

  useEffect(() => {
    if (isLoggedIn) {
      syncFromDatabase();
    } else {
      setCompanies([]);
      setUsers([]);
      setInvitations([]);
      setTrainings([]);
      setTimeRecords([]);
      setAuditLogs([]);
      setPosts([]);
      setGoals([]);
    }
  }, [isLoggedIn, syncFromDatabase]);

  const syncUserProfilesInRelatedState = useCallback(
    (updatedProfiles: UserProfile[], previousNamesById?: Record<string, string>) => {
      if (!updatedProfiles || updatedProfiles.length === 0) return;

      const byId = new Map<string, UserProfile>();
      const byNameLower = new Map<string, UserProfile>();
      for (const u of updatedProfiles) {
        if (!u?.id) continue;
        byId.set(u.id, u);
        if (u.name) {
          byNameLower.set(u.name.trim().toLowerCase(), u);
        }
        const prevName = previousNamesById?.[u.id];
        if (prevName) {
          byNameLower.set(prevName.trim().toLowerCase(), u);
        }
      }

      setPosts((prev) =>
        prev.map((post) => {
          const author = byId.get(post.user_id);
          let commentsChanged = false;
          const nextComments = Array.isArray(post.comments)
            ? post.comments.map((c) => {
                const cAuthor =
                  (c.user_id ? byId.get(c.user_id) : undefined) ||
                  byNameLower.get((c.user_name || "").trim().toLowerCase());
                if (!cAuthor) return c;
                const nextAvatar = cAuthor.avatar || c.user_avatar;
                const nextName = cAuthor.name || c.user_name;
                if (
                  nextAvatar !== c.user_avatar ||
                  nextName !== c.user_name ||
                  c.user_id !== cAuthor.id
                ) {
                  commentsChanged = true;
                  return {
                    ...c,
                    user_id: cAuthor.id,
                    user_name: nextName,
                    user_avatar: nextAvatar
                  };
                }
                return c;
              })
            : post.comments;

          const authorChanged =
            Boolean(author) &&
            ((author!.avatar && author!.avatar !== post.user_avatar) ||
              (author!.name && author!.name !== post.user_name));

          if (!authorChanged && !commentsChanged) return post;

          return {
            ...post,
            user_avatar: author?.avatar || post.user_avatar,
            user_name: author?.name || post.user_name,
            comments: nextComments
          };
        })
      );

      setAuditLogs((prev) =>
        prev.map((log) => {
          const modifier = byId.get(log.modified_by_id);
          if (!modifier) return log;
          const nextAvatar = modifier.avatar || log.modified_by_avatar;
          const nextName = modifier.name || log.modified_by_name;
          if (nextAvatar === log.modified_by_avatar && nextName === log.modified_by_name) {
            return log;
          }
          return {
            ...log,
            modified_by_avatar: nextAvatar,
            modified_by_name: nextName
          };
        })
      );
    },
    []
  );

  // Real-Time Subscription via SSE Stream (/api/realtime/stream) + Supabase Realtime
  useEffect(() => {
    if (!isLoggedIn || !getSessionToken()) return;

    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource(getAuthenticatedStreamUrl("/api/realtime/stream"));

      eventSource.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data.event === "mural:post_created" && data.payload) {
            const incomingPost = data.payload as Post;
            setPosts((prev) => {
              if (prev.some((p) => p.id === incomingPost.id)) return prev;
              return [incomingPost, ...prev];
            });
          } else if (data.event === "mural:post_updated" && data.payload) {
            const updatedPost = data.payload as Post;
            setPosts((prev) =>
              prev.map((p) => (p.id === updatedPost.id ? updatedPost : p))
            );
          } else if (data.event === "mural:post_deleted" && data.payload?.id) {
            setPosts((prev) => prev.filter((p) => p.id !== data.payload.id));
          } else if (data.event === "users:updated" && Array.isArray(data.payload?.users)) {
            const incomingUsers = data.payload.users as UserProfile[];
            const updatedCompanyId = data.payload?.companyId as string | undefined;
            setUsers((prev) => {
              if (!updatedCompanyId) {
                return incomingUsers;
              }
              const otherCompanyUsers = prev.filter((u) => u.company_id !== updatedCompanyId);
              return [...incomingUsers, ...otherCompanyUsers];
            });
            syncUserProfilesInRelatedState(incomingUsers);
          } else if (data.event === "user:profile_synced" && data.payload?.id) {
            const { id, name, avatar, previous_name } = data.payload as {
              id: string;
              name?: string;
              avatar?: string;
              previous_name?: string;
            };
            setUsers((prev) =>
              prev.map((u) =>
                u.id === id
                  ? {
                      ...u,
                      ...(name ? { name } : {}),
                      ...(avatar ? { avatar } : {})
                    }
                  : u
              )
            );
            syncUserProfilesInRelatedState(
              [{ id, name: name || "", avatar: avatar || "" } as UserProfile],
              previous_name ? { [id]: previous_name } : undefined
            );
          } else if (data.event === "company_created" && data.payload) {
            const incomingCompany = data.payload as Company;
            setCompanies((prev) =>
              prev.some((c) => c.id === incomingCompany.id) ? prev : [incomingCompany, ...prev]
            );
          } else if (data.event === "company_updated" && data.payload) {
            const updatedCompany = data.payload as Company;
            setCompanies((prev) =>
              prev.map((c) => (c.id === updatedCompany.id ? updatedCompany : c))
            );
          } else if (data.event === "ponto:updated" && data.payload) {
            const { action, record, id, auditLog } = data.payload;
            if (action === "created" && record) {
              setTimeRecords((prev) =>
                prev.some((r) => r.id === record.id) ? prev : [record, ...prev]
              );
            } else if (action === "updated" && record) {
              setTimeRecords((prev) =>
                prev.map((r) => (r.id === record.id ? record : r))
              );
            } else if (action === "deleted" && id) {
              setTimeRecords((prev) => prev.filter((r) => r.id !== id));
              if (auditLog) {
                setAuditLogs((prev) =>
                  prev.some((l) => l.id === auditLog.id) ? prev : [auditLog, ...prev]
                );
              }
            }
          } else if (data.event === "invitations:updated" && data.payload?.invitation) {
            const inv = data.payload.invitation as Invitation;
            setInvitations((prev) => {
              const exists = prev.some((i) => i.id === inv.id);
              return exists ? prev.map((i) => (i.id === inv.id ? inv : i)) : [inv, ...prev];
            });
          } else if (data.event === "session:revoked") {
            notifySessionRevoked(
              data.payload?.reason || "Sua sessão foi encerrada pelo administrador."
            );
          }
        } catch {
          // ignore malformed event
        }
      };
    } catch (err) {
      console.warn("[useHRData] SSE stream indisponível:", err);
    }

    // Supabase Realtime subscription for posts table if configured
    let sbChannel: any = null;
    if (isSupabaseConfigured && supabase) {
      const channelName = "public:mural_posts_realtime";
      try {
        const existing = supabase.getChannels().find((c) => c.topic === `realtime:${channelName}`);
        if (existing) {
          supabase.removeChannel(existing);
        }
      } catch {
        // ignore
      }

      sbChannel = supabase
        .channel(channelName)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "posts" },
          () => {
            fetchPostsService().then((dbPosts) => {
              if (dbPosts) setPosts(dbPosts);
            });
          }
        )
        .subscribe();
    }

    return () => {
      if (eventSource) {
        eventSource.close();
      }
      if (sbChannel && supabase) {
        try {
          supabase.removeChannel(sbChannel);
        } catch {
          // ignore
        }
      }
    };
  }, [isLoggedIn, syncUserProfilesInRelatedState]);

  // CRUD helpers persisted in Database
  const addUser = async (
    newUser: UserProfile
  ): Promise<{ ok: boolean; user?: UserProfile; temporaryPassword?: string; error?: string }> => {
    const { password: _p, ...safeNewUser } = newUser;
    const normalizedNewUser: UserProfile = {
      ...safeNewUser,
      mustChangePassword: true
    };
    try {
      const res = await apiFetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(normalizedNewUser)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || "Não foi possível cadastrar o colaborador." };
      }
      const created: UserProfile = data?.user || normalizedNewUser;
      setUsers((prev) => (prev.some((u) => u.id === created.id) ? prev : [created, ...prev]));
      return { ok: true, user: created, temporaryPassword: data?.temporaryPassword };
    } catch {
      return { ok: false, error: "Erro de conexão ao salvar colaborador no servidor." };
    }
  };

  const updateUser = async (
    updatedUser: UserProfile
  ): Promise<{ ok: boolean; user?: UserProfile; error?: string }> => {
    const { password: _p, ...safeUser } = updatedUser;
    const previousUser = users.find((u) => u.id === safeUser.id);
    try {
      const res = await apiFetch(`/api/users/${encodeURIComponent(safeUser.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(safeUser)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || "Não foi possível atualizar o colaborador." };
      }
      const persisted: UserProfile = data?.user || safeUser;
      setUsers((prev) => prev.map((u) => (u.id === persisted.id ? persisted : u)));
      syncUserProfilesInRelatedState(
        [persisted],
        previousUser?.name ? { [persisted.id]: previousUser.name } : undefined
      );
      return { ok: true, user: persisted };
    } catch {
      return { ok: false, error: "Erro de conexão ao atualizar colaborador." };
    }
  };

  const unlockUser = async (
    userId: string
  ): Promise<{ ok: boolean; user?: UserProfile; error?: string }> => {
    try {
      const res = await apiFetch(`/api/users/${encodeURIComponent(userId)}/unlock`, {
        method: "POST"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || "Não foi possível desbloquear a conta." };
      }
      if (data?.user) {
        setUsers((prev) => prev.map((u) => (u.id === data.user.id ? data.user : u)));
      }
      return { ok: true, user: data?.user };
    } catch {
      return { ok: false, error: "Erro de conexão ao desbloquear a conta." };
    }
  };

  const deleteUser = (userId: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    apiFetch(`/api/users/${encodeURIComponent(userId)}`, {
      method: "DELETE"
    }).catch((err) => console.warn("Erro ao remover usuário no banco:", err));
  };

  const addCompany = async (
    newCompany: Company,
    initialAdmin?: { name: string; email: string }
  ): Promise<{
    ok: boolean;
    company?: Company;
    initialAdmin?: UserProfile;
    temporaryPassword?: string;
    error?: string;
  }> => {
    try {
      const res = await apiFetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...newCompany,
          initialAdminName: initialAdmin?.name,
          initialAdminEmail: initialAdmin?.email
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || "Não foi possível provisionar a organização." };
      }
      const createdComp: Company = data?.company || newCompany;
      setCompanies((prev) =>
        prev.some((c) => c.id === createdComp.id) ? prev : [createdComp, ...prev]
      );
      if (data?.initialAdmin) {
        setUsers((prev) =>
          prev.some((u) => u.id === data.initialAdmin.id) ? prev : [data.initialAdmin, ...prev]
        );
      }
      return {
        ok: true,
        company: createdComp,
        initialAdmin: data?.initialAdmin,
        temporaryPassword: data?.temporaryPassword
      };
    } catch {
      return { ok: false, error: "Erro de conexão ao criar empresa no servidor." };
    }
  };

  const updateCompany = (updatedCompany: Company) => {
    setCompanies((prev) => prev.map((c) => (c.id === updatedCompany.id ? updatedCompany : c)));
    apiFetch(`/api/companies/${encodeURIComponent(updatedCompany.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updatedCompany)
    }).catch((err) => console.warn("Erro ao atualizar empresa no servidor:", err));
  };

  const addPost = (newPost: Post) => {
    setPosts((prev) => {
      if (prev.some((p) => p.id === newPost.id)) return prev;
      return [newPost, ...prev];
    });
  };

  const updatePost = (updatedPost: Post) => {
    setPosts((prev) => prev.map((p) => (p.id === updatedPost.id ? updatedPost : p)));
    updatePostService(updatedPost).catch((err) =>
      console.warn("Erro ao persistir atualização do post:", err)
    );
  };

  const deletePost = (postId: string) => {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    deletePostService(postId).catch((err) =>
      console.warn("Erro ao excluir post do banco:", err)
    );
  };

  const hasValidCameraImageData = (photo?: string | null): boolean => {
    if (typeof photo !== "string") return false;
    const trimmed = photo.trim();
    if (!trimmed) return false;
    // Exige imagem real capturada pela câmera em base64 (JPEG/PNG/WebP) e rejeita strings vazias/nulas ou links de avatar
    return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\r\n]{1500,}$/.test(trimmed);
  };

  const addRecord = async (
    newRecord: TimeRecord & { proximity_acknowledged?: boolean }
  ): Promise<{
    ok: boolean;
    record?: TimeRecord;
    error?: string;
    code?:
      | "PHOTO_REQUIRED"
      | "PUNCH_COOLDOWN_ACTIVE"
      | "PUNCH_PROXIMITY_CONFIRMATION_REQUIRED";
    elapsedMinutes?: number;
    remainingSeconds?: number;
    lastRecordTimestamp?: string;
    lastRecordType?: string;
  }> => {
    const isManualEntry = newRecord.capture_method === "manual";
    const imagePayload = newRecord.face_photo ?? null;

    // Bloqueio obrigatório antes da transação (API + Supabase): impede registro de ponto sem imagem real da câmera
    if (!isManualEntry && !hasValidCameraImageData(imagePayload)) {
      return {
        ok: false,
        code: "PHOTO_REQUIRED",
        error:
          "Foto obrigatória ausente: nenhuma imagem válida foi capturada pela câmera. Ative a câmera e capture sua foto antes de registrar o ponto."
      };
    }

    try {
      const res = await apiFetch("/api/time-records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newRecord)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errorCode =
          data?.code === "PUNCH_COOLDOWN_ACTIVE" ||
          data?.code === "PUNCH_PROXIMITY_CONFIRMATION_REQUIRED" ||
          data?.code === "PHOTO_REQUIRED"
            ? data.code
            : res.status === 400
            ? "PHOTO_REQUIRED"
            : undefined;

        return {
          ok: false,
          code: errorCode,
          error: data?.error || "Não foi possível registrar o ponto no servidor.",
          elapsedMinutes: data?.elapsedMinutes,
          remainingSeconds: data?.remainingSeconds,
          lastRecordTimestamp: data?.lastRecordTimestamp,
          lastRecordType: data?.lastRecordType
        };
      }

      const savedRecord: TimeRecord = data?.record || newRecord;

      setTimeRecords((prev) =>
        prev.some((r) => r.id === savedRecord.id) ? prev : [savedRecord, ...prev]
      );
      return { ok: true, record: savedRecord };
    } catch (err) {
      console.warn("Erro ao salvar registro de ponto no servidor:", err);
      return { ok: false, error: "Erro de conexão ao registrar ponto no servidor." };
    }
  };

  const updateRecord = (updatedRecord: TimeRecord) => {
    setTimeRecords((prev) =>
      prev.map((r) => (r.id === updatedRecord.id ? updatedRecord : r))
    );
    apiFetch(`/api/time-records/${encodeURIComponent(updatedRecord.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updatedRecord)
    }).catch((err) => console.warn("Erro ao atualizar registro de ponto no servidor:", err));
  };

  const deleteRecord = async (recordId: string, reason: string, fallbackAuditLog?: PontoAuditLog) => {
    setTimeRecords((prev) => prev.filter((r) => r.id !== recordId));
    try {
      const res = await apiFetch(`/api/time-records/${encodeURIComponent(recordId)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason })
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.auditLog) {
          setAuditLogs((prev) =>
            prev.some((l) => l.id === data.auditLog.id) ? prev : [data.auditLog, ...prev]
          );
          return data.auditLog as PontoAuditLog;
        }
      }
    } catch (err) {
      console.warn("Erro ao excluir registro de ponto no servidor:", err);
    }

    if (fallbackAuditLog) {
      setAuditLogs((prev) =>
        prev.some((l) => l.id === fallbackAuditLog.id) ? prev : [fallbackAuditLog, ...prev]
      );
      return fallbackAuditLog;
    }
    return undefined;
  };

  const addInvitation = async (
    newInvitation: Partial<Invitation> & { expiresInHours?: number }
  ): Promise<{ ok: boolean; invitation?: Invitation; error?: string }> => {
    try {
      const res = await apiFetch("/api/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newInvitation)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || "Não foi possível gerar o convite." };
      }
      const created: Invitation = data.invitation;
      setInvitations((prev) => [
        created,
        ...prev.filter((i) => i.id !== created.id)
      ]);
      return { ok: true, invitation: created };
    } catch {
      return { ok: false, error: "Erro de conexão ao gerar convite." };
    }
  };

  const resendInvitation = async (
    invitationId: string,
    expiresInHours = 48
  ): Promise<{ ok: boolean; invitation?: Invitation; error?: string }> => {
    try {
      const res = await apiFetch(`/api/invitations/${encodeURIComponent(invitationId)}/resend`, {
        method: "POST",
        body: JSON.stringify({ expiresInHours })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || "Não foi possível reenviar o convite." };
      }
      if (data?.invitation) {
        setInvitations((prev) =>
          prev.map((i) => (i.id === data.invitation.id ? data.invitation : i))
        );
      }
      return { ok: true, invitation: data?.invitation };
    } catch {
      return { ok: false, error: "Erro de conexão ao reenviar convite." };
    }
  };

  const revokeInvitation = async (
    invitationId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiFetch(`/api/invitations/${encodeURIComponent(invitationId)}`, {
        method: "DELETE"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || "Não foi possível revogar o convite." };
      }
      if (data?.invitation) {
        setInvitations((prev) =>
          prev.map((i) => (i.id === data.invitation.id ? data.invitation : i))
        );
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Erro de conexão ao revogar convite." };
    }
  };

  return {
    companies,
    setCompanies,
    users,
    setUsers,
    invitations,
    setInvitations,
    trainings,
    setTrainings,
    timeRecords,
    setTimeRecords,
    auditLogs,
    setAuditLogs,
    posts,
    setPosts,
    goals,
    setGoals,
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
  };
}
