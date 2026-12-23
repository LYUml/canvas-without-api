import { spawnSync } from "node:child_process";
import path from "node:path";
export function transform(input, decode = false) {
  if (process.platform !== "win32") return input;
  const op = decode ? "Unprotect" : "Protect";
  const script =
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
    op +
    "($bytes,$null,'CurrentUser'))";
  const r = spawnSync(
    path.join(
      process.env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      input: decode ? input : Buffer.from(input).toString("base64"),
      encoding: "utf8",
      windowsHide: true,
    },
  );
  if (r.status !== 0 || !r.stdout.trim())
    throw Error("Session protection failed. Run login again.");
  return decode
    ? Buffer.from(r.stdout.trim(), "base64").toString()
    : r.stdout.trim();
}
