import { FeedViewType } from "@follow/constants"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { FooterMarkItem } from "./FooterMarkItem"

const env = vi.hoisted(() => ({ desktop: true }))
vi.mock("@follow/shared/constants", () => ({
  get IN_ELECTRON() {
    return env.desktop
  },
}))
vi.mock("~/constants/ui", () => ({ readableContentMaxWidthClassName: "" }))
vi.mock("./mark-all-button", () => ({
  FlatMarkAllReadButton: () => <button type="button">Mark above</button>,
}))
vi.mock("~/modules/plan-upgrade/TimelineRetentionNote", () => ({
  TimelineRetentionNote: () => <p>Cloud retention</p>,
}))

describe("timeline footer", () => {
  it.each([FeedViewType.Articles, FeedViewType.All, FeedViewType.SocialMedia])(
    "does not advertise cloud retention on desktop view %s",
    (view) => {
      env.desktop = true
      const html = renderToStaticMarkup(<FooterMarkItem view={view} />)
      expect(html).toContain("Mark above")
      expect(html).not.toContain("Cloud retention")
    },
  )
  it("keeps the cloud retention component on the web", () => {
    env.desktop = false
    expect(renderToStaticMarkup(<FooterMarkItem view={FeedViewType.Articles} />)).toContain(
      "Cloud retention",
    )
  })
})
