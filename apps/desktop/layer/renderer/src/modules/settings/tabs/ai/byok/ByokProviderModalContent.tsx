import { Button } from "@follow/components/ui/button/index.js"
import { Input } from "@follow/components/ui/input/index.js"
import { Label } from "@follow/components/ui/label/index.jsx"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@follow/components/ui/select/index.js"
import type { ByokProviderName, UserByokProviderConfig } from "@follow/shared/settings/interface"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import type { DeviceProfile } from "~/lib/desktop-byok"
import { byokRequest } from "~/lib/desktop-byok"

import { devicePresets, PROVIDER_OPTIONS } from "./constants"

interface ByokProviderModalContentProps {
  device?: { current?: DeviceProfile; close: () => void }
  provider: UserByokProviderConfig | null
  configuredProviders?: ByokProviderName[]
  onSave: (provider: UserByokProviderConfig) => void
  onCancel: () => void
}

const EMPTY_CONFIGURED_PROVIDERS: ByokProviderName[] = []

export const ByokProviderModalContent = ({
  provider,
  device,
  configuredProviders = EMPTY_CONFIGURED_PROVIDERS,
  onSave,
  onCancel,
}: ByokProviderModalContentProps) => {
  const { t } = useTranslation("ai")

  // Filter out already configured providers, but keep the current one if editing
  const availableProviders = device
    ? devicePresets
    : PROVIDER_OPTIONS.filter(
        (option) =>
          !configuredProviders.includes(option.value) || option.value === provider?.provider,
      )

  // Get the first available provider or fallback to the current one
  const defaultProvider = availableProviders[0]?.value ?? provider?.provider ?? "openai"

  const [name, setName] = useState(device?.current?.provider.split(":")[0] ?? defaultProvider)
  const preset = devicePresets.find((p) => p.value === name)
  const [model, setModel] = useState(device?.current?.model ?? preset?.model ?? "")
  const [profileId] = useState(() => crypto.randomUUID())
  const [label, setLabel] = useState(device?.current?.label ?? "")
  const [transcription, setTranscription] = useState(device?.current?.transcription ?? "")
  const [speech, setSpeech] = useState(device?.current?.speech ?? "")
  const [voice, setVoice] = useState(device?.current?.voice ?? "")
  const [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [formData, setFormData] = useState<UserByokProviderConfig>({
    provider: device ? "openai" : (provider?.provider ?? (defaultProvider as ByokProviderName)),
    baseURL: provider?.baseURL ?? (device ? preset?.url : null),
    apiKey: provider?.apiKey ?? null,
    headers: provider?.headers ?? {},
  })
  const [isApiKeyMissing, setIsApiKeyMissing] = useState(false)

  const apply = async (type: "save" | "test" | "models") => {
    if (!device || busy) return
    setBusy(true)
    const result = await byokRequest(type, {
      provider: device.current?.provider ?? `${name}:${profileId}`,
      input: {
        label,
        transcription,
        speech,
        voice,
        url: formData.baseURL,
        model,
        key: formData.apiKey ?? "",
      },
    })
    setBusy(false)
    if (result.error) {
      toast.error(
        result.error === "key"
          ? t("byok.device.key")
          : `${t("byok.device.failed")} (${result.error})`,
      )
      return
    }
    if (type === "models") {
      setModels(result.models ?? [])
      return
    }
    if (type === "test") {
      toast.success(t("byok.device.ok"))
      return
    }
    toast.success(t(device.current ? "byok.providers.updated" : "byok.providers.added"))
    device.close()
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (device) {
      void apply("save")
      return
    }
    if (!formData.provider) {
      return
    }
    // The server skips providers without a key, so one saved without it would never be used
    const apiKey = formData.apiKey?.trim()
    if (!apiKey) {
      setIsApiKeyMissing(true)
      return
    }
    onSave({ ...formData, apiKey })
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="max-h-[75vh] min-w-[40ch] space-y-3 overflow-y-auto px-1"
    >
      <div className="space-y-2">
        <Label htmlFor="provider">{t("byok.providers.form.provider")}</Label>
        <Select
          value={device ? name : formData.provider}
          disabled={!!device?.current || busy || availableProviders.length === 0}
          onValueChange={(value) => {
            if (device) {
              const next = devicePresets.find((p) => p.value === value)
              if (!next) return
              setName(value)
              setLabel("")
              setModels([])
              setSpeech("")
              setTranscription("")
              setVoice("")
              setModel(next.model)
              setFormData({ ...formData, baseURL: next.url, apiKey: null })
            } else setFormData({ ...formData, provider: value as ByokProviderName })
          }}
        >
          <SelectTrigger id="provider">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {availableProviders.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {device && (
        <div className="space-y-2">
          <Label htmlFor="byok-label">{t("byok.device.label")}</Label>
          <Input
            id="byok-label"
            maxLength={64}
            disabled={busy}
            placeholder={preset?.label}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="baseURL">{t("byok.providers.form.base_url")}</Label>
        <Input
          id="baseURL"
          disabled={busy}
          type="url"
          required={!!device}
          placeholder={t("byok.providers.form.base_url_placeholder")}
          value={formData.baseURL ?? ""}
          onChange={(e) => {
            setModels([])
            setFormData({
              ...formData,
              baseURL: e.target.value || null,
            })
          }}
        />
        {!device && (
          <p className="text-xs text-text-secondary">{t("byok.providers.form.base_url_help")}</p>
        )}
      </div>

      <div className="space-y-2">
        {device && (
          <>
            <div className="flex items-center justify-between">
              <Label htmlFor="byok-model">{t("byok.device.model")}</Label>
              <button
                className="text-xs text-accent disabled:opacity-50"
                type="button"
                disabled={busy || !formData.baseURL}
                onClick={() => void apply("models")}
              >
                {t("byok.device.load")}
              </button>
            </div>
            {models.length > 0 && (
              <select
                aria-label={t("byok.device.load")}
                className="w-full rounded-lg bg-fill-secondary p-2 text-sm"
                value={models.includes(model) ? model : ""}
                onChange={(e) => setModel(e.target.value)}
              >
                <option value="" disabled>
                  {t("byok.device.model")} ({models.length})
                </option>
                {models.map((id) => (
                  <option value={id} key={id}>
                    {id}
                  </option>
                ))}
              </select>
            )}
            <Input
              id="byok-model"
              required
              disabled={busy}
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          </>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="apiKey">{t("byok.providers.form.api_key")}</Label>
        <Input
          id="apiKey"
          type="password"
          disabled={busy}
          autoComplete="new-password"
          aria-required={!device}
          aria-invalid={isApiKeyMissing}
          placeholder={t(
            device?.current?.hasKey && device.current.url === formData.baseURL
              ? "byok.device.keep"
              : "byok.providers.form.api_key_placeholder",
          )}
          value={formData.apiKey ?? ""}
          onChange={(e) => {
            setIsApiKeyMissing(false)
            setFormData({
              ...formData,
              apiKey: e.target.value || null,
            })
          }}
        />
        {isApiKeyMissing && (
          <p className="text-xs text-red">{t("byok.providers.form.api_key_required")}</p>
        )}
        <p className="text-xs text-text-secondary">{t("byok.providers.form.api_key_help")}</p>
      </div>

      {device && (
        <details className="text-xs text-text-secondary">
          <summary className="cursor-pointer">{t("byok.device.speech")}</summary>
          <div className="mt-2 flex gap-2">
            <Input
              id="byok-speech"
              aria-label={t("byok.device.speechModel")}
              placeholder={t("byok.device.speechModel")}
              value={speech}
              disabled={busy}
              onChange={(e) => setSpeech(e.target.value)}
            />
            <Input
              id="byok-voice"
              aria-label={t("byok.device.voice")}
              placeholder={t("byok.device.voice")}
              value={voice}
              disabled={busy}
              onChange={(e) => setVoice(e.target.value)}
            />
          </div>
          <Input
            className="mt-2"
            id="byok-transcription"
            aria-label={t("byok.device.transcription")}
            placeholder={t("byok.device.transcription")}
            value={transcription}
            disabled={busy}
            onChange={(e) => setTranscription(e.target.value)}
          />
        </details>
      )}
      <div className="flex justify-end gap-2">
        {device && (
          <Button
            type="button"
            disabled={busy || !model.trim() || !formData.baseURL}
            variant="outline"
            onClick={() => void apply("test")}
          >
            {t("byok.device.test")}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("words.cancel", { ns: "common" })}
        </Button>
        <Button type="submit" disabled={busy}>
          {t("words.save", { ns: "common" })}
        </Button>
      </div>
    </form>
  )
}
