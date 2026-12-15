// Only synthetic lines. No Discord connection, game history or credentials.
const { polish, quoteLine } = require("./dist/legacy/src/commentary.js");
const { interpretTurn } = require("./dist/legacy/src/npcUnderstanding.js");

async function check() {
  process.env.JINRO_LOCAL_LLM = "1";
  process.env.JINRO_LOCAL_NLU = "1";
  const questions = [
    ["誰に投票するつもり？", "vote"],
    ["一番疑っているのは誰？", "suspect"],
    ["さっきの発言の理由を教えて", "why"],
    ["今、誰を信用してる？", "trust"],
    ["一票を託すならどこにするん", "vote"],
    ["人狼っぽく見えるのはどいつかな", "suspect"],
    ["その結論に至った経緯って？", "why"],
    ["安心して背中を預けられるやついる？", "trust"],
    ["その人抜きなら次点は？", "other"],
    ["あと何人残ってるっけ", "outlook"],
    ["参加者の印象ってどんな感じ？", "opinion"],
    ["いや、その考えには賛成できないな", "pushback"],
  ];
  const extra = [
    ["じゃあ今すぐ一人選んで追い出すとしたら？", "vote"],
    ["そこまで言い切れる根拠ってなんかあるん", "why"],
    ["とりあえず仲間と思っていいのはどいつ？", "trust"],
    ["そいつのかわりにもう一人指名して", "other"],
    ["いま生きてるやつ何人だっけ", "outlook"],
    ["その説はちょっと無理があるんちゃう", "pushback"],
    ["一番うさんくさいのって誰なん", "suspect"],
    ["二人の狼が票を入れ合うこともあるんじゃない？", "sacrifice"],
  ];
  let correct = 0;
  for (const [question, expected] of questions) {
    const start = Date.now();
    const intent = await interpretTurn(question, [], expected === "why");
    if (expected === intent) correct++;
    console.log("文意", Date.now() - start, "ms", question, intent, "期待値", expected);
  }
  let hits = 0;
  for (const [question, expected] of extra) {
    const intent = await interpretTurn(question, [], true);
    if (intent === expected) hits++;
    console.log("追加", question, intent, "期待値", expected);
  }
  console.log("追加例の一致", hits + "/" + extra.length);
  const scores = await require("./evaluate-npc.cjs").evaluate(interpretTurn);
  const cases = [
    ["npc", "今のところ【B】に入れるつもり。"],
    ["npc", "どの発言が引っかかった？ 理由を聞かせてほしい。"],
    ["npc", "よろしく。もう気になる人いる？"],
    ["npc", "うん、聞くよ。どうした？"],
    ["npc", "いるよ。今のところ誰を疑ってる？"],
    ["mvp", "2日目の黒出し、あれは大きかった！ 村に手がかりを残したね。"],
    ["mvp", "2回も護衛に成功！ 3日目も襲撃先を読み切ったね。"],
    ["mvp", "そこで黒を引くのか！ 占い先の選び方がうまかったね。"],
  ];
  let changed = 0;
  for (const [kind, draft] of cases) {
    const start = Date.now();
    const line = await inspectDraft(kind, draft);
    const words = s => s.normalize("NFKC").replace(/[、。?!\s]/gu, "");
    const adopted = words(line) !== words(draft);
    if (adopted) changed++;
    console.log(kind, Date.now() - start, "ms", adopted ? "言い換え" : "原文", quoteLine(line));
  }
  console.log("文意の一致", correct + "/" + questions.length, "言い換えの採用", changed + "/" + cases.length);
  await conversation();
  if (process.env.CI) await require("./evaluate-npc.cjs").evaluateReplies(withTable);
  if (process.env.CI && (scores.original.correct < 18 || scores.original.wrong > 2 || scores.original.interruptions > 1))
    throw new Error("比較用の質問で誤認識が増えました。");
  if (correct < 8 || !changed)
    throw new Error("文意の一致が8件未満か、言い換えの採用が0件です。モデルの起動状態と応答時間を確認してください。");
}

// Print only generated candidates from the synthetic cases, never live conversations.
async function inspectDraft(kind, draft) {
  const client = require("./dist/legacy/src/localModel.js");
  const original = client.localChat;
  let candidate;
  try {
    client.localChat = async (...args) => candidate = await original(...args);
    const line = await polish(kind, draft);
    if (line === draft && candidate) console.log("検査前", JSON.stringify(candidate));
    return line;
  } finally { client.localChat = original; }
}

module.exports = { check };
if (require.main === module) check().catch(error => { console.error(error.message); process.exitCode = 1; });

// Exercise the real daytime message handler without logging into Discord.
async function withTable(run) {
  const { EventEmitter } = require("node:events");
  const { initGame, games } = require("./dist/legacy/src/state.js");
  const { observeDayPost } = require("./dist/legacy/src/npcDiscussion.js");
  const { MSG, fill } = require("./dist/legacy/src/gameConfig.js");
  const collector = new EventEmitter();
  const channel = { id: "test", createMessageCollector: () => collector };
  const game = initGame(channel, { id: "guest" });
  game.state = "playing";
  game.dayCount = 2;
  game.players = ["guest", "one", "two", "three"].map((id, i) =>
    ({ id, alive: true, isNpc: i !== 0, name: i ? "🤖NPC" + i : "テスト参加者" }));
  game.evidence.push({ type: "divine", visible: true, from: "one", target: "three", day: 2, result: true },
    { type: "divine", visible: true, from: "one", target: "two", day: 1, result: false });
  observeDayPost(channel, fill(MSG.day.morningAnnounce, { day: 2, alive: 4, duration: game.settings.discussionTime }));
  async function send(content) {
    let reply;
    const message = { content, channelId: channel.id, author: { id: "guest" },
      async reply(payload) { reply = payload.content; return { id: String(game.chatLog.length) }; } };
    for (const listener of collector.listeners("collect")) await listener(message);
    return reply;
  }
  try {
    return await run(send);
  } finally {
    collector.ended = true;
    collector.emit("end");
    games.delete(channel.id);
  }
}

async function conversation() {
  const assert = require("node:assert/strict");
  await withTable(async send => {
    async function ask(text) {
      const line = await send(text);
      console.log("会話", text, "→", line);
      return line;
    }
    assert.match(await ask("NPC1、一票を託すならどこにするん"), /NPC1.*「.*NPC3.*」/);
    assert.match(await ask("その結論に至った経緯って？"), /NPC1.*「.*占って黒.*」/);
    assert.match(await ask("NPC1、今日は誰に入れる？理由もお願い"), /NPC1.*NPC3.*占って黒/);
    assert.match(await ask("NPC1、NPC2じゃなくてNPC3のことどう見てる？"), /NPC1.*NPC3.*黒/);
  });
}
