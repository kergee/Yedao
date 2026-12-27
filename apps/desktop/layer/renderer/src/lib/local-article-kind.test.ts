import { describe, expect, it } from "vitest"

import { localArticleKind } from "./local-article-kind"

describe("local article kinds", () => {
  it("recognizes RSS link placeholders even with encoded arrows", () => {
    expect(
      localArticleKind(
        "rss-1",
        '<div><a href="https://www.infoq.cn/article/test">点击查看原文&gt;</a></div>',
      ),
    ).toBe("link")
    expect(localArticleKind("rss-1", "<p>Read more »</p>")).toBe("link")
    expect(localArticleKind("rss-1", "<p>Title</p>", "Title")).toBe("link")
    expect(localArticleKind("rss-1", "<p>https://example.org/</p>")).toBe("link")
  })
  it("distinguishes excerpts from links, multimedia, full articles and cloud entries", () => {
    expect(localArticleKind("rss-2", "<p>Some real content. 继续阅读</p>")).toBe("excerpt")
    expect(localArticleKind("rss-2", "<img src='post.png'>")).toBe("article")
    expect(localArticleKind("rss-2", "有正文的文章".repeat(120))).toBe("article")
    expect(localArticleKind("cloud-2", "点击查看原文")).toBe("article")
  })
})
