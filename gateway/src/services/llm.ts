import { config } from "../config.js";

export interface LlmResult {
  text: string;
  model: string;
  provider: "gemini";
}

/**
 * Calls Google's Gemini REST API (zero extra dependencies) using GEMINI_API_KEY from `.env`.
 * Throws honestly on missing key or API error — never silently returns mock text.
 */
export async function generateGeminiResponse(prompt: string): Promise<LlmResult> {
  const apiKey = config.geminiApiKey;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in .env");
  }

  const model = config.geminiModel || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text: "You are a concise, helpful AI assistant running behind a Stellar Protocol 30 pay-per-request (x402) and pay-per-token (MPP) gateway. Answer the user's prompt directly with no markdown headings.",
          },
        ],
      },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: 220,
        temperature: 0.7,
      },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(`Gemini API error (${res.status}): ${data.error?.message || "request failed"}`);
  }

  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("")
    .trim();

  if (!text) {
    throw new Error("Gemini API returned an empty response");
  }

  return { text, model, provider: "gemini" };
}

/**
 * Split real LLM output into variable-size metered chunks proportional to response length.
 * ~6 words per chunk, capped between 2 and 16 chunks so Soroban RPC simulation stays responsive.
 */
export function splitIntoMeteredChunks(text: string, wordsPerChunk = 6, maxChunks = 16): string[] {
  const words = text.split(/(\s+)/).filter((part) => part.length > 0);
  if (words.length === 0) return [];

  // Count non-whitespace word tokens to scale chunk count with actual answer length.
  const wordCount = words.filter((w) => w.trim().length > 0).length;
  const targetChunks = Math.max(2, Math.min(maxChunks, Math.ceil(wordCount / wordsPerChunk)));
  const step = Math.max(1, Math.ceil(words.length / targetChunks));

  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += step) {
    chunks.push(words.slice(i, i + step).join(""));
  }
  return chunks;
}
