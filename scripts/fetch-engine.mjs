#!/usr/bin/env node
// Fetch the pinned official DeskDive engine release archive for one target,
// verify its SHA-256 against the values published in the upstream release,
// and stage it as a Tauri sidecar (src-tauri/binaries/deskdive-<triple>)
// plus its license files (src-tauri/engine-licenses/).
//
// Usage: node scripts/fetch-engine.mjs [target-triple]
// Default target is detected from the host. Runs in CI (server-side) so the
// engine archive is never downloaded to an end user's computer at build time;
// end users only download the finished installer.
//
// Upstream: https://github.com/lymvista/DeskDive (MIT OR Apache-2.0).
// Hashes below are from the v0.6.0-rc1 release SHA256SUMS (release candidate, not stable).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ENGINE_VERSION = "v0.6.0-rc1";
export const ASSETS = {
  "x86_64-pc-windows-msvc": {
    archive: "deskdive-x86_64-pc-windows-msvc.zip",
    sha256: "515bef24c187358bf72d10b70ce25874984bbec59a912b57f3a2723924268c12",
    binary: "deskdive.exe",
  },
  "aarch64-apple-darwin": {
    archive: "deskdive-aarch64-apple-darwin.tar.gz",
    sha256: "4dd65e0ade5f0b3069c8f6cada8021f85ebfc62524600313b1f89e6a2b3f31d2",
    binary: "deskdive",
  },
  "x86_64-apple-darwin": {
    archive: "deskdive-x86_64-apple-darwin.tar.gz",
    sha256: "8ec0de4ba01ab6f128f880c4361ecf3caf8c7f38b877b6eb336aec3084b88f33",
    binary: "deskdive",
  },
  "x86_64-unknown-linux-gnu": {
    archive: "deskdive-x86_64-unknown-linux-gnu.tar.gz",
    sha256: "1b25cb84985f1552354506c80f39d96b89c4de234cf9f24ce9f5b45cd630bb03",
    binary: "deskdive",
  },
  "aarch64-unknown-linux-gnu": {
    archive: "deskdive-aarch64-unknown-linux-gnu.tar.gz",
    sha256: "650d1f76ef8129ae78b1c1b2286a36e223c3f4318df7c6e1a327eabf1e910320",
    binary: "deskdive",
  },
};

export function hostTarget(platform = process.platform, arch = process.arch) {
  const key = `${platform}/${arch}`;
  const map = {
    "win32/x64": "x86_64-pc-windows-msvc",
    "darwin/arm64": "aarch64-apple-darwin",
    "darwin/x64": "x86_64-apple-darwin",
    "linux/x64": "x86_64-unknown-linux-gnu",
    "linux/arm64": "aarch64-unknown-linux-gnu",
  };
  if (!map[key]) throw new Error(`Unsupported host ${key}; pass a target triple explicitly.`);
  return map[key];
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(full, name);
      if (hit) return hit;
    } else if (entry.name === name) return full;
  }
  return null;
}

async function main() {
  const target = process.argv[2] || hostTarget();
  const asset = ASSETS[target];
  if (!asset) throw new Error(`Unknown target ${target}. Known: ${Object.keys(ASSETS).join(", ")}`);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const url = `https://github.com/lymvista/DeskDive/releases/download/${ENGINE_VERSION}/${asset.archive}`;
  console.log(`Fetching DeskDive engine ${ENGINE_VERSION} for ${target}\n  ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const digest = createHash("sha256").update(buf).digest("hex");
  if (digest !== asset.sha256) {
    throw new Error(`SHA-256 mismatch for ${asset.archive}\n  expected ${asset.sha256}\n  got      ${digest}`);
  }
  console.log(`SHA-256 verified: ${digest}`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "deskdive-engine-"));
  const archivePath = path.join(tmp, asset.archive);
  fs.writeFileSync(archivePath, buf);
  const extractDir = path.join(tmp, "extracted");
  fs.mkdirSync(extractDir);
  if (asset.archive.endsWith(".zip")) {
    // Use bsdtar on every platform instead of PowerShell Expand-Archive.
    // Expand-Archive has been observed to fail on current Windows runners
    // while calling an incompatible ZipFileExtensions overload.
    // Windows hosted runners include tar.exe (bsdtar), which handles ZIP
    // archives without relying on the PowerShell archive module.
    execFileSync("tar", ["-xf", archivePath, "-C", extractDir], { stdio: "inherit" });
  } else {
    execFileSync("tar", ["-xzf", archivePath, "-C", extractDir], { stdio: "inherit" });
  }

  const binarySrc = findFile(extractDir, asset.binary);
  if (!binarySrc) throw new Error(`Engine binary ${asset.binary} not found inside ${asset.archive}`);
  const binariesDir = path.join(root, "src-tauri", "binaries");
  fs.mkdirSync(binariesDir, { recursive: true });
  const ext = target.includes("windows") ? ".exe" : "";
  const sidecar = path.join(binariesDir, `deskdive-${target}${ext}`);
  fs.copyFileSync(binarySrc, sidecar);
  if (process.platform !== "win32") fs.chmodSync(sidecar, 0o755);
  console.log(`Sidecar staged: ${path.relative(root, sidecar)}`);

  // Ship upstream license/notice files inside the installer (MIT OR Apache-2.0).
  const licenseDir = path.join(root, "src-tauri", "engine-licenses");
  fs.mkdirSync(licenseDir, { recursive: true });
  for (const name of ["LICENSE-MIT", "LICENSE-APACHE", "NOTICE"]) {
    const src = findFile(extractDir, name);
    if (src) fs.copyFileSync(src, path.join(licenseDir, name));
  }
  const thirdParty = findFile(extractDir, "THIRD_PARTY_LICENSES");
  // findFile only matches files; also check for the directory form.
  const tpDir = [path.join(extractDir, "THIRD_PARTY_LICENSES")].find((p) => fs.existsSync(p) && fs.statSync(p).isDirectory());
  if (tpDir) fs.cpSync(tpDir, path.join(licenseDir, "THIRD_PARTY_LICENSES"), { recursive: true });
  else if (thirdParty) fs.copyFileSync(thirdParty, path.join(licenseDir, "THIRD_PARTY_LICENSES"));
  fs.writeFileSync(path.join(licenseDir, "ENGINE-VERSION.txt"),
    `Bundled DeskDive engine ${ENGINE_VERSION} (${target})\nSource: https://github.com/lymvista/DeskDive/releases/tag/${ENGINE_VERSION}\nArchive: ${asset.archive}\nSHA-256: ${asset.sha256}\nLicense: MIT OR Apache-2.0 (see LICENSE-MIT / LICENSE-APACHE)\n`);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("Done.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
