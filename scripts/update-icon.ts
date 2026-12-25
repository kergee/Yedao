import fs from "node:fs"

import { icons } from "@iconify-json/mingcute"

// The find bar is a standalone HTML document without the Tailwind stylesheet.
const bar = {
  previous: icons.icons["back-2-line"]!.body,
  next: icons.icons["forward-2-line"]!.body,
  close: icons.icons["close-line"]!.body,
}
fs.writeFileSync(
  "apps/desktop/layer/main/src/manager/find-bar-icons.ts",
  `// Generated from MingCute via Iconify. See icons/NOTICE.txt.
export const findBarIcons = ${JSON.stringify(bar, null, 2)}
`,
)
