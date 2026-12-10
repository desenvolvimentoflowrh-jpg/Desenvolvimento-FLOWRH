/**
 * Cliente HTTP autenticado com token de sessão mantido exclusivamente em memória.
 * Nunca armazena tokens ou credenciais em localStorage ou sessionStorage.
 */

type UnauthorizedHandler = (reason?: string) => void;

let inMemorySessionToken: string | null = null;
const unauthorizedListeners = new Set<UnauthorizedHandler>();

export function setSessionToken(token: string | null): void {
  inMemorySessionToken = token && token.trim() ? token.trim() : null;
}

export function getSessionToken(): string | null {
  return inMemorySessionToken;
}

export function clearSessionToken(): void {
  inMemorySessionToken = null;
}

export function hasSessionToken(): boolean {
  return Boolean(inMemorySessionToken);
}

export function onUnauthorized(handler: UnauthorizedHandler): () => void {
  unauthorizedListeners.add(handler);
  return () => {
    unauthorizedListeners.delete(handler);
  };
}

export function notifySessionRevoked(reason?: string): void {
  clearSessionToken();
  unauthorizedListeners.forEach((listener) => {
    try {
      listener(reason);
    } catch {
      // ignore listener errors
    }
  });
}

export function buildAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (inMemorySessionToken) {
    headers.set("Authorization", `Bearer ${inMemorySessionToken}`);
  }
  return headers;
}

/**
 * Monta a URL autenticada para conexões SSE (EventSource não aceita header Authorization).
 */
export function getAuthenticatedStreamUrl(path: string): string | null {
  if (!inMemorySessionToken) return null;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}token=${encodeURIComponent(inMemorySessionToken)}`;
}

/**
 * Wrapper de fetch que injeta automaticamente Authorization: Bearer <token>
 * e dispara listeners em caso de sessão expirada ou revogada (401).
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = buildAuthHeaders(init.headers);
  if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(input, {
    ...init,
    headers
  });

  if (response.status === 401 && inMemorySessionToken && !input.includes("/api/auth/login")) {
    let reason: string | undefined;
    try {
      const cloned = response.clone();
      const body = await cloned.json();
      if (typeof body?.error === "string") reason = body.error;
    } catch {
      // ignore
    }
    notifySessionRevoked(reason);
  }

  return response;
}
