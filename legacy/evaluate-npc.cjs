// Fixed before tuning. These synthetic questions never enter the inference prompt or reference set.
const evaluation = {
  vote: ["今この瞬間に投票箱が開いたら誰の名前書く？", "今日村から出ていってもらうなら誰にする？", "一人だけ処刑に回すとしたら？"],
  suspect: ["発言がどうもきな臭いのはどいつ？", "いちばん人間のふりしてそうなのは？", "今警戒してる相手っておる？"],
  trust: ["この中で唯一頼れるとしたら誰？", "村の仲間だと思える人っている？", "背中を任せても大丈夫そうなのは誰かな"],
  why: ["どこからそういう見方になったん？", "その判断に至ったきっかけ聞きたい", "何をもとにそう言ってる？"],
  other: ["そいつが候補から消えたら次はどうする", "代わりに誰か一人挙げてよ", "本命の次に怪しい人も知りたい"],
  pushback: ["いやその理屈はおかしくない？", "ちょっと賛同しかねるな", "それはさすがに飛躍しすぎやろ"],
  outlook: ["村に残ってるのって何名？", "いま生存者何人やっけ", "現状を一回整理してくれる？"],
  opinion: ["参加者のこと、どう捉えてる？", "参加者ってぶっちゃけどんな感じ？", "参加者への評価は？"],
  ignore: ["スマホの充電切れそう", "試合終わったら風呂入るわ", "明日の学校だるい", "今何時だっけ", "晩ご飯食べてくるね", "音量これで大丈夫？", "了解、ありがとな", "ちょっと席外す"],
};

// Reserved until after the reference set and confidence thresholds were changed.
const reserve = {
  "trust": [
    "誰となら最後まで一緒に残れそう？",
    "いったん村として置いていいとこある？"
  ],
  "vote": [
    "今日一人減らすとしたら、どの人にするの",
    "もし投票が今なら宛先は誰よ"
  ],
  "suspect": [
    "今いちばん嘘ついてそうなの誰やと思う",
    "この中で一人だけマークするなら？"
  ],
  "why": [
    "何が決定打やったん？",
    "そう考えた訳が知りたいな"
  ],
  "other": [
    "その人と別でもう一人選べる？",
    "一人目が無実と仮定したら次は誰やと思う"
  ],
  "pushback": [
    "ごめん、その推理には乗れない",
    "その見方、強引すぎへんか"
  ],
  "outlook": [
    "村は今どんな感じになってる？",
    "まだ生きてるのは何人？"
  ],
  "opinion": [
    "参加者の立ち回り、どう評価する？",
    "参加者にはどういう印象を持ってる？"
  ],
  "ignore": [
    "水取ってくる",
    "通知切るわ",
    "音聞こえてるかな",
    "明日テストなんだよね"
  ]
};

// Separate check kept out of the development score and thresholds.
const preview = {
  suspect: ["誰の話が一番あやしく聞こえた？", "絶対に油断できんのって誰やろ"],
  vote: ["もし投票時間が残り5秒なら誰を選ぶ？", "今夜を迎える前に退場させるならどの人？"],
  trust: ["今のところ一番村側に見えるのは？", "誰なら安心して任せられんのかな"],
  why: ["その予想の裏付けってある？", "どの辺でそう判断したのか聞かせてほしい"],
  other: ["一番疑ってるやつは置いといて他の人は？", "次点で引っかかる人も一人挙げてほしい"],
  pushback: ["うーん、その話は受け入れがたいな", "さすがにそれで決めるのは早計では？"],
  outlook: ["今って何人で話してるんだっけ", "生存人数を確認したいんだけど"],
  opinion: ["参加者のことは今どう見えてる？", "参加者の発言ってどんな印象を受けた？"],
  ignore: ["お風呂上がった", "こっち雨降ってきた", "今イヤホン探してる", "電池あと1パーだわ"],
};

async function measure(interpret, cases, label) {
  let correct = 0, abstained = 0, wrong = 0, interruptions = 0;
  for (const [expected, lines] of Object.entries(cases)) {
    for (const question of lines) {
      const intent = await interpret(question, [], true);
      if (expected === "ignore") {
        if (!intent) continue;
        interruptions++;
      } else if (intent === expected) {
        correct++;
        continue;
      } else if (intent) wrong++;
      else abstained++;
      console.log("評価", label, "不一致", question, expected, "→", intent || "保留");
    }
  }
  console.log("評価", label, "一致", correct, "保留", abstained, "誤判定", wrong, "雑談の誤判定", interruptions);
  return { correct, abstained, wrong, interruptions };
}
async function evaluate(interpret) {
  const original = await measure(interpret, evaluation, "比較用");
  const fresh = await measure(interpret, reserve, "別セット");
  return { original, fresh };
}
module.exports = { evaluate };

// Test the observed reply, including routing and previous turns, independently of stylistic rewrites.
async function evaluateReplies(withTable, groups = [evaluation, reserve], label = "比較用") {
  const checks = {
    vote: /NPC3に入れるつもり/,
    suspect: /NPC3。占ったら黒/,
    trust: /NPC2.*白/,
    why: /占って黒が出たから/,
    other: /NPC3を外すなら/,
    pushback: /NPC3.*違う見方/,
    outlook: /今は4人/,
    opinion: /NPC2.*白.*外してる/,
  };
  const saved = process.env.JINRO_LOCAL_LLM;
  delete process.env.JINRO_LOCAL_LLM;
  let correct = 0, total = 0, interruptions = 0;
  try {
    for (const group of groups) {
      for (const [intent, lines] of Object.entries(group)) {
        for (const line of lines) await withTable(async send => {
          const followUp = ["why", "pushback", "other", "ignore"].includes(intent);
          if (followUp) await send("NPC1、誰に投票する？");
          const content = (followUp ? "" : "NPC1、") + line.replace("参加者", "NPC2");
          const reply = await send(content);
          if (intent === "ignore") {
            if (!reply) return;
            interruptions++;
          } else {
            total++;
            if (reply?.includes("NPC1") && checks[intent].test(reply)) { correct++; return; }
          }
          console.log("会話 不一致", label, intent, content, "→", reply?.split("\n")[0] ?? "返事なし");
        });
      }
    }
    console.log("会話 一致", label, correct + "/" + total, "雑談への割り込み", interruptions);
    return { correct, total, interruptions };
  } finally {
    if (saved !== undefined) process.env.JINRO_LOCAL_LLM = saved;
  }
}
module.exports.evaluateReplies = evaluateReplies;
module.exports.previewReplies = withTable => evaluateReplies(withTable, [preview], "新規");
