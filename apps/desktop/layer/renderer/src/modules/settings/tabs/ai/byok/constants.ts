import type { ByokProviderName } from "@follow/shared/settings/interface"

export const PROVIDER_OPTIONS: { value: ByokProviderName; label: string }[] = [
  { value: "openai", label: "OpenAI" },
  { value: "google", label: "Google" },
  { value: "vercel-ai-gateway", label: "Vercel AI Gateway" },
  { value: "openrouter", label: "OpenRouter" },
]

export const devicePresets = [
  {
    value: "deepseek",
    label: "DeepSeek",
    url: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
  },
  { value: "openai", label: "OpenAI", url: "https://api.openai.com/v1", model: "" },
  { value: "custom", label: "OpenAI Compatible", url: "http://127.0.0.1:8080/v1", model: "local" },
  {
    value: "google",
    label: "Google",
    url: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "",
  },
  {
    value: "vercel-ai-gateway",
    label: "Vercel AI Gateway",
    url: "https://ai-gateway.vercel.sh/v1",
    model: "",
  },
  { value: "openrouter", label: "OpenRouter", url: "https://openrouter.ai/api/v1", model: "" },
]
