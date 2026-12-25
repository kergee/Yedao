import { app, protocol } from "electron"
import path from "pathe"

import { e2eUserDataDir } from "./env"

app.setName("页岛")
if (e2eUserDataDir) {
  app.setPath("userData", e2eUserDataDir)
} else {
  app.setPath("userData", path.join(app.getPath("appData"), "Yedao"))
}
app.setPath("sessionData", app.getPath("userData"))

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      bypassCSP: true,
      supportFetchAPI: true,
      secure: true,
    },
  },
])
