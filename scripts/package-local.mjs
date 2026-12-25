import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"

import { createPackage } from "@electron/asar"
import { basename, join } from "pathe"

const require = createRequire(import.meta.url)
const { resedit } = require("@electron/packager/dist/resedit.js")
const desktop = "apps/desktop"
const pkg = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"))
// Keep upstream protocol compatibility separate from the public desktop release.
const { productName: appName, yedaoVersion: version } = pkg
if (!/^\d+\.\d+\.\d+$/.test(version) || version.split(".").some((n) => Number(n) > 65535))
  throw new Error("Invalid Windows version")
const out = join("local-build", `Yedao-${version}`)
const target = join(out, "Yedao.exe")
const runtimeVersion = pkg.devDependencies.electron
if (process.platform !== "win32" || process.arch !== "x64")
  throw new Error("The local package targets Windows x64.")
if (!existsSync(join(desktop, pkg.main)))
  throw new Error("Build the desktop app with electron-vite first.")
mkdirSync(".local-work", { recursive: true })
if (!existsSync(target)) {
  const archive = "local-electron.zip"
  const filename = `electron-v${runtimeVersion}-win32-x64.zip`
  if (!existsSync(archive))
    throw new Error(`Save ${filename} as ${archive} in the repository root.`)
  const checksums = JSON.parse(
    readFileSync(require.resolve("electron/checksums.json", { paths: [desktop] }), "utf8"),
  )
  const digest = createHash("sha256").update(readFileSync(archive)).digest("hex")
  if (digest !== checksums[filename]) throw new Error(`Unexpected checksum for ${filename}.`)
  const runtime = mkdtempSync(".local-work/runtime-")
  execFileSync("tar.exe", ["-xf", archive, "-C", runtime], { windowsHide: true })
  const executable = join(runtime, "electron.exe")
  await resedit(executable, {
    iconPath: join(desktop, "resources/icon.ico"),
    fileVersion: version,
    productVersion: version,
    productName: appName,
    win32Metadata: {
      FileDescription: appName,
      InternalName: "Yedao",
      OriginalFilename: "Yedao.exe",
      CompanyName: "Local build",
    },
  })
  cpSync(runtime, out, {
    recursive: true,
    filter: (path) => !["electron.exe", "default_app.asar"].includes(basename(path)),
  })
  cpSync(executable, target)
}
if (readFileSync(join(out, "version"), "utf8").trim() !== runtimeVersion)
  throw new Error(
    "The output contains a different Electron runtime. Choose a fresh local build version.",
  )
const stage = mkdtempSync(".local-work/stage-")
cpSync(join(desktop, "dist"), join(stage, "dist"), { recursive: true })
mkdirSync(join(stage, "resources"))
for (const name of ["icon.png", "icon-tray.ico"])
  cpSync(join(desktop, "resources", name), join(stage, "resources", name))
writeFileSync(
  join(stage, "package.json"),
  JSON.stringify({
    name: "yedao",
    type: "module",
    productName: appName,
    main: pkg.main,
    version,
    upstreamVersion: pkg.version,
    runtimeVersion: pkg.runtimeVersion,
  }),
)
// Runtime dependencies retained from the original Electron Forge package.
const modules = JSON.parse(readFileSync("scripts/runtime-modules.json", "utf8"))
for (const name of modules) {
  const src = existsSync(join(desktop, "node_modules", name))
    ? join(desktop, "node_modules", name)
    : join("node_modules", name)
  if (existsSync(src))
    cpSync(src, join(stage, "node_modules", name), {
      recursive: true,
      dereference: true,
      filter: (path) => !path.endsWith(".map"),
    })
}
await createPackage(stage, join(out, "resources/app.asar"))
copyFileSync("scripts/device-cli.mjs", join(out, "resources/device-cli.mjs"))
writeFileSync(
  join(out, "YedaoCLI.cmd"),
  [
    "@echo off",
    "setlocal DisableDelayedExpansion",
    'set "ELECTRON_RUN_AS_NODE=1"',
    '"%~dp0Yedao.exe" --no-warnings=ExperimentalWarning "%~dp0resources\\device-cli.mjs" %*',
    "exit /b %errorlevel%",
    "",
  ].join("\r\n"),
)
copyFileSync("LICENSE", join(out, "Folo-LICENSE.txt"))
copyFileSync("icons/NOTICE.txt", join(out, "Icon-NOTICE.txt"))
copyFileSync("icons/Apache-2.0.txt", join(out, "Apache-2.0.txt"))

cpSync("LICENSES", join(out, "LICENSES"), { recursive: true })
copyFileSync("NOTICE.md", join(out, "NOTICE.md"))
copyFileSync("node_modules/@fontsource/sn-pro/LICENSE", join(out, "LICENSES/SN-Pro-OFL.txt"))

const zip = `${out}-win-x64.zip`
execFileSync("tar.exe", ["-a", "-cf", zip, "-C", "local-build", basename(out)], {
  windowsHide: true,
})
console.log("Packaged", target, zip)
