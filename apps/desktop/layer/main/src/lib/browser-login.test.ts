import { describe, expect, it } from "vitest"

import { receiveBrowserLogin } from "./browser-login"

const origin = "https://app.folo.is"

describe("desktop browser login", () => {
  it.each(["google", "github", "apple"])(
    "accepts a single %s callback on loopback",
    async (provider) => {
      const controller = new AbortController()
      const { promise, resolve } = Promise.withResolvers<string>()
      const result = receiveBrowserLogin(
        origin,
        provider,
        async (url) => resolve(url),
        controller.signal,
      )
      try {
        const url = new URL(await promise)
        expect(url.origin + url.pathname).toBe(`${origin}/login`)
        expect(url.searchParams.get("provider")).toBe(provider)
        const callback = new URL(url.searchParams.get("cli_callback")!)
        expect(callback.hostname).toBe("127.0.0.1")
        expect((await fetch(callback)).status).toBe(400)
        expect((await fetch(new URL("/wrong?token=no", callback))).status).toBe(400)
        expect((await fetch(`${callback.href}?token=a&token=b`)).status).toBe(400)
        callback.searchParams.set("token", "test-ticket")
        const response = await fetch(callback)
        expect(response.status).toBe(200)
        expect(response.headers.get("cache-control")).toBe("no-store")
        expect(await response.text()).not.toContain("test-ticket")
        await expect(result).resolves.toBe("test-ticket")
        await expect(fetch(callback)).rejects.toThrow()
      } finally {
        controller.abort()
      }
    },
  )
  it("releases the listener when cancelled", async () => {
    const controller = new AbortController()
    let callback = ""
    const result = receiveBrowserLogin(
      origin,
      "google",
      async (url) => {
        callback = new URL(url).searchParams.get("cli_callback")!
        controller.abort()
      },
      controller.signal,
    )
    await expect(result).rejects.toThrow()
    expect(callback).toMatch(/^http:/)
    await expect(fetch(callback)).rejects.toThrow()
  })
  it("rejects unknown providers and browser errors", async () => {
    const signal = new AbortController().signal
    await expect(receiveBrowserLogin(origin, "other", async () => {}, signal)).rejects.toThrow()
    await expect(
      receiveBrowserLogin(
        origin,
        "github",
        async () => {
          throw new Error("failed")
        },
        signal,
      ),
    ).rejects.toThrow()
  })
})
