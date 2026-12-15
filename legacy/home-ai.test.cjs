const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createServer } = require("node:net");
const { supervise, aiEnvironment, unused } = require("./home-ai.cjs");
const { verify } = require("./setup-ai.cjs");

function fakeProcess() {
  const proc = new EventEmitter();
  proc.exitCode = null;
  proc.kill = signal => {
    proc.signalCode = signal ?? "SIGTERM";
    proc.emit("close", null);
  };
  return proc;
}

test("a crash retries with backoff, shutdown cancels the retry", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = [];
  const stop = supervise("test", () => {
    const child = fakeProcess();
    started.push(child);
    return child;
  });
  started[0].kill();
  t.mock.timers.tick(1999);
  assert.equal(started.length, 1);
  t.mock.timers.tick(1);
  assert.equal(started.length, 2);
  started[1].kill();
  t.mock.timers.tick(3000);
  assert.equal(started.length, 2);
  stop();
  t.mock.timers.tick(60000);
  assert.equal(started.length, 2);
});

test("four failed health checks restart only the unresponsive model", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bot = fakeProcess();
  const stopBot = supervise("Bot", () => bot);
  const models = [];
  const stopAI = supervise("AI", () => {
    const child = fakeProcess();
    models.push(child);
    return child;
  }, async () => false, 100);
  t.after(stopBot);
  t.after(stopAI);
  for (const ms of [3000, 100, 100]) {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  }
  assert.equal(models[0].signalCode, undefined);
  t.mock.timers.tick(100);
  await Promise.resolve();
  assert.equal(models[0].signalCode, "SIGKILL");
  t.mock.timers.tick(2000);
  assert.equal(models.length, 2);
  assert.equal(bot.signalCode, undefined);
});

test("refuse a duplicate local listener", async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  await assert.rejects(unused(server.address().port), /使用中/);
});

test("reject corrupted artifacts and keep credentials out of model processes", async () => {
  await assert.rejects(verify(__filename, "0".repeat(64)), /SHA-256/);
  const saved = process.env;
  try {
    process.env = { ...saved, DISCORD_TOKEN: "hidden", SUPABASE_SECRET_KEY: "secret", NODE_OPTIONS: "not-for-ai" };
    assert.equal(aiEnvironment().DISCORD_TOKEN, undefined);
    assert.equal(aiEnvironment().SUPABASE_SECRET_KEY, undefined);
    assert.equal(aiEnvironment().NODE_OPTIONS, undefined);
  } finally { process.env = saved; }
});
