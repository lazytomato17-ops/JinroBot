import { train } from './intentModel';

// 判定に使うのは固定の例文だけ。プレイヤーの発言はキャッシュしない。
const samples = {
    suspect: ['誰が一番怪しいと思う？', '狼候補を教えて', '今疑ってる相手は？', 'どの人が怪しく見える？',
        '人狼に見えるやついる？', '誰を疑っているの？', '信用ならない怪しいやつは誰？', '隠し事してそうなのはどの人？',
        '警戒してる人は？', '村人のふりをしてる狼を探すなら誰だろう', '話がうさん臭い人いる？', '今一番引っかかる発言をしたのは誰？',
        '発言が嘘っぽい人はいる？', '一番マークしたい相手は？', '人間を装っていそうな人は誰？'],
    vote: ['今日は誰に票を入れる？', '投票先もう決めた？', '誰に一票入れるつもり？', '吊るなら誰？',
        '処刑する人を決めて', '村から追放する相手を選ぶなら？', '今投票したら誰にする？', '一人追い出すならどの人？'],
    trust: ['誰なら信じられる？', '味方だと思う人は？', '誰が一番信用できる？', '安心して任せられる相手は？',
        '現状誰を信用している？', '同じ陣営の仲間っぽいのは誰？', '村人と見てよさそうな人は？', '一番頼りになる人を選ぶなら？',
        '最後まで残しておきたい仲間はいる？', '誰を村置きしている？', '信用して一緒に残りたい人は？'],
    why: ['どうしてそう思った？', '根拠を教えて', 'その発言の理由は？', 'どうやってその結論になったの？',
        '何を見てそう決めたの？', '考えが変わったきっかけを教えて', 'どこが決め手だった？', 'どういう理由でそう言える？'],
    other: ['その人を除いたら誰を選ぶ？', '他の候補も挙げて', '二番手はどの人？',
        '他にも疑ってる人いる？', 'その次の候補も教えて', 'その人が違った場合は誰を選ぶ？', '仮に本命の人が白だったら次はどう考える？'],
    pushback: ['その意見には反対だよ', 'そこはちょっと違うと思う', 'それは納得いかんわ',
        'その推理には賛成できない', '理屈が変だよ', '決めつけるのは早くない？', '話が飛躍してない？', 'その意見には同意しかねる'],
    outlook: ['今何人いる？', '残りの人数教えて', '今の村の状況は？', '今までの情報を整理しよう', 'ここまでの状況をまとめて'],
    sacrifice: ['身内切りは考えない？', '狼が仲間に投票した可能性は？', '人狼同士でお互いに票を入れる作戦は？'],
    opinion: ['参加者のことどう思う？', '参加者の印象を聞かせて', '参加者をどう見てる？', '参加者の動きはどう？'],
    invite: ['聞いてもいい？', 'ちょっと話そうよ'],
    defend: ['君が一番怪しいんだけど', '何か弁解はある？', 'お前が狼じゃないの？'],
    ignore: ['お腹空いた', '何して遊ぶ？', 'わかったありがとう', '今日は天気がいいね', '今何時？', '休憩するね',
        'お風呂行ってくる', '飲み物取ってくる', '明日の予定は？', 'ちょっと待ってて', '通話の調子はどう？', 'もう寝るわ'],
};
export type SemanticIntent = Exclude<keyof typeof samples, 'ignore'>;
type Intent = keyof typeof samples;
export type Understanding = { intent: Intent } | { alternatives: [SemanticIntent, SemanticIntent] };
// AIが停止したときも同じ例文を利用する。文字の一致が弱い場合は断定しない。
const local = train(samples, 0.32, true);
export const matchLocally = (q: string) => local(q.replace(/マーク/g, '警戒').replace(/賛同/g, '同意'));
const examples = (Object.keys(samples) as Intent[]).flatMap(intent => samples[intent].map(text => ({ intent, text })));
let vectors: number[][] | undefined;
let busy = false;
let retryAfter = 0;

async function embed(input: string[], signal: AbortSignal) {
    const response = await fetch('http://127.0.0.1:18084/v1/embeddings', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'e5', input: input.map(s => 'query: ' + s), encoding_format: 'float' }),
    });
    if (!response.ok) throw Error('unavailable');
    const { data } = await response.json() as { data: { index: number; embedding: number[] }[] };
    if (!Array.isArray(data) || data.length !== input.length) throw Error('invalid length');
    return data.sort((a, b) => a.index - b.index).map(({ index, embedding }, i) => {
        if (index !== i || !Array.isArray(embedding) || embedding.length !== 384 || !embedding.every(Number.isFinite))
            throw Error('invalid vector');
        const norm = Math.hypot(...embedding);
        if (!norm || !Number.isFinite(norm)) throw Error('invalid norm');
        return embedding.map(x => x / norm);
    });
}

// 言い回し一つへの偶然の一致より、同じ意味の別の例も近いかを重視する。
function nearest(query: number[], reference: number[][], hasTopic: boolean, question: string): Understanding | undefined {
    const matches = new Map<Intent, number[]>();
    examples.forEach(({ intent }, i) => {
        const cosine = query.reduce((sum, x, j) => sum + x * reference[i][j], 0);
        const group = matches.get(intent) ?? [];
        group.push(cosine);
        matches.set(intent, group);
    });
    const scores = [...matches].map(([intent, group]) => {
        const [best, next] = group.sort((a, b) => b - a);
        return { intent, score: 0.78 * best + 0.22 * next, best };
    }).sort((a, b) => b.score - a.score);
    const [first, second] = scores;
    if (first.best < 0.82 || (!hasTopic && first.intent === 'other' && first.best < 0.86)) return;
    if (first.intent === 'ignore') return first.score - second.score > 0.006 ? { intent: 'ignore' } : undefined;
    if (first.score - second.score < 0.006) {
        if (second.intent === 'ignore' || first.best < 0.845) return;
        const localIntent = matchLocally(question);
        if (localIntent === first.intent || localIntent === second.intent) return { intent: localIntent };
        return { alternatives: [first.intent, second.intent] };
    }
    return { intent: first.intent };
}

export async function understandTurn(text: string, names: string[], hasTopic: boolean) {
    if (process.env.JINRO_LOCAL_NLU !== '1' || busy || Date.now() < retryAfter) return;
    const normalized = text.normalize('NFKC').toLowerCase();
    if (/https?:|www\./i.test(normalized)) return;
    let question = normalized.replace(/(?:🤖?npc|えぬぴーしー|エヌピーシー)\d+|<@!?\d+>/gu, '参加者');
    for (const name of names.filter(Boolean).sort((a, b) => b.length - a.length))
        question = question.replaceAll(name.normalize('NFKC').toLowerCase(), '参加者');
    if (!question.trim() || question.length > 180 || /[@<>\x60]|\d{5,}|[a-z0-9_-]{16,}/i.test(question)) return;
    busy = true;
    try {
        const signal = AbortSignal.timeout(2500);
        if (!vectors) {
            const [query, ...reference] = await embed([question, ...examples.map(e => e.text)], signal);
            vectors = reference;
            return nearest(query, vectors, hasTopic, question);
        }
        const [query] = await embed([question], signal);
        return nearest(query, vectors, hasTopic, question);
    } catch {
        retryAfter = Date.now() + 30000;
        console.warn('[E5] 文意判定を30秒間休止します。');
    } finally {
        busy = false;
    }
}

export async function interpretTurn(text: string, names: string[], hasTopic: boolean) {
    const result = await understandTurn(text, names, hasTopic);
    if (result && 'intent' in result && result.intent !== 'ignore') return result.intent;
}
