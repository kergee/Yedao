import { Spring } from "@follow/components/constants/spring.js"
import { useMobile } from "@follow/components/hooks/useMobile.js"
import { Folo } from "@follow/components/icons/folo.js"
import { Logo } from "@follow/components/icons/logo.js"
import { MotionButtonBase } from "@follow/components/ui/button/index.js"
import { useIsDark } from "@follow/hooks"
import { IN_ELECTRON } from "@follow/shared"
import type { LoginRuntime } from "@follow/shared/auth"
import { stopPropagation } from "@follow/utils/dom"
import { cn } from "@follow/utils/utils"
import { m } from "motion/react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Trans, useTranslation } from "react-i18next"

import { useCurrentModal, useModalStack } from "~/components/ui/modal/stacked/hooks"
import { authClient, loginHandler } from "~/lib/auth"
import { ipcServices } from "~/lib/client"
import { setAuthSessionToken } from "~/lib/client-session"
import { handleSessionChanges, useSession } from "~/queries/auth"
import { useAuthProviders } from "~/queries/users"

import { LoginWithPassword, RegisterForm } from "./Form"
import { TokenModalContent } from "./TokenModal"

interface LoginModalContentProps {
  runtime: LoginRuntime
  canClose?: boolean
}

export const LoginModalContent = (props: LoginModalContentProps) => {
  const modal = useCurrentModal()
  const { present } = useModalStack()

  const { canClose = true, runtime } = props

  const { t } = useTranslation(["app", "common"])
  const { data: authProviders, isLoading, isError, refetch, isFetching } = useAuthProviders()
  const { status } = useSession()

  const isMobile = useMobile()

  const providers = Object.entries(authProviders || {})
  const effectiveProviders = useMemo(() => {
    if (providers.some(([key]) => key === "credential")) {
      return providers
    }

    return providers.concat([
      [
        "credential",
        {
          name: t("words.email"),
          id: "credential",
          color: "",
          icon: "",
          icon64: "",
        },
      ],
    ])
  }, [providers, t])
  const visibleProviders = useMemo(
    () =>
      effectiveProviders.filter(
        ([key]) =>
          key === "credential" ||
          (!isLoading && (!IN_ELECTRON || ["google", "github", "apple"].includes(key))),
      ),
    [effectiveProviders, isLoading],
  )

  const [isRegister, setIsRegister] = useState(!IN_ELECTRON)
  const [isEmail, setIsEmail] = useState(false)

  const [pending, setPending] = useState("")
  const [failed, setFailed] = useState(false)
  const signingInRef = useRef(false)
  useEffect(
    () => () => {
      if (signingInRef.current) {
        signingInRef.current = false
        void ipcServices?.auth.cancelBrowserLogin()
      }
    },
    [],
  )

  const signInWithBrowser = async (key: string, name: string) => {
    if (signingInRef.current) return
    signingInRef.current = true
    setFailed(false)
    setPending(name)
    try {
      const result = await ipcServices?.auth.signInWithBrowser(key)
      if (!signingInRef.current) return
      if (result?.status === "success") {
        setAuthSessionToken(result.sessionToken)
        handleSessionChanges()
      } else if (result?.status !== "cancelled") {
        setFailed(true)
      }
    } catch {
      if (signingInRef.current) setFailed(true)
    } finally {
      signingInRef.current = false
      setPending("")
    }
  }

  const handleOpenLegal = (type: "privacy" | "tos") => {
    const path = {
      privacy: "privacy-policy",
      tos: "terms-of-service",
    }

    window.open(`https://folo.is/${path[type]}`, "_blank")
  }

  const handleOpenToken = () => {
    present({
      id: "token",
      title: t("login.enter_token"),
      content: () => <TokenModalContent />,
    })
  }

  const isDark = useIsDark()

  const handleLoginStateChange = (state: "register" | "login") => {
    setIsRegister(state === "register")
  }

  const [lastMethod, setLastMethod] = useState<string | null>(null)
  useEffect(() => {
    let lastMethodValue = authClient.getLastUsedLoginMethod()
    if (lastMethodValue === "email") {
      lastMethodValue = "credential"
    }
    if (lastMethodValue) {
      setIsRegister(false)
      setLastMethod(lastMethodValue)
    }
  }, [lastMethod])

  useEffect(() => {
    if (status === "authenticated") {
      modal.dismiss()
    }
  }, [modal, status])

  const Inner = (
    <>
      {isEmail && (
        <m.div
          className="absolute -left-3 top-0 z-30"
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={Spring.presets.smooth}
        >
          <MotionButtonBase
            data-testid="auth-back"
            className="flex cursor-button items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium duration-200 hover:bg-fill-secondary"
            onClick={() => setIsEmail(false)}
          >
            <i className="i-mgc-left-cute-fi size-4" />
            <span>{t("login.back")}</span>
          </MotionButtonBase>
        </m.div>
      )}

      {/* Header Section */}
      <div className="mb-6 flex flex-col items-center gap-3">
        <m.div
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={Spring.presets.smooth}
        >
          <Logo className="size-16" />
        </m.div>
        {isRegister ? (
          <m.div
            className="flex flex-col items-center gap-2"
            initial={{ y: 10, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={Spring.presets.smooth}
          >
            <h1 className="text-2xl font-semibold">{t("login.title")}</h1>
          </m.div>
        ) : (
          <m.div
            className="flex items-center gap-2"
            initial={{ y: 10, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={Spring.presets.smooth}
          >
            <span className="text-2xl font-semibold">{t("signin.sign_in_to")}</span>
            <Folo className="size-12" />
          </m.div>
        )}
        {IN_ELECTRON && (
          <p className="text-center text-xs text-text-secondary">{t("login.service_hint")}</p>
        )}
      </div>
      {!IN_ELECTRON && (
        <button
          type="button"
          aria-label={t("words.close", { ns: "common" })}
          className="absolute -right-2 -top-2 flex size-8 items-center justify-center rounded-lg border-0 bg-transparent transition-colors hover:bg-fill/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-2"
          onClick={modal.dismiss}
        >
          <i aria-hidden className="i-mgc-close-cute-re pointer-events-none size-4" />
        </button>
      )}
      {pending ? (
        <div className="flex flex-col items-center gap-4 text-center text-sm">
          <p role="status">{t("login.browser_wait", { provider: pending })}</p>
          <button
            type="button"
            data-testid="cancel-browser-login"
            className="rounded-lg bg-fill-secondary px-4 py-2"
            onClick={() => void ipcServices?.auth.cancelBrowserLogin()}
          >
            {t("words.cancel", { ns: "common" })}
          </button>
        </div>
      ) : isEmail ? (
        <m.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={Spring.presets.smooth}
        >
          {isRegister ? (
            <RegisterForm runtime={runtime} onLoginStateChange={handleLoginStateChange} />
          ) : (
            <LoginWithPassword runtime={runtime} onLoginStateChange={handleLoginStateChange} />
          )}
        </m.div>
      ) : (
        <div className="flex flex-col gap-4">
          {failed && (
            <p role="alert" className="mb-3 text-center text-sm text-red">
              {t("login.browser_failed")}
            </p>
          )}
          {IN_ELECTRON && isError && (
            <button
              type="button"
              disabled={isFetching}
              className="mb-3 w-full text-center text-sm text-accent"
              onClick={() => void refetch()}
            >
              {t("login.retry_providers")}
            </button>
          )}
          {/* Login Providers */}
          <div className="flex flex-col gap-2.5">
            {visibleProviders.map(([key, provider]) => (
              <div key={key}>
                <button
                  data-testid={`login-provider-${key}`}
                  type="button"
                  onClick={() => {
                    if (key === "credential") {
                      setFailed(false)
                      setIsEmail(true)
                    } else if (IN_ELECTRON) {
                      void signInWithBrowser(key, provider.name)
                    } else {
                      loginHandler(key, "app")
                    }
                  }}
                  className="group center relative w-full gap-2 rounded-xl border border-border bg-material-medium py-3.5 pl-5 font-medium backdrop-blur-sm transition-colors duration-200 hover:border-folo/30 hover:bg-folo/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-2"
                >
                  {provider.icon64 ? (
                    <img
                      className={cn(
                        "pointer-events-none absolute left-7 size-5 object-contain",
                        !provider.iconDark64 &&
                          "dark:brightness-[0.85] dark:hue-rotate-180 dark:invert",
                      )}
                      src={isDark ? provider.iconDark64 || provider.icon64 : provider.icon64}
                      alt=""
                      aria-hidden="true"
                    />
                  ) : (
                    <i
                      aria-hidden
                      className="i-mgc-mail-cute-re pointer-events-none absolute left-7 size-5 text-text-secondary"
                    />
                  )}
                  <span className="pointer-events-none relative z-10">
                    {t("login.continueWith", { provider: provider.name })}
                  </span>

                  {lastMethod === key && (
                    <m.div
                      className="pointer-events-none absolute -right-2 -top-2 z-20 rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-white"
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={Spring.presets.bouncy}
                    >
                      {t("login.lastUsed")}
                    </m.div>
                  )}
                </button>
              </div>
            ))}
          </div>

          {/* Footer Links */}
          <div className="flex flex-col gap-2">
            <div className="text-center text-xs leading-relaxed text-text-tertiary">
              <button
                type="button"
                onClick={() => handleOpenToken()}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-fill-secondary hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-2"
              >
                <i aria-hidden className="i-mgc-key-2-cute-re size-3.5" />
                <span>{t("login.enter_token")}</span>
              </button>
            </div>
            <div className="text-center text-xs leading-relaxed text-text-tertiary">
              <span>{t("login.agree_to")} </span>
              <button
                type="button"
                onClick={() => handleOpenLegal("tos")}
                className="text-accent transition-colors hover:text-accent/80 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-2"
              >
                {t("login.terms")}
              </button>
              <span> & </span>
              <button
                type="button"
                onClick={() => handleOpenLegal("privacy")}
                className="text-accent transition-colors hover:text-accent/80 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-2"
              >
                {t("login.privacy")}
              </button>
            </div>
          </div>
        </div>
      )}

      {!isEmail && !pending && (
        <>
          {/* Gradient Divider */}
          <div
            className="my-4 h-px"
            style={{
              background:
                "linear-gradient(to right, transparent, rgba(255, 92, 0, 0.2), transparent)",
            }}
          />

          {/* Switch Account Type */}
          <m.button
            data-testid={isRegister ? "register-switch-login" : "login-switch-register"}
            className="group w-full cursor-pointer pb-2 text-center text-sm font-medium transition-colors"
            onClick={() => setIsRegister(!isRegister)}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            <Trans
              t={t}
              i18nKey={isRegister ? "login.have_account" : "login.no_account"}
              components={{
                strong: (
                  <span className="text-accent transition-colors group-hover:text-accent/80" />
                ),
              }}
            />
          </m.button>
        </>
      )}
    </>
  )
  if (isMobile) {
    return Inner
  }

  return (
    <div className="center flex h-full" onClick={canClose ? modal.dismiss : undefined}>
      <m.div
        initial={{ opacity: 0, y: 20, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.95 }}
        transition={Spring.presets.smooth}
      >
        <div
          onClick={stopPropagation}
          tabIndex={-1}
          data-testid="login-modal"
          className="relative max-h-[95vh] w-[28rem] overflow-y-auto rounded-2xl border border-folo/20 bg-background p-6 shadow-2xl shadow-folo/10 backdrop-blur-xl"
        >
          {/* Inner glow layer */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at 50% 0%, rgba(255, 92, 0, 0.08), transparent 60%)",
            }}
          />

          {/* Content */}
          <div className="relative">{Inner}</div>
        </div>
      </m.div>
    </div>
  )
}
