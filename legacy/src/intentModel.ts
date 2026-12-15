// 例文を文字単位の TF-IDF ベクトルにし、近い例文のラベルを推定する。
// 学習元はここにある短文だけ。Discord の発言を保存したり追加学習したりしない。
const examples = {
    suspect: ['一番引っかかるの誰', '気になってる人いる', '今の本命は', '狼候補を挙げて', '黒目いる', '怪しんでる人いる', '誰が怪しい', '目星ついた', '誰をマークしてる', '怪しいのは誰', '誰か目星ついてる', '怪しいのいる'],
    vote: ['今日の吊り先は', '投票先決まった', 'どこに票入れる', 'もう入れ先決めた', '今日は誰吊る', '吊るならどこ', '誰に入れる', '誰に投票する', '今日誰にいく', '処刑するなら誰', '票を合わせるなら'],
    previous: ['昨日どこ投票した', '前回どこ入れた', '昨日誰に入れた', 'きのうの票は', '前の日どこ吊った', '前回の投票先は', '昨日は誰にいった'],
    why: ['その根拠は', 'なんでそう思う', 'どこでそう感じた', 'どの辺が引っかかった', 'どこが気になった', 'どうしてそうなった', 'どのへんが怪しかった', 'それってどういう意味', '理由聞いていい', 'どういう判断', '決め手は何', 'もう少し掘り下げて', '何が決め手'],
    defend: ['言い分ある', '何か弁解ある', 'ほんとに村側', '自分が疑われてるよ', '潔白を証明して', '君が人狼なの', '反論ある', '村アピして', '弁明して'],
    trust: ['村っぽい人いる', '白置きできる人は', '信用できそうな人いる', '味方っぽいのは', '村で見てる人いる', '白目で見てるの誰', '誰なら安心', '信じられる人いる', '白置きは', '村置きするなら', '誰が一番白い'],
    seer: ['今日の判定は', '占い結果出た', '占いどうだった', '誰を占った', '白出た', '黒出た', '結果教えて', '誰に黒出てる'],
    greet: ['おはよう', 'おはよ', 'おーい', 'いるか', '返事して', '聞こえてる', '生きてる', 'やっほー', '起きてる'],
    ignore: ['今日のご飯', '明日の天気', '今日何する', '今何時', 'いいと思う', '了解', 'ありがとう', 'おつかれ', 'そうなんだ', 'それな', '何してる', 'ごめん', 'ちょっと待って'],
};
export type Intent = Exclude<keyof typeof examples, 'ignore'> | 'opinion';

function grams(text: string) {
    const s = text.replace(/[?!。〜~ー]/gu, '');
    const keys = new Set<string>();
    for (let i = 0; i < s.length; i++) {
        keys.add(s[i]);
        if (i) keys.add(s.slice(i - 1, i + 1));
        if (i > 1) keys.add(s.slice(i - 2, i + 1));
    }
    return keys;
}

export function train<L extends string>(trainingSet: Record<L, string[]>, threshold: number, emphasizeTerms = false) {
    const corpus = (Object.keys(trainingSet) as L[])
        .flatMap(label => trainingSet[label].map(s => ({ label, keys: grams(s) })));
    const df = new Map<string, number>();
    for (const { keys } of corpus) for (const k of keys) df.set(k, (df.get(k) ?? 0) + 1);

    function vector(keys: Set<string>) {
        const features = new Map<string, number>();
        let square = 0;
        for (const k of keys) {
            // 文意判定の代替時は「誰にする」などの言い回しより、漢字・カタカナの語に重みを置く。
            const scale = k.length === 1 ? 0.55 : emphasizeTerms && /^[一-龥ァ-ヴ]{2}$/.test(k) ? 4 : 1;
            const weight = scale * (1 + Math.log((corpus.length + 1) / (1 + (df.get(k) ?? 0))));
            features.set(k, weight);
            square += weight * weight;
        }
        for (const [k, w] of features) features.set(k, w / Math.sqrt(square));
        return features;
    }

    const training = corpus.map(({ label, keys }) => ({ label, features: vector(keys) }));

    return (question: string): L | undefined => {
        const query = vector(grams(question));
        const scores = new Map<L, number>();
        for (const { label, features } of training) {
            let score = 0;
            for (const [key, weight] of features) score += weight * (query.get(key) ?? 0);
            scores.set(label, Math.max(score, scores.get(label) ?? 0));
        }
        const [[best, first], [, second]] = [...scores].sort((a, b) => b[1] - a[1]);
        if (first < threshold || first - second < 0.08) return;
        return best;
    };
}

const questionModel = train(examples, 0.36);
export function classifyQuestion(text: string) {
    const intent = questionModel(text);
    return intent === 'ignore' ? undefined : intent;
}

// 判別不能と、会話を終える相づち・雑談は別。判別不能なら発言者や話題を手掛かりにする。
export const classifyTurn = train({
    invite: ['ちょっと質問いいですか', '聞いてもいい', '相談していいかな', 'あのさ', 'おーい', 'ちょいええか'],
    other: ['第二候補は', '他に気になる人は', 'ほかの候補も頼む', '次に疑うとしたら', '別の人を挙げて', 'その人を除いたら', '二番手は'],
    reserve: ['村に残すなら', '残しておきたい人は', '外したいのは', '吊りたくない人いる', '村置きするなら'],
    pushback: ['それは違うと思う', '納得いかないな', 'ちょっと強引じゃない', 'それは早すぎる', 'ほんまにそうなん', 'そこはないと思う', 'ピンとこない'],
    ignore: ['おつかれ', 'おやすみ', 'サンキュー', '了解', 'ありがとう', 'りょ', 'なるほど', 'そうなんだ', '今何時', 'ごはん食べてくる', '晩ご飯は', '今日の天気', '明日の予定', 'お腹すいた', '今日学校だった'],
}, 0.42);


// 反証の言い換えは通常の質問と別に判定する。照合する事実がなければ説得は成立しない。
const argumentModel = train({
    ballot: ['昨日狼に票入れてたよ', '黒に投票してたやん', '人狼吊りに行ってたよね', '昨日狼吊ってるじゃん',
        '昨日の黒に入れとったで', '黒に票を投じてたよね', '昨日おおかみにいれてた', '狼に投票してなかったっけ'],
    white: ['占いから白もらってる', 'そこ白出てなかったっけ', '白判定出てたやん', '占われて白やったで',
        '白を引かれてるよ', '昨日白って言われてたよ', 'シロもらってるじゃん'],
    spoke: ['もう喋ってたぞ', 'さっきちゃんと意見言ってたよ', '発言してたじゃん', 'さっき答えてたで',
        '意見出してたやん', 'さっき話してなかったっけ', '一応しゃべってたよ', 'ちゃんと反論したよね'],
    ignore: ['黒に入れるつもり', '誰に入れた', '昨日は誰に投票した', '誰が白い', '今日の占い結果は',
        'なんでそう思った', 'そいつ人狼だろ', 'どうして変えた', '白だと思う', 'ちょっと話して', '何の話', '意見聞かせて'],
}, 0.47);

export function classifyArgument(text: string) {
    const intent = argumentModel(text);
    return intent === 'ignore' ? undefined : intent;
}
