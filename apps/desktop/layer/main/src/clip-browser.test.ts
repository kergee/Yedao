import { EventEmitter } from "node:events"
import { afterEach, expect, it, vi } from "vitest"
import { renderArticle } from "./clip-browser"

const test = vi.hoisted(() => ({
  mode: "auto",
  routes: [] as string[],
  closed: 0,
  failScript: null as null | ((d: object) => void),
  evalStarted: false,
}))
vi.mock("./lib/proxy", () => ({
  currentNetwork: () => ({ rss: test.mode, address: "http://127.0.0.1:7890" }),
  browserRules: (route: string) => route,
}))
vi.mock("./network", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./network")>()),
  findProxy: async (address: string) => address,
}))
vi.mock("electron", () => ({
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      setDevicePermissionHandler: vi.fn(),
      on: vi.fn(),
      clearData: async () => {},
      closeAllConnections: async () => {},
      setProxy: async (route: string) => {
        test.routes.push(route)
      },
      webRequest: {
        onBeforeRequest: vi.fn(),
        onErrorOccurred: (fn: typeof test.failScript) => {
          test.failScript = fn
        },
      },
    }),
  },
  WebContentsView: class {
    private destroyed = false
    setBounds() {}
    webContents = Object.assign(new EventEmitter(), {
      setAudioMuted: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      setWebRTCIPHandlingPolicy: vi.fn(),
      loadURL: async () => {},
      isDestroyed: () => this.destroyed,
      close: () => {
        this.destroyed = true
        test.closed++
        this.webContents.emit("destroyed")
      },
      executeJavaScriptInIsolatedWorld: async () => {
        test.evalStarted = true
        if (test.routes.at(-1) === "proxy")
          return { url: "https://x.com/demo/status/123", locked: true }
        return new Promise<never>(() => {})
      },
    })
  },
}))

afterEach(() => {
  test.routes.length = 0
  test.evalStarted = false
  test.closed = 0
})
it("releases a pending DOM read when the direct X script fails and tries the proxy once", async () => {
  const url = new URL("https://x.com/demo/status/123")
  const job = renderArticle(url, async () => true, new AbortController().signal)
  await vi.waitFor(() => expect(test.evalStarted).toBe(true), { timeout: 2500 })
  test.failScript?.({
    resourceType: "script",
    url: "https://abs.twimg.com/script.js",
    error: "net::ERR_CONNECTION_RESET",
  })
  expect(await job).toBeUndefined()
  expect(test.routes).toEqual(["direct", "proxy"])
  expect(test.closed).toBe(2)
})
it("never retries a canceled page on the proxy, even mid-read", async () => {
  const stop = new AbortController()
  const job = renderArticle(new URL("https://example.org/"), async () => true, stop.signal)
  await vi.waitFor(() => expect(test.evalStarted).toBe(true), { timeout: 2500 })
  stop.abort()
  await job
  expect(test.closed).toBe(1)
  expect(test.routes).toEqual(["direct"])
})
