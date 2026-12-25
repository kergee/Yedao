import { randomUUID } from "node:crypto"
import { createServer } from "node:http"

const host = "127.0.0.1"

// Use the same web flow as Folo CLI without taking ownership of the installed app's protocols.
export function receiveBrowserLogin(
  webOrigin: string,
  provider: string,
  open: (url: string) => Promise<void>,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const login = new URL("/login", webOrigin)
    if (login.protocol !== "https:" || !["google", "github", "apple"].includes(provider)) {
      throw new Error("Invalid login provider")
    }
    const path = `/callback/${randomUUID()}`
    let authority = ""
    let settled = false
    const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
      res.setHeader("Cache-Control", "no-store")
      res.setHeader("Referrer-Policy", "no-referrer")
      res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
      res.setHeader("Connection", "close")
      const [route, query] = (req.url ?? "").split("?")
      const values = new URLSearchParams(query).getAll("token")
      const token = values[0]
      if (
        settled ||
        req.method !== "GET" ||
        req.headers.host !== authority ||
        route !== path ||
        values.length !== 1 ||
        !token?.trim() ||
        token.length > 4096
      ) {
        res.writeHead(400).end()
        return
      }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
      res.end(
        "授权已收到，请返回 页岛 查看登录结果。 / Return to Yedao to check sign-in. / 页岛 に戻ってログインを確認してください。",
      )
      finish(token)
    })
    const cancel = () => finish()
    function finish(token?: string) {
      if (settled) return
      settled = true
      signal.removeEventListener("abort", cancel)
      server.close()
      if (token) resolve(token)
      else reject(new Error("Browser login interrupted"))
    }
    signal.addEventListener("abort", cancel, { once: true })
    server.once("error", cancel)
    server.listen({ host, port: 0, signal }, () => {
      const address = server.address()
      if (settled || !address || typeof address === "string") return cancel()
      authority = `${host}:${address.port}`
      login.searchParams.set("provider", provider)
      login.searchParams.set("cli_callback", `http://${authority}${path}`)
      void open(login.href).catch(cancel)
    })
  })
}
