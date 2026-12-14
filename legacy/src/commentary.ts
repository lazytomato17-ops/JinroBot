// 入力はゲーム内の事実から組み立てた匿名の文だけ。質問原文やプレイヤー名は渡さない。
const instructions = {
    mvp: '人狼の試合直後、同卓した仲間に声をかける感じで。いつ、何がうまかったかが伝わる短い一言にして。盛り上がった瞬間は「！」を一つ使ってもいい。採点口調や「MVPです」は不要。',
    npc: '人狼の昼議論で仲間と話している。驚き、迷い、反論が伝わる短い話し言葉で。推測は断定せず、質問は質問のままにすること。',
};

// AIの返答もローカルの文章も、表示時にだけ外側のカギ括弧をそろえる。
export function quoteLine(line: string): string {
    let text = line.trim();
    while (/^「[^「」]*」[。]?$/.test(text)) {
        text = text.replace(/^「|」[。]?$/g, '').trim();
    }
    return text ? `「${text}」` : '';
}

function facts(text: string) {
    return (text.match(/【[A-O]】|[0-9]+|黒|白|護衛|騙|勝利|生存|投票|狂人|人狼|霊能|騎士|妖狐|昨日|初日|占い師|村人|襲撃|処刑|勝った|負け|死亡|投じ|成功|生き残/g) ?? []).join('|');
}

export async function polish(kind: keyof typeof instructions, draft: string, voice = ''): Promise<string> {
    if (!draft || process.env.JINRO_LOCAL_LLM !== '1') return draft;
    const limit = kind === 'npc' ? 1800 : 3200;
    try {
        // ローカルで用意したモデルのみ。別ホストへのリダイレクトも許可しない。
        const response = await fetch('http://127.0.0.1:11434/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(limit),
            body: JSON.stringify({
                model: 'qwen3:1.7b', stream: false, think: false,
                messages: [
                    { role: 'system', content: [instructions[kind], voice,
                        '元の文にない役職・行動・勝敗・人数・名前を加えない。黒、白、数字、【A】などの記号はそのまま残す。大げさな比喩や決め台詞、絵文字、見出しは使わない。日本語で65字以内、本文のみ。'
                    ].join('\n') },
                    { role: 'user', content: draft },
                ],
                options: { num_predict: 96, temperature: 0.6 },
            }),
        });
        if (!response.ok) return fallback(draft, 'http');
        const result = await response.json() as { done?: boolean; done_reason?: string; message?: { content?: string } };
        if (!result.done || result.done_reason === 'length') return fallback(draft, 'incomplete');
        const text = result.message?.content?.trim().replace(/^「([^「」]+)」[。]?$/, '$1');
        if (!text || text.length < 9 || text.length > 85 || /[\r\n@<>`*_#「」]|https?:|NPC|MVP|運命|闇を|神業|伝説|覚醒|確定|絶対|無能|バカ|馬鹿/i.test(text)
            || !/[ぁ-ん]/.test(text) || facts(text) !== facts(draft)
            || (kind === 'npc' && /[?？]/.test(draft) !== /[?？]/.test(text))
            || (kind === 'mvp' && !/[。！!]$/.test(text))) return fallback(draft, 'validation');
        return text;
    } catch {
        return fallback(draft, 'unavailable');
    }
}

let nextNotice = 0;
function fallback(draft: string, reason: string) {
    if (Date.now() >= nextNotice) {
        console.warn(`[commentary] local model fallback (${reason})`);
        nextNotice = Date.now() + 60_000;
    }
    return draft;
}
