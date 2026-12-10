import { GoogleGenAI } from "@google/genai";
import { FlowAiProvider, FLOW_AI_PROVIDERS } from "./flowAiTypes";

const OPENAI_CHAT_ENDPOINT = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_MESSAGES_ENDPOINT = "https://api.anthropic.com/v1/messages";

export interface ProviderChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ProviderExecutionInput {
  provider: FlowAiProvider;
  model: string;
  apiKey: string;
  systemPrompt: string;
  history: ProviderChatMessage[];
  userMessage: string;
}

export interface ProviderExecutionResult {
  reply: string;
  provider: FlowAiProvider;
  model: string;
}

function getDefaultModelForProvider(provider: FlowAiProvider): string {
  return FLOW_AI_PROVIDERS.find((p) => p.id === provider)?.defaultModel || "gemini-4-hydrogen";
}

function formatProviderHttpError(provider: FlowAiProvider, status: number, detail: string): string {
  const providerLabel =
    provider === "gemini" ? "Google Gemini" : provider === "openai" ? "OpenAI" : "Anthropic (Claude)";
  if (status === 401 || status === 403) {
    return `Chave de API inválida ou sem permissão no provedor ${providerLabel}. Verifique a credencial configurada para esta empresa.`;
  }
  if (status === 404) {
    return `O modelo selecionado não está disponível para esta chave no provedor ${providerLabel}.`;
  }
  if (status === 429) {
    return `Limite de requisições ou cota excedida no provedor ${providerLabel}. Tente novamente em alguns instantes.`;
  }
  return `Falha na comunicação com ${providerLabel} (HTTP ${status})${detail ? `: ${detail.slice(0, 180)}` : "."}`;
}

async function runGemini(input: ProviderExecutionInput): Promise<ProviderExecutionResult> {
  const model = input.model?.trim() || getDefaultModelForProvider("gemini");
  const ai = new GoogleGenAI({
    apiKey: input.apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });

  const contents = [
    ...input.history.slice(-10).map((msg) => ({
      role: msg.role === "assistant" ? "model" : "user",
      parts: [{ text: msg.content }]
    })),
    {
      role: "user",
      parts: [{ text: input.userMessage }]
    }
  ];

  try {
    // Nunca enviar temperature, topP, topK ou thinkingBudget para modelos Gemini 4
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: input.systemPrompt
      }
    });

    const text = (response.text || "").trim();
    return {
      reply: text || "Não foi possível obter resposta do provedor Google Gemini.",
      provider: "gemini",
      model
    };
  } catch (err: any) {
    const status = Number(err?.status || err?.code || 0);
    const msg = String(err?.message || "");
    if (status === 401 || status === 403 || /api key|permission|unauthenticated/i.test(msg)) {
      throw new Error(formatProviderHttpError("gemini", 401, ""));
    }
    if (status === 404 || /not found/i.test(msg)) {
      throw new Error(formatProviderHttpError("gemini", 404, ""));
    }
    if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
      throw new Error(formatProviderHttpError("gemini", 429, ""));
    }
    throw new Error(`Erro ao consultar Google Gemini: ${msg.slice(0, 180) || "erro desconhecido."}`);
  }
}

async function runOpenAi(input: ProviderExecutionInput): Promise<ProviderExecutionResult> {
  const model = input.model?.trim() || getDefaultModelForProvider("openai");
  const messages = [
    { role: "system", content: input.systemPrompt },
    ...input.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.content
    })),
    { role: "user", content: input.userMessage }
  ];

  const response = await fetch(OPENAI_CHAT_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.apiKey}`
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2
    }),
    signal: AbortSignal.timeout(35000)
  });

  if (!response.ok) {
    let detail = "";
    try {
      const errJson: any = await response.json();
      detail = errJson?.error?.message || "";
    } catch {
      // ignore
    }
    throw new Error(formatProviderHttpError("openai", response.status, detail));
  }

  const data: any = await response.json();
  const text = String(data?.choices?.[0]?.message?.content || "").trim();
  return {
    reply: text || "Não foi possível obter resposta do provedor OpenAI.",
    provider: "openai",
    model
  };
}

async function runAnthropic(input: ProviderExecutionInput): Promise<ProviderExecutionResult> {
  const model = input.model?.trim() || getDefaultModelForProvider("anthropic");
  const messages = [
    ...input.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.content
    })),
    { role: "user", content: input.userMessage }
  ];

  const response = await fetch(ANTHROPIC_MESSAGES_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": input.apiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model,
      max_tokens: 1400,
      system: input.systemPrompt,
      messages
    }),
    signal: AbortSignal.timeout(35000)
  });

  if (!response.ok) {
    let detail = "";
    try {
      const errJson: any = await response.json();
      detail = errJson?.error?.message || "";
    } catch {
      // ignore
    }
    throw new Error(formatProviderHttpError("anthropic", response.status, detail));
  }

  const data: any = await response.json();
  const textParts = Array.isArray(data?.content)
    ? data.content.filter((c: any) => c?.type === "text").map((c: any) => String(c.text || ""))
    : [];
  const text = textParts.join("\n").trim();

  return {
    reply: text || "Não foi possível obter resposta do provedor Anthropic.",
    provider: "anthropic",
    model
  };
}

export async function executeFlowAiProvider(
  input: ProviderExecutionInput
): Promise<ProviderExecutionResult> {
  if (input.provider === "openai") {
    return runOpenAi(input);
  }
  if (input.provider === "anthropic") {
    return runAnthropic(input);
  }
  return runGemini(input);
}

export async function testFlowAiProviderConnection(params: {
  provider: FlowAiProvider;
  model: string;
  apiKey: string;
}): Promise<{ ok: boolean; latencyMs: number; model: string; message: string }> {
  const start = Date.now();
  const result = await executeFlowAiProvider({
    provider: params.provider,
    model: params.model,
    apiKey: params.apiKey,
    systemPrompt: "Responda apenas com a palavra OK.",
    history: [],
    userMessage: "Teste de conexão."
  });
  return {
    ok: Boolean(result.reply),
    latencyMs: Date.now() - start,
    model: result.model,
    message: `Conexão validada com sucesso (${result.model}).`
  };
}
