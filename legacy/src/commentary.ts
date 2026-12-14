import { GoogleGenAI } from '@google/genai';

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
    return (text.match(/【[A-O]】|[0-9]+|黒|白|護衛|騙|勝利|生存|投票|狂人|人狼|霊能|騎士|妖狐|昨日|初日/g) ?? []).join('|');
}

export async function polish(kind: keyof typeof instructions, draft: string, voice = ''): Promise<string> {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key || !draft) return draft;
    const limit = kind === 'npc' ? 1800 : 3200;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    try {
        const ai = new GoogleGenAI({ apiKey: key });
        const request = ai.models.generateContent({
            model: process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite',
            contents: draft,
            config: {
                systemInstruction: [instructions[kind], voice,
                    '元の文にない役職・行動・勝敗・人数・名前を加えない。黒、白、数字、【A】などの記号はそのまま残す。大げさな比喩や決め台詞、絵文字、見出しは使わない。日本語で65字以内、本文のみ。'
                ].join('\n'),
                maxOutputTokens: 256, temperature: 0.65,
                abortSignal: controller.signal,
                httpOptions: { timeout: limit, retryOptions: { attempts: 1 } },
            },
        });
        const result = await Promise.race([
            request,
            new Promise<null>(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true })),
        ]);
        const text = result?.text?.trim().replace(/^「([^「」]+)」[。]?$/, '$1');
        if (!text || text.length < 9 || text.length > 85 || /[\r\n@<>`*_#]|https?:|NPC|MVP|運命|闇を|神業|伝説|覚醒|確定|絶対|無能|バカ|馬鹿/i.test(text)) return draft;
        if (!/[ぁ-ん]/.test(text) || facts(text) !== facts(draft)) return draft;
        if (kind === 'npc' && /[?？]/.test(draft) !== /[?？]/.test(text)) return draft;
        if (kind === 'mvp' && !/[。！!]$/.test(text)) return draft;
        return text;
    } catch {
        return draft;
    } finally {
        clearTimeout(timer);
    }
}
