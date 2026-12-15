// 意図の近い例を探す。固定の例文だけをキャッシュし、質問は保存しない。
const samples = {
    suspect: ['誰が一番怪しいと思う？', '狼候補を教えて', '今疑ってる相手は？', 'どの人が怪しく見える？', '人狼に見えるやついる？', '誰を疑っているの？'],
    vote: ['今日は誰に票を入れる？', '投票先もう決めた？', '誰に一票入れるつもり？', '吊るなら誰？'],
    trust: ['誰なら信じられる？', '味方だと思う人は？', '誰が一番信用できる？', '安心して任せられる相手は？', '現状誰を信用している？'],
    why: ['どうしてそう思った？', '根拠を教えて', 'その発言の理由は？', 'どうやってその結論になったの？'],
    other: ['その人を除いたら誰を選ぶ？', '他の候補も挙げて', '二番手はどの人？'],
    pushback: ['その意見には反対だよ', 'そこはちょっと違うと思う', 'それは納得いかんわ'],
    outlook: ['今何人いる？', '残りの人数教えて', '今の村の状況は？'],
    sacrifice: ['身内切りは考えない？', '狼が仲間に投票した可能性は？'],
    opinion: ['参加者のことどう思う？', '参加者の印象を聞かせて', '参加者をどう見てる？'],
    invite: ['聞いてもいい？', 'ちょっと話そうよ'],
    defend: ['君が一番怪しいんだけど', '何か弁解はある？', 'お前が狼じゃないの？'],
    ignore: ['お腹空いた', '何して遊ぶ？', 'わかったありがとう', '今日は天気がいいね'],
};
type Intent = keyof typeof samples;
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

function nearest(query: number[], reference: number[][], hasTopic: boolean) {
    const scores = new Map<Intent, number>();
    examples.forEach(({ intent }, i) => {
        const cosine = query.reduce((sum, x, j) => sum + x * reference[i][j], 0);
        scores.set(intent, Math.max(scores.get(intent) ?? -1, cosine));
    });
    const [[intent, best], [, second]] = [...scores].sort((a, b) => b[1] - a[1]);
    if (intent === 'ignore' || best < 0.82 || best - second < 0.008) return;
    if (!hasTopic && intent === 'other' && best < 0.86) return;
    return intent;
}

export async function interpretTurn(text: string, names: string[], hasTopic: boolean) {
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
            return nearest(query, vectors, hasTopic);
        }
        const [query] = await embed([question], signal);
        return nearest(query, vectors, hasTopic);
    } catch {
        retryAfter = Date.now() + 30000;
        console.warn('[E5] 文意判定を30秒間休止します。');
    } finally {
        busy = false;
    }
}
