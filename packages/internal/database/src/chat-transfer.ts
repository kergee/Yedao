import { resourceLock } from "./ResourceLock"

type Cell = string | number | null
type Query = (sql: string, bind?: Cell[]) => Promise<Cell[][]>
let query: Query | undefined
export function bindChatTransfer(driver: Query) {
  query = driver
}
const sessions = "id,title,created_at,updated_at,is_local"
const messages = "id,chat_id,role,created_at,metadata,status,finished_at,message_parts"

export async function chatHistory(replacement?: string) {
  const run = query
  if (!run) throw new Error("Database not ready")
  const release = await resourceLock.acquire()
  try {
    if (replacement === undefined) {
      const chats = await run(`SELECT ${sessions} FROM ai_chat_sessions ORDER BY id`)
      const rows = await run(
        `SELECT ${messages} FROM ai_chat_messages ORDER BY chat_id,created_at,rowid`,
      )
      return JSON.stringify({ chats, rows })
    }
    const { chats, rows }: { chats: Cell[][]; rows: Cell[][] } = JSON.parse(replacement)
    if (!Array.isArray(chats) || !Array.isArray(rows)) throw new Error("history")
    await run("BEGIN IMMEDIATE")
    try {
      await run("DELETE FROM ai_chat_messages")
      await run("DELETE FROM ai_chat_sessions")
      const ids = new Set<Cell>()
      for (const row of chats) {
        if (
          !Array.isArray(row) ||
          row.length !== 5 ||
          typeof row[0] !== "string" ||
          ![0, 1].includes(Number(row[4]))
        )
          throw new Error("session")
        ids.add(row[0])
        await run(`INSERT INTO ai_chat_sessions (${sessions}) VALUES (?,?,?,?,?)`, row)
      }
      for (const row of rows) {
        if (
          !Array.isArray(row) ||
          row.length !== 8 ||
          !ids.has(row[1]!) ||
          typeof row[0] !== "string" ||
          !["user", "assistant", "system"].includes(String(row[2]))
        )
          throw new Error("message")
        if (row[4] !== null) JSON.parse(String(row[4]))
        if (row[7] !== null && !Array.isArray(JSON.parse(String(row[7])))) throw new Error("parts")
        await run(`INSERT INTO ai_chat_messages (${messages}) VALUES (?,?,?,?,?,?,?,?)`, row)
      }
      await run("COMMIT")
    } catch (error) {
      await run("ROLLBACK")
      throw error
    }
    return replacement
  } finally {
    release()
  }
}
