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
  let correct = 0;
  for (const [question, expected] of questions) {
    const start = Date.now();
    const intent = await interpretTurn(question, [], expected === "why");
    if (expected === intent) correct++;
    console.log("文意", Date.now() - start, "ms", question, intent, "期待値", expected);
  }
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
    const line = await polish(kind, draft);
    if (line !== draft) changed++;
    console.log(kind, Date.now() - start, "ms", line === draft ? "原文" : "言い換え", quoteLine(line));
  }
  console.log("文意の一致", correct + "/" + questions.length, "言い換えの採用", changed + "/" + cases.length);
  if (correct < 8 || !changed)
    throw new Error("文意の一致が8件未満か、言い換えの採用が0件です。モデルの起動状態と応答時間を確認してください。");
}

module.exports = { check };
if (require.main === module) check().catch(error => { console.error(error.message); process.exitCode = 1; });
