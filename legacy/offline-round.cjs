// Exercise the deployed handlers with Discord messages scoped to a single round.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { test, afterEach } = require("node:test");
const { games, initGame, resetGame } = require("./dist/legacy/src/state.js");
const { startVotingPhase, startNightPhase } = require("./dist/legacy/src/phase.js");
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
  const bluff = wolf.dm.posts.at(-1);
  await bluff.click(wolf, "divine_npc_table_10");
  await bluff.click(wolf, "fakeresult_black_a");
  assert.equal(game.actions.length, 1);
  await bluff.click(wolf, "fakeresult_white_npc_table_10");
  assert.equal(game.actions[1].target, villager.id);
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

test("local MVP text uses only the recorded reason, even when it is empty", async () => {
  const { generateMvpComment } = require("./dist/legacy/src/aiUtils.js");
  for (const reason of ["護衛に2回成功", "占いで黒判定", ""]) {
    const comment = await generateMvpComment({ name: "A", role: "騎士", reason }, []);
    assert.equal(comment, reason);
  }
});
