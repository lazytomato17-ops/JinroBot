// Supervise the two local processes independently. No model downloads on startup.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { model, serverPath } = require("./setup-ai.cjs");

const base = "http://127.0.0.1:18083";
function aiEnvironment() {
  const allowed = ["SystemRoot", "WINDIR", "PATH", "TEMP", "TMP", "TMPDIR", "HOME", "LANG"];
  return Object.fromEntries(allowed.filter(k => process.env[k]).map(k => [k, process.env[k]]));
}

function startAI() {
  const file = serverPath();
  if (!file || !fs.existsSync(model)) throw new Error("先に setup-home.cmd または npm run home:setup を実行してください。");
  return spawn(file, ["-m", model, "--host", "127.0.0.1", "--port", "18083", "-a", "jinro",
    "-c", "2048", "-np", "1", "-t", "2", "-tb", "2", "--jinja", "--no-webui", "--log-disable"],
    { cwd: path.dirname(file), env: aiEnvironment(), stdio: "ignore", windowsHide: true });
}

async function healthy() {
  try {
    const response = await fetch(base + "/health", { signal: AbortSignal.timeout(2000), redirect: "error" });
    return response.ok && (await response.json()).status === "ok";
  } catch { return false; }
}

async function unused(port) {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", () => reject(new Error("ポート " + port + " が使用中です。二重起動していないか確認してください。")));
    probe.listen(port, "127.0.0.1", () => probe.close(resolve));
  });
}

function supervise(label, launch, probe, interval = 15000) {
  let stopped = false, child, timer, retry = 2000;
  function run() {
    let failures = 0, ready = false;
    const started = Date.now();
    const current = child = launch();
    current.once("error", error => console.error(label + " 起動エラー", error.code));
    current.once("close", code => {
      clearTimeout(timer);
      if (stopped) return;
      if (Date.now() - started >= 60000) retry = 2000;
      console.warn(label + " 終了 (" + code + ")。" + retry / 1000 + "秒後に再起動します。");
      timer = setTimeout(run, retry);
      retry = Math.min(60000, retry * 2);
    });
    if (!probe) return;
    async function check() {
      const ok = await probe();
      if (stopped || current !== child || current.exitCode !== null || current.signalCode) return;
      if (ok && !ready) console.log(label + " 準備完了");
      ready = ready || ok;
      failures = ok ? 0 : failures + 1;
      if (failures >= 4) {
        console.warn(label + " が応答しません。再起動します。");
        current.kill("SIGKILL");
      } else timer = setTimeout(check, interval);
    }
    timer = setTimeout(check, 3000);
  }
  run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    child?.kill();
  };
}

async function main(checkOnly) {
  process.chdir(__dirname);
  if (!checkOnly) {
    const config = { ...require("dotenv").config().parsed, ...process.env };
    if (!config.DISCORD_TOKEN || !config.SUPABASE_URL || !(config.SUPABASE_SECRET_KEY || config.SUPABASE_KEY))
      throw new Error("legacy/.env に DISCORD_TOKEN、SUPABASE_URL、SUPABASE_SECRET_KEY を設定してください。");
    await unused(10000);
  }
  await unused(18083);
  const stops = [];
  const shutdown = () => { while (stops.length) stops.pop()(); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  process.once("exit", shutdown);
  if (checkOnly) {
    const ai = startAI();
    stops.push(() => ai.kill());
    ai.once("error", e => console.error(e.code));
    try {
      for (let i = 0; i < 60; i++) {
        if (ai.exitCode !== null || !ai.pid) throw new Error("llama-server が起動できませんでした。終了コード " + ai.exitCode);
        if (await healthy()) return await require("./check-local-ai.cjs").check();
        await wait(500);
      }
      throw new Error("AIの起動がタイムアウトしました。");
    } finally { shutdown(); }
  }
  stops.push(supervise("AI", startAI, healthy));
  stops.push(supervise("Bot", () => spawn(process.execPath, ["-r", "dotenv/config", "dist/legacy/src/index.js"], {
    cwd: __dirname, stdio: "inherit",
    env: { ...process.env, JINRO_HOME: "1", PORT: "10000", JINRO_LOCAL_LLM: "1", JINRO_LOCAL_NLU: "1" },
  })));
}

module.exports = { supervise, aiEnvironment, unused };
if (require.main === module) main(process.argv[2] === "--check").catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
