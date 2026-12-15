// Supervise the local processes independently. No model downloads on startup.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { model, encoder, serverPath } = require("./setup-ai.cjs");

const services = [
  { label: "LFM2.5 JP", model, port: 18083, args: ["-a", "jinro", "-c", "2048", "-np", "1", "--jinja"] },
  { label: "E5", model: encoder, port: 18084, args: ["-a", "e5", "--embedding", "--pooling", "mean",
    "-c", "4096", "-np", "8", "-b", "512", "-ub", "512"] },
];
function aiEnvironment() {
  const allowed = ["SystemRoot", "WINDIR", "PATH", "TEMP", "TMP", "TMPDIR", "HOME", "LANG"];
  return Object.fromEntries(allowed.filter(k => process.env[k]).map(k => [k, process.env[k]]));
}

function startAI({ model, port, args }) {
  const file = serverPath();

  return spawn(file, ["-m", model, "--host", "127.0.0.1", "--port", String(port),
    ...args, "-t", "2", "-tb", "2", "--no-webui", "--log-disable"],
    { cwd: path.dirname(file), env: aiEnvironment(), stdio: "ignore", windowsHide: true });
}

async function healthy(port) {
  try {
    const response = await fetch("http://127.0.0.1:" + port + "/health", { signal: AbortSignal.timeout(2000), redirect: "error" });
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
  if (!serverPath() || services.some(s => !fs.existsSync(s.model)) || !fs.existsSync("dist/legacy/src/index.js"))
    throw new Error("先に setup-home.cmd または npm run home:setup を実行してください。");
  if (!checkOnly) {
    const config = { ...require("dotenv").config({ processEnv: {} }).parsed, ...process.env };
    if (!config.DISCORD_TOKEN || !config.SUPABASE_URL || !(config.SUPABASE_SECRET_KEY || config.SUPABASE_KEY))
      throw new Error("legacy/.env に DISCORD_TOKEN、SUPABASE_URL、SUPABASE_SECRET_KEY を設定してください。");
    await unused(10000);
  }
  for (const service of services) await unused(service.port);
  const stops = [];
  const shutdown = () => { while (stops.length) stops.pop()(); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  process.once("exit", shutdown);
  if (checkOnly) {
    try {
      for (const service of services) {
        const ai = startAI(service);
        stops.push(() => ai.kill());
        ai.once("error", e => console.error(e.code));
        const until = Date.now() + 60000;
        while (!(await healthy(service.port))) {
          if (ai.exitCode !== null || !ai.pid) throw new Error(service.label + " の起動失敗。終了コード " + ai.exitCode);
          if (Date.now() >= until) throw new Error(service.label + " 起動タイムアウト");
          await wait(500);
        }
      }
      return await require("./check-local-ai.cjs").check();
    } finally { shutdown(); }
  }
  for (const service of services)
    stops.push(supervise(service.label, () => startAI(service), () => healthy(service.port)));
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
