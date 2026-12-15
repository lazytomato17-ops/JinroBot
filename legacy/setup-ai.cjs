// Download only during setup. Never send Discord, database or GitHub credentials.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { execFileSync } = require("node:child_process");

const tag = "b11865";
const platform = {
  win32: ["win-cpu-x64.zip", "06be7290f2e86aec5e86bdc8afda50c211163b30c89d3e01726bfb3fc32552a4"],
  linux: ["ubuntu-x64.tar.gz", "b59572aebe7df4de33b87d58a84a183d4ee0be4d5c8fe82df77b68ea65bc8bd6"],
}[process.platform];
const root = path.join(__dirname, ".local-ai");
const build = path.join(root, tag + "-" + process.platform);
const serverName = process.platform === "win32" ? "llama-server.exe" : "llama-server";
const modelName = "LFM2.5-1.2B-JP-202606-Q4_K_M.gguf";
const model = path.join(root, modelName);
const weights = "https://huggingface.co/LiquidAI/LFM2.5-1.2B-JP-202606-GGUF/resolve/8c74801fdfe71394c59d3f519b86de305ff49f00/" + modelName;
const modelSha = "23d4d4060cb06463563f6e8644bbbc7d1cb0bfe4cf21d5edf3ccc6f515fd44bb";

const encoder = path.join(root, "multilingual-e5-small-q8_0.gguf");
const encoderURL = "https://huggingface.co/janusz-bit/multilingual-e5-small-gguf/resolve/main/multilingual-e5-small-q8_0.gguf";
const encoderSha = "3a98dd889ee152d923991c60df2fad21e39f7441a5ee302a0a050d5137993b60";

function serverPath(dir = build) {
  if (!fs.existsSync(dir)) return;
  const file = fs.readdirSync(dir, { recursive: true }).find(name => path.basename(name) === serverName);
  if (file) return path.join(dir, file);
}

async function verify(file, digest) {
  const hash = createHash("sha256");
  for await (const data of fs.createReadStream(file)) hash.update(data);
  if (hash.digest("hex") !== digest) throw new Error(path.basename(file) + " のSHA-256が一致しません。");
}

async function download(url, file, digest) {
  console.log("ダウンロード中　" + path.basename(file));
  const res = await fetch(url, { signal: AbortSignal.timeout(30 * 60_000) });
  if (!res.ok) throw new Error(new URL(url).hostname + " HTTP " + res.status);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file, { flags: "wx" }));
  await verify(file, digest);
}

async function setup() {
  if (process.arch !== "x64" || !platform) throw new Error("Windows x64 / Ubuntu x64 用です。");
  fs.mkdirSync(root, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(root, "download-"));
  try {
    if (!serverPath()) {
      const [archive, sha] = platform;
      const url = "https://github.com/ggml-org/llama.cpp/releases/download/" + tag + "/llama-" + tag + "-bin-" + archive;
      const packed = path.join(tmp, archive);
      await download(url, packed, sha);
      const unpack = path.join(tmp, "llama");
      fs.mkdirSync(unpack);
      const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
      execFileSync(tar, ["-xf", packed, "-C", unpack]);
      if (!serverPath(unpack)) throw new Error("llama-server が見つかりません。");
      fs.renameSync(unpack, build);
    }
    for (const [dest, url, hash] of [[model, weights, modelSha], [encoder, encoderURL, encoderSha]]) {
      if (fs.existsSync(dest)) await verify(dest, hash);
      else {
        const file = path.join(tmp, path.basename(dest));
        await download(url, file, hash);
        fs.renameSync(file, dest);
      }
    }
    console.log("llama.cpp " + tag + " / LFM2.5 JP / multilingual-e5 準備完了");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { setup, serverPath, model, encoder, verify };
if (require.main === module) setup().catch(error => { console.error(error.message); process.exitCode = 1; });
