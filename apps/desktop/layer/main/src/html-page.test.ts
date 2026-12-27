import { describe, expect, it, vi } from "vitest"

import { fileLayout, safeName } from "./html-export"
import { archiveIndex, articlePage, parseArticle } from "./html-page"

vi.mock("electron", () => ({ dialog: {}, shell: {} }))
vi.mock("./lib/i18n", () => ({ i18n: { language: "en" }, t: (k: string) => k }))

const l = {
  lang: "zh-CN",
  archive: "页岛收藏",
  original: "原文",
  missing: "未保存",
  media: "媒体",
  summary: "摘要",
  untitled: "无标题",
  uncategorized: "未分类",
}
const entry = {
  id: "1",
  title: '标题 <a> & "test"',
  url: "https://example.org/a/b",
  source: "Source A",
  published: 0,
  author: "Author",
}
const html = (content: string) => {
  const parsed = parseArticle(content, entry.url)
  return Array.from(
    articlePage(entry, parsed, l, (src) =>
      src === "https://example.org/a/photo.jpg" ? "data:image/jpeg;base64,AAAA" : undefined,
    ),
  ).join("")
}

describe("standalone articles", () => {
  const style = {
    fontSize: 19,
    lineHeight: 2.2,
    dark: true,
    accent: "rgb(200, 20, 0)",
    fontFamily: '"Microsoft YaHei", sans-serif',
    css: ':host-context([data-print-entry^="rss-clip-"]) #follow-entry-render img {width:auto}',
  }
  const styled = (css = style.css, id = "rss-clip-secret") =>
    Array.from(
      articlePage(
        { ...entry, id },
        parseArticle(
          '<div><table><tr><td>x</td></tr></table><p><a href="a"><img src="photo.jpg"></a></p><pre>text</pre></div>',
          entry.url,
        ),
        l,
        () => "data:image/jpeg;base64,AAAA",
        true,
        undefined,
        { ...style, css },
      ),
    ).join("")
  it("adapts reader CSS to standalone HTML without exposing the entry id", () => {
    const doc = styled()
    expect(doc).toContain('data-print-entry="rss-clip-page"')
    expect(doc).toContain(':scope:is([data-print-entry^="rss-clip-"]) #follow-entry-render')
    expect(doc).toContain("font-size:19px;line-height:2.2")
    expect(doc).toContain("color-scheme:dark")
    expect(doc).toContain("<div><table>")
    expect(doc).toContain('<span data-photo-src=""><img')
    expect(doc).toContain("<div><pre>text</pre></div>")
    expect(doc).not.toContain("rss-clip-secret")
    expect(styled("", "rss-other")).toContain('data-print-entry="page"')
    expect(html("<p>original</p>")).not.toContain("data-print-entry")
  })
  it.each([
    "</style><script>alert(1)</script>",
    '@import "https://example.com/styles";',
    "p{background:u\\72l(https://host)}",
    'p{background:image-set("https://host" 1x)}',
  ])("omits unsafe custom rules %s", (css) => {
    const doc = styled(css)
    expect(doc).not.toContain(css)
    expect(doc).toContain("default-src 'none'")
    expect(doc).toContain("<pre>text</pre>")
  })
  it("keeps source, code, table, formulas and absolute links without external resource dependencies", () => {
    const doc =
      html(`<h2>标题</h2><p>正文 <a href="../post#item">link</a></p><pre><code>&lt;x&gt;</code></pre>
      <math><msup><mi>x</mi><mn>2</mn></msup></math><table><tr><td colspan="2">x</td></tr></table>
      <img data-src="photo.jpg" src="placeholder.jpg" srcset="loader" alt="example"><img src="/missing">
      <video src="v.mp4"></video>`)
    expect(doc).toContain("Source A · Author")
    expect(doc).toContain("<pre><code>&lt;x&gt;</code></pre>")
    expect(doc).toContain('<td colspan="2">x</td>')
    expect(doc).toContain("<msup><mi>x</mi><mn>2</mn></msup>")
    expect(doc).toContain('href="https://example.org/post#item"')
    expect(doc).toContain('href="https://example.org/a/v.mp4"')
    expect(doc).toContain('src="data:image/jpeg;base64,AAAA"')
    expect(doc).toContain("未保存")
    expect(doc).not.toMatch(/srcset|src="https?:|<video|index\.html|app:\/\//)
  })
  it("discards all publisher scripts, active attributes, unsafe links and tracking pixels", () => {
    const doc =
      html(`<script>bad()</script><style>bad</style><form>bad</form><a href="javascript:bad()">ok</a>
      <a href="file:///private">private</a><a href="https://secret:password@example.org/">no</a>
      <img src="photo.jpg" onload="bad()" alt="&quot;&gt;&lt;script&gt;"><img width="1" src="pixel">
      <svg onload="bad()"></svg>`)
    expect(doc).not.toMatch(/bad|<script|onload|javascript:|file:|password|pixel/)
    expect(doc).toContain("标题 &lt;a&gt; &amp; &quot;test&quot;")
    expect(doc).toContain("default-src 'none'")
  })
  it("labels excerpts and resolves each missing photo just once", () => {
    expect(html("<p>Excerpt…</p>")).toContain("<aside>摘要</aside>")
    expect(html("<p>短文章。</p>")).not.toContain("<aside>")
    expect(html('<a href="/source">点击查看原文&gt;</a>')).toContain("<aside>")
    expect(html('<p>[caption id="post1"]说明[/caption]</p>')).toContain("<p>说明</p>")
    expect(html('<code>[caption id="post1"]说明[/caption]</code>')).toContain("[/caption]")
    expect(
      parseArticle('<img src="/a"><img src="/a#1"><img src="file:///x">', entry.url).urls,
    ).toEqual(["https://example.org/a"])
  })
  it("creates Windows-safe, distinct names and a relocatable index with one article per link", () => {
    const entries = fileLayout(
      ["A/BC", "A/BC", "a:bc", "index.html", "..", ""].map((folder, i) => ({
        ...entry,
        folder,
        title: "同名 # 100% " + (i % 2 ? "X" : "x"),
      })),
      l,
    )
    expect(new Set(entries.map((a) => (a.directory + "/" + a.file).toLowerCase())).size).toBe(
      entries.length,
    )
    expect(safeName("CON.txt")).toBe("_CON.txt")
    expect(safeName("..")).toBe("_")
    expect(safeName("x".repeat(71) + "🌍")).toHaveLength(71)
    const doc = archiveIndex(entries, l)
    expect(doc).toContain("未分类")
    for (const a of entries)
      expect(doc).toContain(
        `href="${encodeURIComponent(a.directory)}/${encodeURIComponent(a.file)}"`,
      )
    expect(doc).not.toContain("file://")
  })
})
