// Only synthetic lines. No Discord connection, game history or credentials.
const { polish, quoteLine } = require("./dist/legacy/src/commentary.js");
process.env.JINRO_LOCAL_LLM = "1";

async function check() {
  const cases = [
    ["npc", "今のところ【B】に入れるつもり。"],
    ["npc", "どの発言が引っかかった？ 理由を聞かせてほしい。"],
    ["npc", "よろしく。もう気になる人いる？"],
    ["mvp", "2日目の黒出し、あれは大きかった！ 村に手がかりを残したね。"],
    ["mvp", "2回も護衛に成功！ 3日目も襲撃先を読み切ったね。"],
  ];
  let changed = 0;
  for (const [kind, draft] of cases) {
    const start = Date.now();
    const line = await polish(kind, draft);
    if (line !== draft) changed++;
    console.log(kind, Date.now() - start, "ms", line === draft ? "原文" : "言い換え", quoteLine(line));
  }
  console.log(`言い換えを採用した件数　${changed}/${cases.length}`);
  if (!changed) process.exitCode = 1;
}
check().catch(error => { console.error(error); process.exitCode = 1; });
