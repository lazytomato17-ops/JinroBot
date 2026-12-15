// Exercise the deployed handlers with Discord messages scoped to a single round.
const assert = require("node:assert/strict");
// Offline tests must never make provider calls, including in a developer shell.
delete process.env.JINRO_LOCAL_LLM;
delete process.env.JINRO_LOCAL_NLU;
const { EventEmitter } = require("node:events");
const { test, afterEach } = require("node:test");
const { games, initGame, resetGame } = require("./dist/legacy/src/state.js");
const { startVotingPhase, startNightPhase, startDayPhase } = require("./dist/legacy/src/phase.js");
const { getNpcVoteTarget } = require("./dist/legacy/src/npcLogic.js");

class Collector extends EventEmitter {
  stop(reason = "user") {
    if (this.ended) return;
    this.ended = true;
    this.emit("end", [], reason);
  }
}

function room(id) {
  return {
    id, posts: [],
    createMessageCollector(options) {
      const c = new Collector();
      c.filter = options.filter;
      return c;
    },
    async send(payload) {
      const message = {
        payload,
        createMessageComponentCollector() {
          this.collector = new Collector();
          return this.collector;
        },
        async edit(update) { Object.assign(this.payload, update); },
        async click(user, customId, values) {
          const i = {
            message: this, user, customId, values,
            isStringSelectMenu: () => !!values,
            async reply(response) { this.response = response; },
            update: update => this.edit(update),
          };
          this.collector.emit("collect", i);
          await new Promise(resolve => setImmediate(resolve));
          return i.response;
        },
      };
      this.posts.push(message);
      return message;
    },
  };
}

function match(...roles) {
  const game = initGame(room("table"), { id: "a", username: "A" });
  game.state = "playing";
  game.players = roles.map((role, index) => {
    const id = "abcdefghi"[index];
    const dm = room(id);
    const user = { id, createDM: async () => dm, send: async () => {} };
    return { id, name: id.toUpperCase(), role, alive: true, user, dm, isNpc: false };
  });
  return game;
}

afterEach(() => {
  for (const id of games.keys()) resetGame(id, true);
});

for (const skipFirst of [true, false]) {
  test(`runoff includes the no-execution vote, skipFirst=${skipFirst}`, async () => {
    const game = match("村人", "村人", "村人", "霊能者");
    game.dayCount = 2;
    game.lastExecutionResult = { id: "c", isWolf: true };
    game.settings.tieVoteHandling = "revote";
    const [a, b, c, d] = game.players;
    await startVotingPhase(game);
    const first = game.channel.posts[0];
    const voters = skipFirst ? [a, b, c, d] : [c, d, a, b];
    for (const player of voters) await first.click(player, player === a || player === b ? "vote_skip" : "vote_a");
    assert.equal(game.isRevote, true);
    const runoff = game.channel.posts.at(-1);
    const ids = runoff.payload.components.flatMap(row => row.toJSON().components.map(c => c.custom_id));
    assert.deepEqual(ids.sort(), ["vote_a", "vote_skip"]);
    await runoff.click(a, "vote_a");
    await runoff.click(b, "vote_b");
    for (const player of [c, d]) await runoff.click(player, "vote_skip");
    assert.equal(game.voteLog.length, 1);
    for (const player of [a, b]) await runoff.click(player, "vote_skip");
    assert.equal(game.voteLog.length, 2);
    assert.deepEqual(game.voteLog[1].runoffCandidates.slice().sort(), ["a", "skip"]);
    assert.equal(game.voteLog[1].hidden, true);
    assert.equal(game.dayCount, 3);
    assert.equal(game.lastExecutionResult, null);
    assert.match(d.dm.posts[0].payload.content, /処刑は行われませんでした/);
  });
}

test("reset cancels voting without tallying or starting another night", async () => {
  const game = match("村人", "人狼", "村人", "村人");
  await startVotingPhase(game);
  resetGame(game.channel.id, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.voteLog.length, 0);
  assert.equal(game.channel.posts.length, 1);
  assert.equal(game.timers.length, 0);
});

test("NPCs can only use individual votes in public voting", () => {
  const game = match("村人", "村人", "人狼", "村人");
  const npc = game.players[0];
  npc.isNpc = true;
  game.dayCount = 2;
  let reads = 0;
  game.voteLog = [{ day: 1, get votes() { reads++; return { b: npc.id }; } }];
  getNpcVoteTarget(npc, game);
  assert.equal(reads, 0);
  game.settings.voteTransparency = "public";
  getNpcVoteTarget(npc, game);
  assert.ok(reads > 0);
});

test("night actions require the right DM, sender and stage and resolve once", async () => {
  const game = match("占い師", "人狼", "キューピッド", "村人");
  const [seer, wolf, cupid, villager] = game.players;
  villager.id = "npc_table_10";
  villager.isNpc = true;
  await startNightPhase(game);
  const seerMsg = seer.dm.posts[0];
  await seerMsg.click(wolf, "divine_b");
  await seerMsg.click(seer, "guard_b");
  assert.equal(game.actions.length, 0);
  await seerMsg.click(seer, "strategy_hide");
  assert.equal(seer.hideStrategy, true);
  await Promise.all([seerMsg.click(seer, "divine_b"), seerMsg.click(seer, "divine_c")]);
  assert.deepEqual(game.actions.map(a => a.target), ["b"]);
  assert.match(seerMsg.payload.content, /「.*B.*人狼🐺.*」$/);
  const bluff = wolf.dm.posts.at(-1);
  await bluff.click(wolf, "divine_npc_table_10");
  await bluff.click(wolf, "fakeresult_black_a");
  assert.equal(game.actions.length, 1);
  await bluff.click(wolf, "fakeresult_white_npc_table_10");
  assert.equal(game.actions[1].target, villager.id);
  assert.match(bluff.payload.content, /「.*D.*人間👤.*」$/);
  const select = cupid.dm.posts[0];
  await select.click(cupid, "cupid_select", [seer.id, villager.id]);
  assert.deepEqual(game.lovers, [seer.id, villager.id]);
  resetGame(game.channel.id, true);
  assert.equal(game.collectors.length, 0);
});

test("wolf room shows living teammates, accepts new plans and expires at reset", async () => {
  const game = match("人狼", "人狼", "分断者", "村人", "人狼");
  const [host, wolf, divider, villager, dead] = game.players;
  for (const member of [wolf, divider, dead]) member.isNpc = true;
  wolf.personality = "dio";
  dead.alive = false;
  game.wolfChannel = room("wolves");
  await startNightPhase(game);
  const panel = game.wolfChannel.posts[0];
  assert.doesNotMatch(panel.payload.content, /襲撃|噛む|軍師|獲物|DIO/);
  assert.equal(panel.payload.components.length, 3);
  await panel.click(villager, "npc_strat_b", ["claim_seer"]);
  assert.ok(!wolf.isFakeSeer);
  const result = await panel.click(host, "npc_strat_b", ["claim_seer"]);
  assert.match(result.content, /占いで出るね/);
  assert.equal(wolf.isFakeSeer, true);
  await panel.click(host, "npc_strat_b", ["claim_hide"]);
  assert.equal(wolf.isHiding, true);
  assert.equal(wolf.isFakeSeer, false);
  await panel.click(host, "npc_div_c", ["divide_d"]);
  assert.equal(game.actions[0].target, villager.id);
  resetGame(game.channel.id, true);
  assert.deepEqual(panel.payload.components, []);
  await panel.click(host, "npc_strat_b", ["claim_medium"]);
  assert.equal(wolf.isFakeMedium, false);
});

test("a human-only wolf room has no invented NPC speaker", async () => {
  const game = match("人狼", "村人", "村人", "村人");
  game.wolfChannel = room("wolves");
  await startNightPhase(game);
  assert.equal(game.wolfChannel.posts.length, 0);
  const message = game.players[0].dm.posts.at(-1);
  resetGame(game.channel.id, true);
  assert.deepEqual(message.payload.components, []);
});

test("wolf plans stay usable when there are more than five menus", async () => {
  const game = match("人狼", "人狼", "人狼", "人狼", "人狼", "分断者", "村人");
  game.wolfChannel = room("wolves");
  game.settings.firstNightPeace = false;
  for (const p of game.players.slice(1, 6)) p.isNpc = true;
  await startNightPhase(game);
  const [first, second] = game.wolfChannel.posts;
  assert.match(first.payload.content, /噛む/);
  assert.deepEqual(game.wolfChannel.posts.map(m => m.payload.components.length), [5, 1]);
  await second.click(game.players[0], "npc_div_f", ["divide_g"]);
  assert.equal(game.actions[0].target, "g");
});

test("mayor votes count twice and a timeout is not a vote", async () => {
  const game = match("市長", "村人", "村人", "人狼");
  game.settings.autoFinishVoting = false;
  game.settings.tieVoteHandling = "revote";
  await startVotingPhase(game);
  const ballot = game.channel.posts[0];
  await ballot.click(game.players[0], "vote_skip");
  await ballot.click(game.players[1], "vote_c");
  ballot.collector.stop("time");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(game.voteLog[0].votes, { a: "skip", b: "c" });
  assert.equal(game.dayCount, 1);
  assert.match(game.channel.posts[1].payload.content, /処刑しない.*2票/);
});

test("a reset during DM delivery clears late buttons without restarting the game", async () => {
  const game = match("占い師", "人狼", "村人", "村人");
  const dm = game.players[0].dm;
  const send = dm.send.bind(dm);
  dm.send = payload => {
    resetGame(game.channel.id, true);
    return send(payload);
  };
  await startNightPhase(game);
  assert.deepEqual(dm.posts[0].payload.components, []);
  assert.equal(game.collectors.length, 0);
  assert.equal(game.timers.length, 0);
  assert.equal(game.players[1].dm.posts.length, 0);
});

test("discussion lines resolve the target for all NPC voices and unknown reasons", () => {
  const { GAYA_DICTIONARY, PERSONALITY_TONES, getDictatorCoMessage } = require("./dist/legacy/src/gameConfig.js");
  const { getDynamicGayaPhrase } = require("./dist/legacy/src/messages.js");
  const target = "タロウ$&";
  for (const personality of [...PERSONALITY_TONES, "unknown"]) {
    assert.ok(getDictatorCoMessage(personality, target).includes(target));
    for (const reason of [...Object.keys(GAYA_DICTIONARY), "gray", "wolf_cut_ties"]) {
      const targeted = !["day1", "neutral", "defensive"].includes(reason);
      const line = getDynamicGayaPhrase(reason, personality, targeted ? target : null);
      assert.ok(line.trim());
      assert.equal(line.includes(target), targeted);
      assert.doesNotMatch(line, /TARGET|\$\{t\}|undefined/);
    }
  }
});

test("private and public seer announcements quote only the message body", () => {
  const { fill, MSG } = require("./dist/legacy/src/gameConfig.js");
  const vars = { seer: "A", target: "B", today: "B", result: "人狼🐺", pastResults: "1日目　Cは人間でした。\n" };
  for (const template of [MSG.night.results.seerResult, MSG.night.results.fakeResult, MSG.night.forced.seer,
      MSG.roleActions.seerCo, MSG.roleActions.seerCoWithHistory]) {
    const text = fill(template, vars);
    assert.match(text, /「[^「」]*B[^「」]*人狼🐺[^「」]*」$/);
    assert.doesNotMatch(text, /[{}]/);
  }
  assert.match(fill(MSG.roleActions.seerCoWithHistory, vars), /占い師CO.*\n「1日目.*\n昨夜.*」$/);
});

test("role cards describe abilities without adding dialogue", () => {
  const { createRoleCard } = require("./dist/legacy/src/messages.js");
  const description = role => createRoleCard({ role }, [], null).toJSON().description;
  assert.equal(description("村人"), "議論と投票で人狼を探します。");
  assert.equal(description("騎士"), "毎晩、自分以外の1人を人狼の襲撃から守ることができます。");
});

test("MVP fallback uses the full timeline and never echoes the score label", async () => {
  const { generateMvpComment } = require("./dist/legacy/src/aiUtils.js");
  const game = match("占い師", "人狼", "騎士", "村人");
  const mvp = { name: "A", role: "占い師", reason: "占いで黒判定" };
  assert.doesNotMatch(await generateMvpComment(mvp, []), /占いで黒判定/);
  assert.equal(await generateMvpComment({ ...mvp, reason: "" }, []), "");
  game.timeline.push({ day: 2, type: "action", detail: "divine", from: "a", target: "b", result: true });
  game.dayCount = 4;
  assert.match(await generateMvpComment(mvp, game.history), /^「2日目.*黒.*！.*」$/);
  game.voteLog.push({day: 2, votes: {a: "b"}});
  assert.doesNotMatch(await generateMvpComment(mvp, game.history), /投票/);
  game.settings.voteTransparency = "public";
  assert.match(await generateMvpComment(mvp, game.history), /2日目.*黒.*投票/);
  game.settings.voteTransparency = "anonymous";
  assert.doesNotMatch(await generateMvpComment(mvp, game.history), /みんな/);
  game.evidence.push({ day: 2, type: "divine", from: "a", target: "b", result: true, visible: true });
  assert.match(await generateMvpComment(mvp, game.history), /手がかり/);
  mvp.role = game.players[0].role = "狂人";
  assert.match(await generateMvpComment(mvp, game.history), /騙って/);
  for (const day of [1, 1, 3]) game.timeline.push({ day, type: "action", detail: "guard", from: "c", result: true });
  assert.match(await generateMvpComment({ name: "C", role: "騎士", reason: "" }, game.history), /2回/);
});

test("local model sees public anonymous drafts only and bad responses keep the original", async t => {
  const { generateMvpComment } = require("./dist/legacy/src/aiUtils.js");
  const { polish } = require("./dist/legacy/src/commentary.js");
  const calls = [];
  let text = "あそこでよく見抜いたね！";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: text } }] });
  });
  const mvp = { name: "hidden-name", role: "占い師", reason: "占いで黒判定" };
  assert.match(await generateMvpComment(mvp, ["secret-history"]), /^「.*黒.*」$/);
  assert.equal(calls.length, 0);
  process.env.JINRO_LOCAL_LLM = "1";
  t.after(() => { delete process.env.JINRO_LOCAL_LLM; });
  const quoted = "「そこで黒を引くのか！ " + text + "」";
  assert.equal(await generateMvpComment(mvp, ["secret-history"]), quoted);
  text = "「" + text + "」";
  assert.equal(await generateMvpComment(mvp, ["secret-history"]), quoted);
  assert.equal(calls.length, 2);
  const claim = "【A】に黒が出てるけど、まだ決めてない。";
  assert.equal(await polish("npc", claim), claim);
  assert.equal(calls.length, 2);
  const draft = "今のところ【A】に入れるつもり。";
  for (text of ["@everyone 【A】に入れよう。", "【A】の白は信じてるよ。", "今のところ【B】に入れるよ。", "【A】に入れると良い。", "【A】に入るようですね。", "【A】に入れるよ。村側だよ。", "【A】に入れるよ。君は？", "【A】に入れるつもりはない。", "いや、やっぱり【A】に入れるよ。", ""]) {
    assert.equal(await polish("npc", draft), draft);
  }
  const reason = "昨日の票だよ。自分のどこが怪しかったのか、理由を聞いておきたい。";
  text = "昨日の票を確認して、自分のどこが怪しいのか、理由を教えてあげたい。";
  assert.equal(await polish("npc", reason), reason);
  const game = discussionTable();
  game.players[1].name = "🤖NPC1";
  game.players[2].name = "hidden-name";
  game.evidence.push({ type: "divine", day: 2, visible: true, from: "b", target: "c", result: true });
  await startDayPhase(game);
  text = "【C】にしようと思ってるよ。";
  assert.match((await ask(game, "NPC1、誰に投票する？secret-question")).content, /hidden-nameにしよう/);
  for (const { url, options } of calls) {
    assert.equal(url, "http://127.0.0.1:18083/v1/chat/completions");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(JSON.parse(options.body).model, "jinro");
    assert.doesNotMatch(options.body, /hidden-name|secret-history|secret-question|NPC1/);
  }
});

test("intent classifier recognizes unseen Japanese questions and abstains on unrelated chat", () => {
  const { classifyQuestion } = require("./dist/legacy/src/intentModel.js");
  for (const [q, label] of [
    ["一番村っぽい人いる？", "trust"], ["もう目星はついた？", "suspect"],
    ["最初に吊るならどこかな？", "vote"], ["前回はどこ入れた？", "previous"],
    ["それの決め手は？", "why"], ["何か言い分ある？", "defend"],
    ["占いどうなった？", "seer"], ["おーい聞こえてる？", "greet"],
    ["今日の晩ご飯は？", undefined], ["りょ", undefined], ["ごはん食べてくる", undefined],
  ]) assert.equal(classifyQuestion(q), label, q);
});

test("follow-up questions stay on the same NPC and distinguish past votes from plans", async () => {
  const game = discussionTable();
  game.players.slice(1).forEach((p, i) => { p.name = `🤖NPC${i + 1}`; });
  game.evidence.push({ type: "divine", day: 2, visible: true, from: "b", target: "c", result: true });
  game.evidence.push({ type: "divine", day: 2, visible: true, from: "d", target: "e", result: false });
  game.voteLog.push({ day: 1, votes: { b: "e" } });
  game.settings.voteTransparency = "public";
  await startDayPhase(game);
  assert.equal(await ask(game, "NPC1 今日の晩ご飯は？"), undefined);
  assert.match((await ask(game, "NPC1 もう目星はついた？")).content, /NPC1.*NPC2.*黒/);
  assert.match((await ask(game, "それの決め手は？")).content, /NPC1.*占って黒/);
  assert.match((await ask(game, "NPC1 前回はどこ入れた？")).content, /昨日.*NPC4/);
  assert.match((await ask(game, "NPC1 誰に入れる？")).content, /NPC2に入れるつもり/);
  assert.match((await ask(game, "NPC1 一番村っぽい人いる？")).content, /NPC4.*白/);
  assert.match((await ask(game, "NPC1 何か言い分ある？")).content, /発言|村側/);
});

const { discuss } = require("./dist/legacy/src/npcDiscussion.js");
function discussionTable() {
  const game = match("村人", "村人", "人狼", "村人", "村人");
  game.dayCount = 2;
  for (const npc of game.players.slice(1)) npc.isNpc = true;
  game.npcCount = 4;
  return game;
}

async function ask(game, content, id = "a", reference) {
  let response;
  const message = { channelId: game.channel.id, author: { id }, content, reference,
    async reply(payload) { response = payload; return { id: "reply-" + game.chatLog.length }; },
  };
  for (const c of game.collectors) {
    if (!c.ended && c.filter?.(message)) c.emit("collect", message);
  }
  await new Promise(resolve => setImmediate(resolve));
  return response;
}

test("chat questions produce an exchange without changing the morning post", async () => {
  const game = discussionTable();
  game.players.slice(1).forEach((p, i) => { p.name = `🤖NPC${i + 1}`; });
  game.evidence.push({ type: "divine", day: 2, visible: true, from: "b", target: "c", result: true });
  game.players[4].alive = false;
  await startDayPhase(game);
  assert.equal(game.collectors.length, 2);
  assert.equal(game.channel.posts[0].payload.components, undefined);
  for (const user of ["outsider", "e", "b"]) {
    assert.equal(await ask(game, "NPC1 誰が怪しい？", user), undefined);
  }
  for (const line of ["NPC1が怪しい", "NPC10 誰が怪しい？", "NPC4 どう思う？", "NPC1は村人だと思う"]) {
    assert.equal(await ask(game, line), undefined);
  }
  const [reply, double] = await Promise.all([ask(game, "ＮＰＣ１、誰が怪しい？"), ask(game, "NPC1誰に入れる？")]);
  assert.equal(double, undefined);
  assert.deepEqual(reply.allowedMentions, { parse: [], repliedUser: false });
  assert.match(reply.content, /NPC1.*「.*NPC2.*黒.*」\n.*NPC2.*「.*違う.*」$/);
  assert.deepEqual(game.chatLog.slice(-2).map(m => m.id), ["b", "c"]);
  assert.deepEqual(game.timeline.filter(t => t.type === "chat").slice(-2).map(t => t.id), ["b", "c"]);
  assert.ok(await ask(game, "🤖npc2はどう思う？"));
  assert.ok(await ask(game, "NPC3 誰に入れる？"));
  assert.ok(await ask(game, "npc2 おはよう！"));
  assert.match((await ask(game, "NPC1は村人？")).content, /村側|発言/);
});

test("private evidence, anonymous votes and actual roles never enter the answer", t => {
  t.mock.method(Math, "random", () => 0);
  const game = discussionTable();
  const speaker = game.players[1];
  const expected = discuss(game, speaker);
  game.evidence.push({ type: "divine", day: 2, visible: false, from: "e", target: "b", result: true });
  game.voteLog.push({ day: 1, votes: { d: "b" } });
  speaker.role = "人狼";
  assert.deepEqual(discuss(game, speaker), expected);
  game.settings.voteTransparency = "public";
  assert.match(discuss(game, speaker).text, /D.*昨日/);
  game.evidence[0].visible = true;
  assert.match(discuss(game, speaker).text, /E.*黒/);
  game.evidence = ["d", "e"].map((from, i) => ({
    day: 2, type: "divine", visible: true, from, target: "c", result: !i,
  }));
  const split = discuss(game, speaker);
  assert.match(split.text, /C.*D.*黒.*E.*白/);
  assert.equal(split.target, undefined);
});

test("no answers in divided discussions, outside the day or after reset", async () => {
  const game = discussionTable();
  game.players[1].name = "🤖NPC1";
  const question = "NPC1 誰が怪しい？";
  assert.equal(await ask(game, question), undefined);
  await startDayPhase(game);
  game.dividedGroups = { roomA: ["a"], roomB: ["b", "c", "d", "e"] };
  assert.equal(await ask(game, question), undefined);
  game.dividedGroups = null;
  assert.ok(await ask(game, question));
  const { safeSend } = require("./dist/legacy/src/messages.js");
  const { MSG } = require("./dist/legacy/src/gameConfig.js");
  await safeSend(game.channel, { content: MSG.day.discussionEnd });
  assert.equal(game.collectors.length, 1);
  game.collectors[0].stop();
  assert.equal(await ask(game, question), undefined);
  game.dayCount++;
  await startDayPhase(game);
  assert.ok(await ask(game, question));
  resetGame(game.channel.id, true);
  assert.equal(await ask(game, question), undefined);
});

test("an announced suspicion breaks a close vote for one day only", t => {
  const game = discussionTable();
  const npc = game.players[1];
  t.mock.method(Math, "random", () => 0.99);
  const preferred = getNpcVoteTarget(npc, game).targetId;
  const { rememberRead } = require("./dist/legacy/src/npcLogic.js");
  const other = preferred === "e" ? "d" : "e";
  rememberRead(npc, game.dayCount, other);
  assert.equal(getNpcVoteTarget(npc, game).targetId, other);
  game.dayCount++;
  assert.equal(getNpcVoteTarget(npc, game).targetId, preferred);
  rememberRead(npc, game.dayCount, other);
  game.evidence.push({ type: "divine", from: npc.id, target: preferred, day: 3, visible: true, result: true });
  assert.equal(getNpcVoteTarget(npc, game).targetId, preferred);
});

test("questions keep context and separate other players, past votes and fresh claims", async () => {
  const game = discussionTable();
  game.players.slice(1).forEach((p, i) => { p.name = `🤖NPC${i + 1}`; });
  game.players[4].isNpc = false;
  game.voteLog.push({ day: 1, votes: { b: "d" } });
  game.evidence.push({ type: "divine", from: "b", target: "c", day: 2, visible: true, result: true });
  await startDayPhase(game);
  assert.equal(await ask(game, "誰が怪しい？"), undefined);
  assert.match((await ask(game, "NPC1、今日どこ吊りたい？")).content, /NPC2/);
  assert.equal(await ask(game, "なんで？", "e"), undefined);
  assert.match((await ask(game, "なんで？")).content, /占って黒/);
  assert.match((await ask(game, "昨日誰に投票した？")).content, /匿名/);
  game.settings.voteTransparency = "public";
  assert.match((await ask(game, "NPC1、昨日は誰に入れたん？", "e")).content, /NPC3/);
  assert.match((await ask(game, "NPC1はNPC2のことどう見てる？")).content, /NPC2.*黒/);
  assert.ok(await ask(game, "NPC2はどう？"));
});

function npcTable() {
  const game = discussionTable();
  game.players.slice(1).forEach((p, i) => { p.name = `🤖NPC${i + 1}`; });
  return game;
}

function publicDivination(from, target, result, day = 2) {
  return { type: "divine", from, target, result, day, visible: true };
}

test("hidden COs do not change the vote, even in a second room", t => {
  t.mock.method(Math, "random", () => 0.1);
  const game = npcTable();
  const npc = game.players[1];
  game.chatLog = ["a", "d", "e"].map(id => ({ id, day: 2, content: "おはよう" }));
  const expected = getNpcVoteTarget(npc, game);
  assert.equal(expected.targetId, "c");
  for (const type of ["divine", "medium_co", "enemy_co", "teruteru_co"]) {
    game.evidence = [{ ...publicDivination("c", "a", false), type, visible: false }];
    assert.deepEqual(getNpcVoteTarget(npc, game), expected, type);
  }
  game.evidence = [publicDivination("c", "a", false)];
  assert.notEqual(getNpcVoteTarget(npc, game).targetId, "c");
  game.dividedGroups = { roomA: ["a", "b", "d"], roomB: ["c", "e"] };
  game.evidence = [];
  const inRoom = getNpcVoteTarget(npc, game);
  game.evidence.push(publicDivination("c", "d", true));
  assert.deepEqual(getNpcVoteTarget(npc, game), inRoom);
  game.dividedGroups = null;
  assert.equal(getNpcVoteTarget(npc, game).targetId, "d");
});

test("speech uses the same public clues for any secret role, with no peeking at other roles", t => {
  t.mock.method(Math, "random", () => 0.15);
  const game = npcTable();
  const npc = game.players[1];
  game.evidence.push(publicDivination("d", "c", true));
  const expected = discuss(game, npc);
  for (const p of game.players.filter(p => p !== npc)) {
    Object.defineProperty(p, "role", { get() { throw Error("unexpected role access"); } });
  }
  assert.equal(getNpcVoteTarget(npc, game).targetId, "c");
  for (const role of ["占い師", "村人", "人狼", "白狼", "狂信者", "狼憑き", "騎士"]) {
    npc.role = role;
    assert.deepEqual(discuss(game, npc), expected, role);
  }
});

test("wolves and fanatics recognize special wolves while honest villagers do not", t => {
  t.mock.method(Math, "random", () => 0.1);
  const game = match("村人", "人狼", "人狼", "村人", "村人", "騎士");
  const npc = game.players[1];
  npc.isNpc = true;
  game.dayCount = 2;
  game.chatLog = ["a", "d", "e", "f"].map(id => ({ id, day: 2 }));
  for (const ally of ["人狼", "白狼", "饒舌な人狼"]) {
    game.players[2].role = ally;
    for (const role of ["人狼", "狂信者", "白狼", "饒舌な人狼"]) {
      npc.role = role;
      assert.notEqual(getNpcVoteTarget(npc, game).targetId, "c", role + ally);
    }
    npc.role = "村人";
    assert.equal(getNpcVoteTarget(npc, game).targetId, "c");
  }
});

test("coroners use only reported roles and the correct divination color", t => {
  t.mock.method(Math, "random", () => 0);
  const game = npcTable();
  const npc = game.players[1];
  npc.role = "検死官";
  const dead = game.players[3];
  Object.assign(dead, { alive: false, deathReason: "kill" });
  for (const [role, color] of [["狼憑き", true], ["白狼", false], ["饒舌な人狼", true], ["村人", false]]) {
    game.coronerReport = `**検死結果**\n▪ **${dead.name}** ➔ **【${role}】**\n`;
    game.evidence = [publicDivination("c", dead.id, color, 1)];
    assert.notEqual(getNpcVoteTarget(npc, game).targetId, "c");
    game.evidence[0].result = !color;
    assert.deepEqual(getNpcVoteTarget(npc, game), { targetId: "c", reasonType: "liar" });
    game.coronerReport = undefined;
    assert.notEqual(getNpcVoteTarget(npc, game).targetId, "c");
  }
  dead.deathReason = "execution";
  dead.role = "村人";
  game.evidence = [publicDivination("c", dead.id, true, 1)];
  assert.notEqual(getNpcVoteTarget(npc, game).targetId, "c");
});

test("yesterday's public black and white survive a new day, with separate plans and reasons", async () => {
  const game = npcTable();
  const npc = game.players[1];
  game.evidence = [publicDivination("b", "c", true, 1), publicDivination("b", "a", false)];
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 昨日の占い結果は？")).content, /1日目.*NPC2.*黒/);
  assert.match((await ask(game, "NPC1 今日の占い結果は？")).content, /A.*白/);
  assert.match((await ask(game, "NPC1 誰に入れる？")).content, /NPC2に入れるつもり/);
  assert.match((await ask(game, "NPC1 誰が怪しい？")).content, /NPC2.*1日目.*黒/);
  assert.match((await ask(game, "なんで？")).content, /1日目.*占って黒/);
  assert.equal(getNpcVoteTarget(npc, game).targetId, "c");
  game.evidence[0].result = false;
  game.voteLog = [{ day: 1, votes: { c: "b" } }];
  game.settings.voteTransparency = "public";
  assert.notEqual(discuss(game, npc).target?.id, "c");
});

test("questions about vote switches distinguish a free choice from a narrowed ballot", async () => {
  const game = npcTable();
  game.settings.voteTransparency = "public";
  game.voteLog = [
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "a", e: "c" } },
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "e", e: "c" } },
  ];
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 昨日票を変えた人いる？")).content, /NPC3.*最初A.*決選.*NPC4/);
  assert.match((await ask(game, "なんで？")).content, /候補が絞られる/);
  assert.match((await ask(game, "NPC1 昨日NPC3は誰に入れた？")).content, /NPC3.*NPC4/);
  game.voteLog[1].votes.b = "e";
  assert.match((await ask(game, "NPC2 NPC1は票変えた？")).content, /NPC1.*NPC2.*NPC4/);
  assert.match((await ask(game, "なんで？")).content, /NPC2.*決選に残ってた/);
});

test("anonymous and forced ballots do not leak into follow-up questions or voting", async () => {
  const game = npcTable();
  let accesses = 0;
  game.settings.voteTransparency = "anonymous";
  game.voteLog = [{ day: 1, get votes() { accesses++; return { c: "d" }; } }];
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 票変えた人いる？")).content, /匿名/);
  assert.match((await ask(game, "NPC1 昨日NPC2は誰に投票した？")).content, /匿名/);
  game.settings.voteTransparency = "public";
  game.voteLog[0].hidden = true;
  assert.match((await ask(game, "NPC2 昨日の投票先は？")).content, /公表されてない/);
  getNpcVoteTarget(game.players[1], game);
  assert.equal(accesses, 0);
});

test("a change of mind refers to yesterday's spoken suspicion, never to a secret ballot", async () => {
  const game = npcTable();
  game.settings.voteTransparency = "anonymous";
  game.voteLog = [{ day: 2, get votes() { throw Error("secret ballot"); } }];
  game.evidence = [publicDivination("d", "c", true)];
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 誰が怪しい？")).content, /NPC2/);
  for (const c of [...game.collectors]) c.stop();
  game.dayCount++;
  game.evidence.push(publicDivination("b", "e", true, 3));
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 誰に入れる？")).content, /NPC4/);
  assert.match((await ask(game, "昨日と意見変わった？")).content, /昨日は.*NPC2.*今日は.*NPC4/);
  assert.match((await ask(game, "それの決め手は？")).content, /占って黒/);
  assert.match((await ask(game, "NPC1 誰が怪しい？")).content, /NPC4.*占ったら黒/);
  assert.match((await ask(game, "NPC2 昨日と意見変わった？")).content, /比べられない/);
});

test("a declaration is not a prompt, and a named suspect is not the addressee", async () => {
  const game = npcTable();
  game.evidence = [publicDivination("b", "c", true)];
  await startDayPhase(game);
  for (const s of ["NPC1に投票する", "俺はNPC1が怪しいと思う", "NPC1に入れるわ"]) {
    assert.equal(await ask(game, s), undefined);
  }
  assert.match((await ask(game, "NPC1は狼？")).content, /発言|村側/);
  assert.match((await ask(game, "NPC1はNPC2を疑ってるの？")).content, /NPC2.*黒.*疑ってる/);
  assert.match((await ask(game, "なんで？")).content, /占いで黒/);
});

test("NPCs can challenge a voluntary switch without inventing one when the candidate dropped out", async t => {
  t.mock.method(Math, "random", () => 0);
  const game = npcTable();
  game.settings.voteTransparency = "public";
  game.voteLog = [
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "c", e: "a" } },
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "e", e: "c" } },
  ];
  await startDayPhase(game);
  const reply = await ask(game, "NPC1 誰が怪しい？");
  assert.match(reply.content, /NPC3.*NPC2から.*NPC4に票を変えた.*\n.*NPC3.*票を変えた/);
  assert.match((await ask(game, "どうして？")).content, /NPC2.*決選.*NPC4/);
  game.voteLog[1].runoffCandidates = ["c", "e"];
  game.voteLog[1].votes = { a: "e", d: "e" };
  assert.match(discuss(game, game.players[1]).text, /票を変えた/);
  game.voteLog[0].votes.d = "a";
  assert.doesNotMatch(discuss(game, game.players[1]).text, /票を変えた/);
});

test("runoffs keep an announced black in contention and never vote outside the ballot", async t => {
  t.mock.method(Math, "random", () => 0);
  const game = match("村人", "占い師", "人狼", "村人", "村人");
  game.dayCount = 2;
  game.players[1].isNpc = true;
  game.isRevote = true;
  game.settings.voteTransparency = "public";
  game.evidence = [publicDivination("b", "c", true)];
  game.revoteCandidates = ["a", "e"];
  assert.ok(game.revoteCandidates.includes(getNpcVoteTarget(game.players[1], game).targetId));
  game.revoteCandidates = ["a", "c", "skip"];
  await startVotingPhase(game);
  const ballot = game.channel.posts[0];
  for (const p of game.players.filter(p => !p.isNpc)) await ballot.click(p, "vote_skip");
  assert.equal(game.voteLog[0].votes.b, "c");
  assert.equal(game.voteLog[0].hidden, false);
  assert.deepEqual(game.voteLog[0].runoffCandidates, ["a", "c", "skip"]);
});

test("the tally marks a dictator's decision as hidden even in a public game", async () => {
  const game = match("独裁者", "村人", "人狼", "村人", "村人");
  game.settings.voteTransparency = "public";
  game.settings.willMode = false;
  await startVotingPhase(game);
  const ballot = game.channel.posts[0];
  game.dictatorTarget = "d";
  await ballot.click(game.players[0], "vote_d");
  ballot.collector.stop("dictator");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.voteLog[0].hidden, true);
});

test("a direct question about changing votes refers to the addressee", async () => {
  const game = npcTable();
  game.settings.voteTransparency = "public";
  game.voteLog = [
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "a", e: "c" } },
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "e", e: "c" }, runoffCandidates: ["c", "e"] },
  ];
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 昨日票を変えた？")).content, /自分は.*NPC2.*変えてない/);
  assert.match((await ask(game, "NPC3 昨日票を変えた？")).content, /自分.*最初A.*決選.*NPC4/);
  assert.match((await ask(game, "なんで？")).content, /A.*決選に残らなかった/);
});

function debateTable() {
  const game = npcTable();
  game.settings.voteTransparency = "public";
  game.voteLog = [
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "c", e: "a" } },
    { day: 1, votes: { a: "e", b: "c", c: "e", d: "e", e: "c" }, runoffCandidates: ["c", "e"] },
  ];
  Object.assign(game.players[4], { role: "人狼", alive: false, deathDay: 1, deathReason: "execution" });
  game.evidence = [{ type: "medium_co", day: 2, from: "a", target: "e", result: true, visible: true }];
  game.chatLog.push({ id: "c", name: "🤖NPC2", day: 2, content: "今日はどうする？" });
  return game;
}

test("the second speaker remembers their own response to a challenge", async t => {
  t.mock.method(Math, "random", () => 0.26);
  const game = debateTable();
  await startDayPhase(game);
  const reply = await ask(game, "NPC1 誰が怪しい？");
  assert.match(reply.content, /NPC3.*票を変えた.*\n.*NPC3/);
  assert.match((await ask(game, "NPC3はなんで変えたの？")).content, /NPC2.*NPC4.*決選/);
  assert.match((await ask(game, "NPC1はなんで？")).content, /NPC2も決選/);
  assert.match((await ask(game, "NPC3、なんで昨日票を変えた？")).content, /NPC2.*NPC4.*決選/);
});

test("a verified counterargument changes a close vote and can be followed up immediately", async t => {
  t.mock.method(Math, "random", () => 0.26);
  const game = debateTable();
  const npc = game.players[1];
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 誰が怪しい？")).content, /NPC3/);
  assert.match((await ask(game, "誰に入れる？")).content, /NPC3/);
  assert.equal(getNpcVoteTarget(npc, game).targetId, "d");
  const reply = await ask(game, "でもNPC3って昨日、人狼に投票してなかった？");
  assert.match(reply.content, /NPC1.*霊能.*NPC4.*NPC3.*外す.*NPC2/);
  assert.match((await ask(game, "なんで？")).content, /身内切り/);
  assert.match((await ask(game, "誰に入れる？")).content, /NPC2/);
  assert.equal(getNpcVoteTarget(npc, game).targetId, "c");
  const { currentDefense } = require("./dist/legacy/src/npcDebate.js");
  assert.equal(currentDefense(game, npc).subject, "d");
  assert.equal(currentDefense(game, game.players[2]), undefined);
  assert.equal(await ask(game, "NPC1 NPC3って人狼に入れたよね？"), undefined);
  game.evidence.push(publicDivination("b", "d", true));
  assert.equal(currentDefense(game, npc), undefined);
  assert.equal(getNpcVoteTarget(npc, game).targetId, "d");
  assert.match((await ask(game, "NPC1 誰に入れる？")).content, /NPC3/);
  game.evidence.pop();
  game.dayCount++;
  assert.equal(currentDefense(game, npc), undefined);
});

test("claims about wolves need matching, visible, uncontested results and a public vote", async t => {
  t.mock.method(Math, "random", () => 0.26);
  const { currentDefense } = require("./dist/legacy/src/npcDebate.js");
  for (const mode of ["anonymous", "forced", "unreported", "split", "self"]) {
    const game = debateTable();
    const npc = game.players[1];
    if (mode === "anonymous") game.settings.voteTransparency = "anonymous";
    if (mode === "forced" || mode === "anonymous") {
      game.voteLog = [{day: 1, hidden: mode === "forced", get votes() { throw Error("secret vote"); }}];
    }
    if (mode === "unreported") game.evidence[0].visible = false;
    if (mode === "split") game.evidence.push(publicDivination("c", "e", false, 1));
    if (mode === "self") game.evidence[0].from = "d";
    await startDayPhase(game);
    const reply = await ask(game, "NPC1、NPC3は昨日狼に入れてない？");
    assert.match(reply.content, /匿名|公開記録|聞いてない|白も出てる|自分の判定/);
    assert.equal(currentDefense(game, npc), undefined);
    resetGame(game.channel.id, true);
  }
});

test("a newly announced white can be pointed out but a fabricated white cannot", async t => {
  t.mock.method(Math, "random", () => 0.26);
  const game = debateTable();
  await startDayPhase(game);
  await ask(game, "NPC1 誰が怪しい？");
  assert.match((await ask(game, "でもNPC3って白出てたよ")).content, /白を出した人はまだ/);
  game.evidence.push(publicDivination("a", "d", false));
  assert.match((await ask(game, "NPC1、NPC3は白もらってたよ")).content, /白を出してる.*外す/);
  assert.match((await ask(game, "NPC1、NPC3はどう？")).content, /候補から外した/);
});

test("two candidates are compared in either order without making up evidence", async () => {
  const game = npcTable();
  game.evidence.push(publicDivination("b", "d", true));
  await startDayPhase(game);
  for (const question of ["NPC1、NPC3とNPC4どっちが怪しい？", "NPC4かNPC3、どちら？"]) {
    assert.match((await ask(game, question)).content, /NPC3と.*NPC4なら.*NPC3.*黒/);
  }
  assert.match((await ask(game, "なんで？")).content, /NPC3.*黒/);
  assert.match((await ask(game, "NPC1、NPC2とNPC4だとどっち？")).content, /NPC2と.*NPC4.*同じくらい/);
});

test("automatic speech uses the public debate, including the second speaker, without role access", async t => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 200000 });
  t.mock.method(Math, "random", () => 0.15);
  const game = debateTable();
  game.settings.gayaMode = true;
  await startDayPhase(game);
  for (const p of game.players) {
    Object.defineProperty(p, "role", { get() { throw Error("private role used in public speech"); } });
  }
  const { TIMING } = require("./dist/legacy/src/gameConfig.js");
  const before = game.channel.posts.length;
  t.mock.timers.tick(TIMING.seerAnnounceDelay + 9000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.channel.posts.length, before + 1);
  const post = game.channel.posts.at(-1).payload;
  assert.match(post.content, /NPC1.*\n「.*NPC3.*票を変えた.*」\n.*NPC3.*\n「.*決選/);
  assert.deepEqual(post.allowedMentions, { parse: [] });
  assert.match((await ask(game, "NPC3、なんで変えた？")).content, /NPC2.*NPC4/);
  assert.match((await ask(game, "NPC1、誰に入れる？")).content, /NPC3/);
  const { yesterdayRead } = require("./dist/legacy/src/npcLogic.js");
  assert.equal(yesterdayRead(game.players[1], 3), "d");
  game.dividedGroups = { roomA: ["a", "b"], roomB: ["c", "d"] };
  t.mock.timers.tick(30000);
  assert.equal(game.channel.posts.length, before + 1);
  for (const c of [...game.collectors]) c.stop();
  assert.equal(game.gayaInterval, null);
});

test("the MVP can recall a public runoff but never credits forced or anonymous votes", () => {
  const { mvpHighlight } = require("./dist/legacy/src/aiUtils.js");
  const game = debateTable();
  game.winnerTeam = "villager";
  assert.match(mvpHighlight(game, "d"), /1日目.*決選で票を変えて/);
  assert.match(mvpHighlight(game, "a"), /最初の一票から決選/);
  game.settings.voteTransparency = "anonymous";
  assert.doesNotMatch(mvpHighlight(game, "d"), /票|決選/);
  game.settings.voteTransparency = "public";
  game.voteLog.forEach(v => { v.hidden = true; });
  assert.doesNotMatch(mvpHighlight(game, "d"), /票|決選/);
});

test("the debate classifier recognizes paraphrases without treating unrelated chat as evidence", () => {
  const { argumentIn } = require("./dist/legacy/src/npcDebate.js");
  assert.equal(argumentIn("そいつ昨日狼吊ってるじゃん"), "ballot");
  assert.equal(argumentIn("昨日白って言われてたやん"), "white");
  assert.equal(argumentIn("意見出してたやん"), "spoke");
  for (const s of ["今日は黒に入れる", "誰が白？", "何の話？", "昨日の投票先は？", "今日の晩ご飯は？"]) {
    assert.equal(argumentIn(s), undefined, s);
  }
});

test("a named vote target must match the actual public ballot, even if the target is dead", async t => {
  t.mock.method(Math, "random", () => 0.26);
  const game = debateTable();
  await startDayPhase(game);
  await ask(game, "NPC1 誰が怪しい？");
  assert.match((await ask(game, "NPC1、NPC3は昨日NPC2に投票してたよ")).content, /NPC2じゃなくて.*NPC4/);
  assert.equal(getNpcVoteTarget(game.players[1], game).targetId, "d");
  assert.match((await ask(game, "NPC1、NPC3は昨日NPC4に投票してたよ")).content, /霊能.*外す/);
  assert.equal(getNpcVoteTarget(game.players[1], game).targetId, "c");
  assert.match((await ask(game, "NPC1、昨日NPC4に入れた？")).content, /最後の投票は.*NPC2に入れた/);
});

test("a challenge to a quiet read needs a public contribution and stays local to the day", async t => {
  t.mock.method(Math, "random", () => 0);
  const game = npcTable();
  game.chatLog.push({ id: "a", name: "A", day: 2, content: "今はNPC4を疑ってる" });
  await startDayPhase(game);
  const reply = await ask(game, "NPC1 誰が怪しい？");
  assert.match(reply.content, /NPC2.*意見.*\n.*NPC2.*考えてた/);
  assert.match((await ask(game, "でもNPC2はさっき話してたよ")).content, /話してたね.*外す/);
  assert.notEqual(discuss(game, game.players[1]).target?.id, "c");
  game.dayCount++;
  assert.equal(require("./dist/legacy/src/npcDebate.js").currentDefense(game, game.players[1]), undefined);
});

test("unfamiliar remarks follow the named player, without treating a player's take as a vote", async t => {
  t.mock.method(globalThis, "fetch", () => { throw Error("offline discussion must not make a request"); });
  const game = npcTable();
  game.evidence.push(publicDivination("b", "d", true));
  await startDayPhase(game);
  const line = await ask(game, "ＮＰＣ１、ＮＰＣ３の立ち回り、なんかふわふわしとらん？");
  assert.match(line.content, /NPC1.*NPC3.*黒/);
  assert.match((await ask(game, "なんで？")).content, /NPC3.*黒/);
  assert.match((await ask(game, "NPC1、俺はNPC2かなあ")).content, /NPC2/);
  assert.match((await ask(game, "いや、ぜんぜん腑に落ちへん")).content, /NPC2/);
  assert.equal(getNpcVoteTarget(game.players[1], game).targetId, "d");
  assert.equal(globalThis.fetch.mock.calls.length, 0);
});

test("a runner-up and their reasons never overwrite the NPC's main read", async t => {
  t.mock.method(Math, "random", () => 0.1);
  const game = npcTable();
  game.evidence.push(publicDivination("b", "c", true));
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1 誰が怪しい？")).content, /NPC2/);
  const other = await ask(game, "じゃあその次は？");
  assert.match(other.content, /NPC2を外すなら.*NPC3/);
  assert.match((await ask(game, "その根拠は？")).content, /NPC3/);
  assert.doesNotMatch((await ask(game, "ならそいつ以外で")).content, /なら.*NPC2かな/);
  assert.match((await ask(game, "結局どこ行くん")).content, /NPC2に入れる/);
  assert.equal(require("./dist/legacy/src/npcLogic.js").yesterdayRead(game.players[1], 3), "c");
});

test("arbitrary quoted fragments are looked up in today's public chat and never echoed", async () => {
  const game = npcTable();
  const token = "蒼いトマト" + Math.floor(Math.random() * 10000);
  game.chatLog.push({ id: "c", day: 1, content: token }, { id: "d", day: 2, content: "合言葉は" + token + "だよ" });
  await startDayPhase(game);
  const q = "NPC1「" + token + "」って誰の発言？";
  const res = await ask(game, q);
  assert.match(res.content, /NPC3/);
  assert.ok(!res.content.includes(token));
  assert.match((await ask(game, "NPC1「前日しかない言葉」って誰？")).content, /見当たらない/);
  assert.match((await ask(game, "NPC1「NPC4は人狼」って言ったの誰？")).content, /見当たらない/);
  game.chatLog.push({id: "c", day: 2, content: token});
  assert.match((await ask(game, q + "？")).content, /NPC2.*NPC3/);
  assert.deepEqual(res.allowedMentions, { parse: [], repliedUser: false });
});

test("unrecognized replies respect the referenced message, the day and other players' conversations", async () => {
  const game = npcTable();
  game.players[4].isNpc = false;
  await startDayPhase(game);
  assert.equal(await ask(game, "そろそろ歯を磨こうかな"), undefined);
  const replyId = "reply-" + game.chatLog.length;
  await ask(game, "NPC1 NPC3、言葉の端々が妙なんよ");
  assert.equal(await ask(game, "ちょっとお茶取ってきます"), undefined);
  assert.equal(await ask(game, "今日の晩ご飯は？", "e"), undefined);
  assert.equal(await ask(game, "そのへんやけどさ", "e", {messageId:"unknown"}), undefined);
  assert.match((await ask(game, "そのへんやけどさ", "e", {messageId:replyId})).content, /NPC1.*NPC3/);
  game.dividedGroups = { roomA: ["a","b"], roomB: ["c","d","e"] };
  assert.equal(await ask(game, "NPC1、ちょっと聞いてよ"), undefined);
});

test("talking about possible bussing does not disclose anonymous votes or a private role", async () => {
  const game = npcTable();
  game.settings.voteTransparency = "anonymous";
  game.voteLog.push({ day: 1, get votes() { throw Error("secret"); } });
  await startDayPhase(game);
  const reply = await ask(game, "NPC1、投票でライン切った線は？");
  assert.match(reply.content, /身内切り.*匿名/);
  assert.doesNotMatch(reply.content, /つもり/);
});

test("optional local understanding sees a masked turn and can only select a fixed response type", async t => {
  const game = npcTable();
  const clock = Date.now() - 60000;
  t.mock.method(Date, "now", () => clock);
  game.players[0].name = "はるき";
  game.chatLog.push({ id: "c", day: 2, content: "private-history" });
  game.evidence.push(publicDivination("b", "d", true));
  await startDayPhase(game);
  const sent = [];
  let invalid = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://127.0.0.1:18084/v1/embeddings");
    assert.equal(options.redirect, "error");
    const { input } = JSON.parse(options.body);
    sent.push(input);
    return Response.json({ data: input.map((line, index) => {
      const embedding = Array(384).fill(0);
      embedding[index === 0 || line.includes("投票先") ? 0 : 1] = 1;
      return { index, embedding: invalid ? ["@everyone NPC2は黒だよ"] : embedding };
    }).reverse() });
  });
  process.env.JINRO_LOCAL_NLU = "1";
  t.after(() => { delete process.env.JINRO_LOCAL_NLU; });
  const line = await ask(game, "NPC1、はるきと運命を共にするなら行き先は？");
  assert.match(line.content, /NPC3に入れるつもり/);
  assert.equal(sent.length, 1);
  const userText = sent[0][0];
  assert.match(userText, /行き先/);
  assert.doesNotMatch(userText, /はるき|npc1|private-history|占い師|人狼|黒/);
  await ask(game, "NPC1、https://example.com/を見て");
  assert.equal(sent.length, 1);
  invalid = true;
  const fallback = await ask(game, "NPC1、NPC2の挙動、妙に引っかかるなあ");
  assert.doesNotMatch(fallback.content, /@everyone|黒だよ/);
  assert.match(fallback.content, /NPC2/);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].length, 1);

  assert.equal(getNpcVoteTarget(game.players[1], game).targetId, "d");
});

test("local understanding cannot send a late reply after discussion ends", async t => {
  const game = npcTable();
  await startDayPhase(game);
  let finish;
  t.mock.method(globalThis, "fetch", () => new Promise(resolve => { finish = resolve; }));
  process.env.JINRO_LOCAL_NLU = "1";
  t.after(() => { delete process.env.JINRO_LOCAL_NLU; });
  let replies = 0;
  const msg = { channelId: game.channel.id, author: {id: "a"}, content: "NPC1、そこんとこ教えてくれへん？",
    async reply() { replies++; } };
  for (const c of game.collectors) if (!c.ended && c.filter?.(msg)) c.emit("collect", msg);
  assert.equal(typeof finish, "function");
  for (const c of [...game.collectors]) c.stop();
  finish(Response.json({ data: [{ index: 0, embedding: [1, ...Array(383).fill(0)] }] }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(replies, 0);
});

test("a missing local model falls back to the public topic and backs off", async t => {
  const game = npcTable();
  await startDayPhase(game);
  game.evidence.push(publicDivination("e", "d", false));
  t.mock.method(globalThis, "fetch", async () => { throw Error("model offline"); });
  process.env.JINRO_LOCAL_NLU = "1";
  t.after(() => { delete process.env.JINRO_LOCAL_NLU; });
  assert.match((await ask(game, "NPC1、NPC3の挙動が微妙すぎん？")).content, /NPC4.*NPC3.*白/);
  assert.match((await ask(game, "なんで？")).content, /NPC4.*白/);
  assert.equal(globalThis.fetch.mock.calls.length, 1);
});

test("generation skips busy requests, backs off on failure and recovers", async t => {
  const { polish } = require("./dist/legacy/src/commentary.js");
  const draft = "今のところ【A】に入れるつもり。";
  const changed = "今は【A】にしようと思ってる。";
  let now = Date.now() - 60000;
  t.mock.method(Date, "now", () => now);
  let fail;
  t.mock.method(globalThis, "fetch", async () => {
    if (!fail) return new Promise((_, reject) => { fail = reject; });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: changed } }] });
  });
  process.env.JINRO_LOCAL_LLM = "1";
  t.after(() => { delete process.env.JINRO_LOCAL_LLM; });
  const first = polish("npc", draft);
  assert.equal(await polish("npc", draft), draft);
  fail(Error("offline"));
  assert.equal(await first, draft);
  now += 29000;
  assert.equal(await polish("npc", draft), draft);
  assert.equal(globalThis.fetch.mock.calls.length, 1);
  now += 1001;
  assert.equal(await polish("npc", draft), changed);
  assert.equal(globalThis.fetch.mock.calls.length, 2);
});

test("a bare name answers the NPC's question and a correction stays with the same speaker", async t => {
  t.mock.method(Math, "random", () => 0.1);
  const game = npcTable();
  game.evidence.push(publicDivination("e", "c", false), publicDivination("e", "d", true));
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1、おはよう")).content, /NPC1.*？/);
  assert.match((await ask(game, "NPC2かな")).content, /NPC1.*NPC2.*白/);
  assert.match((await ask(game, "ごめん、NPC2じゃなくてNPC3のこと")).content, /NPC1.*NPC3.*黒/);
  assert.match((await ask(game, "なんで？")).content, /NPC1.*NPC4.*黒/);
  assert.match((await ask(game, "NPC1、NPC3じゃなくてNPC2をどう思う？")).content, /NPC1.*NPC2.*白/);
  assert.match((await ask(game, "なんで？")).content, /NPC1.*NPC4.*白/);
});

test("an unclear request offers two choices and the asker can select either one", async () => {
  const game = npcTable();
  game.players[4].isNpc = false;
  game.evidence.push(publicDivination("b", "c", true), publicDivination("b", "d", false));
  await startDayPhase(game);
  const request = "ねえ、NPC1、ぶっちゃけそこんとこさ";
  assert.match((await ask(game, request)).content, /NPC1.*誰を疑ってるか.*誰を信じてるか/);
  assert.equal(await ask(game, "後者で", "e"), undefined);
  assert.match((await ask(game, request, "e")).content, /NPC1.*聞きたい/);
  assert.match((await ask(game, "後者で")).content, /NPC1.*NPC3.*白/);
  assert.match((await ask(game, "1つ目！", "e")).content, /NPC1.*NPC2.*黒/);
  assert.equal(await ask(game, "前者で"), undefined);
});

test("asking for the vote and its reason together answers both without a second speaker", async () => {
  const game = npcTable();
  game.evidence.push(publicDivination("b", "d", true));
  await startDayPhase(game);
  const answer = await ask(game, "NPC1、今日は誰に入れる？ 理由も聞きたい");
  assert.match(answer.content, /NPC1.*NPC3に入れるつもり。.*占って黒/);
  assert.equal(answer.content.split("\n").length, 1);
  assert.match((await ask(game, "NPC1、誰を疑ってるかとその根拠を教えて")).content, /NPC1.*NPC3.*黒/);
  assert.match((await ask(game, "NPC1、昨日誰に投票したの？なぜ？")).content, /匿名/);
});

test("uncertain semantic alternatives do not trigger a vote or hijack a named topic", async t => {
  const game = npcTable();
  game.evidence.push(publicDivination("b", "d", true));
  await startDayPhase(game);
  const semantics = require("./dist/legacy/src/npcUnderstanding.js");
  t.mock.method(semantics, "understandTurn", async () => ({ alternatives: ["outlook", "vote"] }));
  process.env.JINRO_LOCAL_NLU = "1";
  t.after(() => { delete process.env.JINRO_LOCAL_NLU; });
  assert.match((await ask(game, "NPC1、ぶっちゃけそこんとこさ")).content, /今の村の状況.*投票先/);
  assert.equal(require("./dist/legacy/src/npcLogic.js").yesterdayRead(game.players[1], 3), undefined);
  assert.match((await ask(game, "後ろのほう")).content, /NPC3に入れる/);
  assert.match((await ask(game, "NPC1、NPC3の立ち回りが妙やわ")).content, /NPC3.*黒/);
});

test("both sides of a clarification use public results without exposing a hidden one", async () => {
  const game = npcTable();
  game.evidence.push(publicDivination("b", "d", true), publicDivination("b", "c", false),
    { ...publicDivination("e", "c", true), visible: false });
  await startDayPhase(game);
  assert.match((await ask(game, "NPC1、ぶっちゃけそこんとこさ")).content, /それとも/);
  const reply = await ask(game, "どっちも！");
  assert.match(reply.content, /NPC1.*NPC3.*黒.*NPC2.*白/);
  assert.doesNotMatch(reply.content, /NPC4/);
  assert.equal(reply.content.split("\n").length, 1);
});

test("without AI, a side conversation after a vote is not an implicit question", async () => {
  const game = npcTable();
  game.evidence.push(publicDivination("b", "d", true));
  await startDayPhase(game);
  await ask(game, "NPC1 誰に投票する？");
  for (const text of ["水取ってくる", "充電切れそう", "明日学校だるい"]) assert.equal(await ask(game, text), undefined);
  assert.match((await ask(game, "どうして？")).content, /NPC1.*黒/);
});

test("an AI reaction cannot overwrite or embellish a recorded play", async t => {
  const { polish } = require("./dist/legacy/src/commentary.js");
  const draft = "2回も護衛に成功！ 3日目も襲撃先を読み切ったね。";
  process.env.JINRO_LOCAL_LLM = "1";
  t.after(() => { delete process.env.JINRO_LOCAL_LLM; });
  let candidate = "その読み、さすがだね！";
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ finish_reason: "stop", message: { content: candidate } }],
  }));
  assert.equal(await polish("mvp", draft), draft + " " + candidate);
  for (candidate of ["3回も守った！", "逆転勝利だね！", "敵を倒したのは占い師！", "@here おめでとう！", "あそこでの戦略が最高だね！"]) {
    assert.equal(await polish("mvp", draft), draft);
  }
});
