import { createClient, SupabaseClient } from "@supabase/supabase-js";

/**
 * CLIENTE SUPABASE FRONTEND - SEGURANÇA E ZERO SECRETS
 * Apenas a chave pública (ANON KEY) é permitida no frontend.
 * Todas as operações sensíveis (PDFs, XMLs, CNAB, Auditoria, Exclusões) são
 * delegadas exclusivamente para Supabase Edge Functions protegidas via Service Role.
 */

const env = (import.meta as any).env || {};
const supabaseUrl = String(env.VITE_SUPABASE_URL || "")
  .trim()
  .replace(/\/rest\/v1\/?$/i, "")
  .replace(/\/+$/, "");
const supabaseAnonKey = String(env.VITE_SUPABASE_ANON_KEY || "").trim();

// Bloqueio rigoroso de segurança: Nunca permitir service_role / sb_secret_ no frontend
const isSecretKeyLeak = Boolean(
  supabaseAnonKey &&
    (supabaseAnonKey.startsWith("sb_secret_") ||
      supabaseAnonKey.includes("service_role") ||
      (supabaseAnonKey.startsWith("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6") &&
        supabaseAnonKey.includes("service")))
);

if (isSecretKeyLeak) {
  console.error(
    "ALERTA CRÍTICO DE SEGURANÇA: Chave secreta (service_role / sb_secret_) detectada no frontend! Bloqueando inicialização para prevenir vazamento de credenciais."
  );
}

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey && !isSecretKeyLeak);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;
