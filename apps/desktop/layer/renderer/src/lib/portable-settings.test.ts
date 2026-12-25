import { expect, it, vi } from "vitest"

import { applySettings, collectSettings } from "./portable-settings"

vi.mock("@follow/store/user/getters", () => ({ whoami: () => null }))
vi.mock("./device-rule-settings", () => ({ deviceRequest: vi.fn() }))
it("remaps only current tasks, transfers preferences and leaves authentication alone", () => {
  localStorage.clear()
  const task = {
    owner: "source",
    id: "abc",
    name: "task",
    instructions: "read",
    prompt: "{}",
    schedule: { type: "daily", timeOfDay: new Date().toISOString() },
    next: 100,
    result: "answer",
  }
  localStorage.setItem(
    "folo.device.tasks.v1",
    JSON.stringify([task, { ...task, id: "two", owner: "other" }]),
  )
  localStorage.setItem("follow:auth_session_token", "excluded")
  localStorage.setItem("follow:ui", '{"font":"reading"}')
  localStorage.setItem("device.auto.translation", "true")
  const saved = { ...collectSettings(localStorage, "source"), history: "test" }
  expect(JSON.stringify(saved)).not.toMatch(/excluded|other/)
  localStorage.clear()
  localStorage.setItem("follow:auth_session_token", "kept")
  const { undo } = applySettings(localStorage, "guest", saved)
  expect(localStorage.getItem("follow:auth_session_token")).toBe("kept")
  expect(JSON.parse(localStorage.getItem("folo.device.tasks.v1")!)).toMatchObject([
    { owner: "guest", result: "answer", running: false },
  ])
  expect(collectSettings(localStorage, "guest")).toMatchObject({ preferences: saved.preferences })
  undo()
  expect(localStorage.getItem("follow:ui")).toBeNull()
  expect(() =>
    applySettings(localStorage, "guest", {
      ...saved,
      preferences: { "follow:auth_session_token": "bad" },
    }),
  ).toThrow()
  expect(localStorage.getItem("follow:auth_session_token")).toBe("kept")
})
