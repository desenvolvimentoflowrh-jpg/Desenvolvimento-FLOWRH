import { Post, UserProfile, UserRole } from "../types";
import { supabase, isSupabaseConfigured } from "./supabase";
import { apiFetch } from "./apiClient";

export interface PublishPostData {
  content: string;
  category: Post["category"];
  imageFile?: File | null;
  currentUser: UserProfile;
  companyId: string;
  poll?: Post["poll"];
  badgeAward?: Post["badge_award"];
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

function normalizePostFromDB(row: any): Post {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name || "Colaborador",
    user_avatar:
      row.user_avatar ||
      "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80",
    user_role: row.user_role || "Colaborador",
    user_department: row.user_department || "Geral",
    company_id: row.company_id,
    content: row.content || "",
    category: row.category || "aviso",
    media_url: row.media_url || undefined,
    media_type: row.media_type || (row.media_url ? "image" : "none"),
    likes: Array.isArray(row.likes) ? row.likes : [],
    comments: Array.isArray(row.comments) ? row.comments : [],
    poll: row.poll || undefined,
    badge_award: row.badge_award || undefined,
    is_pinned: Boolean(row.is_pinned),
    is_edited: Boolean(row.is_edited),
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || undefined
  };
}

/**
 * Busca todas as publicações do Mural persistidas no Supabase.
 */
export const fetchPostsService = async (companyId?: string): Promise<Post[] | null> => {
  try {
    const queryParam = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
    const res = await apiFetch(`/api/mural/posts${queryParam}`);
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json.posts)) {
        return json.posts.map(normalizePostFromDB);
      }
    }
  } catch (err) {
    console.warn("[Mural] Erro ao buscar posts do Supabase:", err);
  }
  return null;
};

/**
 * Publica uma nova postagem no Mural Corporativo (Storage + PostgreSQL no Supabase).
 */
export const publishPostService = async (data: PublishPostData): Promise<Post> => {
  let imageUrl: string | undefined = undefined;

  if (data.imageFile) {
    if (isSupabaseConfigured && supabase) {
      try {
        const fileExt = data.imageFile.name.split(".").pop();
        const fileName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}.${fileExt}`;
        const filePath = `mural-images/${fileName}`;

        const { error: uploadError } = await supabase.storage
          .from("mural-media")
          .upload(filePath, data.imageFile, {
            contentType: data.imageFile.type,
            upsert: false
          });

        if (!uploadError) {
          const { data: publicData } = supabase.storage
            .from("mural-media")
            .getPublicUrl(filePath);
          imageUrl = publicData.publicUrl;
        } else {
          imageUrl = await fileToDataUrl(data.imageFile);
        }
      } catch {
        imageUrl = await fileToDataUrl(data.imageFile);
      }
    } else {
      imageUrl = await fileToDataUrl(data.imageFile);
    }
  }

  const roleLabel =
    data.currentUser.role === UserRole.HR_MANAGER
      ? "Gestor de RH"
      : data.currentUser.role === UserRole.SUPER_ADMIN
      ? "Super Admin"
      : data.currentUser.role === UserRole.SUPERVISOR
      ? "Líder / Supervisor"
      : "Colaborador";

  const payload = {
    company_id: data.companyId,
    user_role: roleLabel,
    content: data.content,
    category: data.category,
    media_url: imageUrl,
    media_type: imageUrl ? "image" : "none",
    poll: data.poll,
    badge_award: data.badgeAward
  };

  const res = await apiFetch("/api/mural/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson?.error || "Não foi possível publicar no Mural.");
  }

  const json = await res.json();
  return normalizePostFromDB(json.post);
};

/**
 * Atualiza uma postagem no Supabase (curtidas, comentários, enquete, edição ou fixação).
 */
export const updatePostService = async (post: Post): Promise<Post> => {
  const res = await apiFetch(`/api/mural/posts/${encodeURIComponent(post.id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(post)
  });
  if (res.ok) {
    const json = await res.json();
    if (json.post) {
      return normalizePostFromDB(json.post);
    }
  }
  return post;
};

/**
 * Remove uma postagem do Supabase.
 */
export const deletePostService = async (postId: string): Promise<void> => {
  await apiFetch(`/api/mural/posts/${encodeURIComponent(postId)}`, {
    method: "DELETE"
  });
};
