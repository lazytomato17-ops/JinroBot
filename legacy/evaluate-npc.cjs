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

async function evaluate(interpret) {
  let correct = 0, abstained = 0, wrong = 0, interruptions = 0;
  for (const [expected, lines] of Object.entries(evaluation)) {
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
      console.log("評価 不一致", question, expected, "→", intent || "保留");
    }
  }
  console.log("評価 一致", correct, "保留", abstained, "誤判定", wrong, "雑談の誤判定", interruptions);
  return { correct, abstained, wrong, interruptions };
}
module.exports = { evaluate };
