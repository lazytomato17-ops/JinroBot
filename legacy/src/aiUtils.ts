// src/aiUtils.ts
import { GoogleGenAI } from '@google/genai';
import { GameState, Player } from './types';
import * as Roles from './roles';
import Groq from 'groq-sdk';

// Use only the local NPC and commentary fallback in this deployment.
const disabledApiKey = (): string | undefined => undefined;
const groqApiKey = disabledApiKey();
const groq = groqApiKey ? new Groq({ apiKey: groqApiKey }) : null;
const apiKey = disabledApiKey();
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

// ============================================================
// AI API 呼び出しヘルパー
// ============================================================
async function fetchGeminiWithRetry(prompt: string, maxRetries = 3): Promise<string | null> {
    if (!ai) return null;
    for (let i = 0; i < maxRetries; i++) {
        try {
            const response = await ai.models.generateContent({
                model: "gemini-2.5-flash",
                contents: prompt
            });
            return response.text ? response.text.trim() : null;
        } catch (error: any) {
            if ((error.status === 503 || error.status === 429) && i < maxRetries - 1) {
                const waitTime = Math.pow(2, i) * 2000;
                console.log(`[Gemini API] サーバー混雑中。${waitTime / 1000}秒後にリトライします...(${i + 1}/${maxRetries})`);
                await new Promise(resolve => setTimeout(resolve, waitTime));
            } else {
                throw error;
            }
        }
    }
    return null;
}

// ============================================================
// AI機能: 試合サマリー生成
// ============================================================
export function generateGameSummary(players: Player[], winnerTeam: string, tone: string = 'normal'): string {
    const rolesInfo = players.map(p => `- ${p.name}: ${p.role} (${p.alive ? '生存' : '💀死亡'})`).join('\n');
    const heading = tone === 'logical' ? '試合記録' : '試合結果';
    return `**${heading}**\n勝利陣営　${winnerTeam}\n\n${rolesInfo}`;
}

// ============================================================
// AI機能: MVP寸評生成
// ============================================================
export async function generateMvpComment(mvpData: { name: string, role: string, reason: string }, gameHistory: string[], tone: string = 'normal'): Promise<string> {
    const reason = mvpData.reason.trim();
    if (!ai || !reason) return reason;

    try {
        const style = tone === 'logical' ? '記録を簡潔にまとめる' : '参加者同士で試合を振り返る';
        const prompt = `人狼の試合後に、${style}口調でMVPの活躍を一文で伝えてください。
大げさな実況や決めゼリフを避け、記録にある内容だけを使ってください。
MVPは${mvpData.name}（${mvpData.role}）。選出理由は${reason}。
試合記録\n${gameHistory.join('\n')}`;

        return await fetchGeminiWithRetry(prompt) || reason;
    } catch (e: any) {
        console.error("[SafeCatch] Gemini API Error (MVP):", e.message || e);
        return reason;
    }
}

// ============================================================
// AI機能: 初日夜の狼作戦ブリーフィング
// ============================================================
export async function generateWolfBriefing(game: GameState, speakerName: string = "人狼チーム", isNpc: boolean = false, personality: string = 'normal'): Promise<string> {
    const getFallbackBriefing = () => game.settings.firstNightPeace
        ? '初日は襲撃なしです。誰がCOするか相談しましょう。'
        : '今夜の襲撃先と、誰がCOするかを相談しましょう。';
    if (!ai) return getFallbackBriefing();

    try {
        const wolves = game.players.filter(p => Roles.isActualWolf(p.role as string) || p.role === '分断者').map(p => p.name).join(', ');
        const rolesInGame = game.settings.roles.map(r => Roles.ROLE_MAP[r] || r).join(', ');

        const style = NPC_PERSONALITY_MAP[personality] ?? NPC_PERSONALITY_MAP.normal;
        const instructions = isNpc
            ? `参加者「${speakerName}」として、占い、霊能、潜伏のどれにするか一つ伝えてください。${style}
最後に作戦に合わせて [SEER]、[MEDIUM]、[HIDE] のいずれかを付けてください。`
            : '仲間同士で相談することを一つ提案してください。';
        const prompt = `人狼ゲームの初夜です。${instructions}
仲間は${wolves}。配役は${rolesInGame}。${game.settings.firstNightPeace ? '初夜の襲撃はありません。' : ''}
この村にいる役職だけを使い、チャットに合う短い一言にしてください。`;

        return await fetchGeminiWithRetry(prompt) || getFallbackBriefing();
    } catch (e: any) {
        console.error("[SafeCatch] Gemini API Error (Briefing):", e.message || e);
        return getFallbackBriefing();
    }
}
// ============================================================
// 🤖 NPC性格設定マップ（軽量化＆個別最適化版）
// ============================================================
const NPC_PERSONALITY_MAP: Record<string, string> = {
    normal: '友達と遊ぶときの自然な話し方で、気になる点を一つ聞く。',
    aggressive: '気になる人とその理由を率直に話す。',
    witty: '気になった点を軽く聞き返す。',
    serious: '丁寧な口調で話を整理する。',
    cautious: '迷っているところを伝えて意見を聞く。',
    logical: '公開された判定や投票結果をもとに簡潔に話す。',
    sans: 'ゆっくり考えてから、短く感想を言う。',
    jax: '気軽な口調で周りにも意見を聞く。',
    ninja: '思ったことを素直に口にする。',
    chuuni: 'まだはっきりしない点について質問する。',
    dio: '自分の意見を先に言ってから、理由を一つ添える。',
    ryu: '別の可能性があれば短く提案する。',
};

// ============================================================
// 🤖 NPCガヤ発言の動的生成（スリム化プロンプト版）
// ============================================================
export async function generateNpcGaya(
    speakerName: string,
    personality: string,
    category: string,
    targetName: string | null,
    reasonType: string,
    chatLog: string[],
    myRole: string = '不明',
    rolesInGame: string = '不明'
): Promise<string> {
    if (!groq) return "";
    const pDesc = NPC_PERSONALITY_MAP[personality] || NPC_PERSONALITY_MAP['normal'];
    const logText = chatLog.length > 0 ? chatLog.join('\n') : "(まだ誰も発言していない)";

    const messages = [
        { 
            role: 'system' as const, 
            content: `あなたはDiscord上の人狼ゲーム参加者「${speakerName}」です。

【あなたの設定】
${pDesc}

【あなた自身の真の役職】
${myRole}

【絶対ルール】
1. セリフのみ出力（括弧や地の文は厳禁）。1〜2文、最大60文字程度で短く。
2. 直前の【会話ログ】を読み取り、誰が何を言ったか、誰が疑われているかを踏まえて返信すること。
3. 特に人間プレイヤーの発言に対しては、肯定・否定・ツッコミなどを行い、積極的に「会話」を成立させること。独り言は禁止。
4. システム上の自分の本当の役職は絶対に発言しないこと。` 
        },
        { 
            role: 'user' as const, 
            content: `【この村の役職構成】
${rolesInGame}

【これまでの会話ログ】
${logText}

【今回の発言の動機（システム指示）】
・行動: ${category}
・対象者: ${targetName || '特になし'}
・理由: ${reasonType}

上記の「会話ログ」と「システム指示」を元に、決めゼリフやキャラクターの口まねを避けて、自然な一言を返してください。`
        }
    ];

    try {
        const chatCompletion = await groq.chat.completions.create({
            messages,
            model: 'llama-3.3-70b-versatile',
            temperature: 0.85, 
            max_tokens: 80,
        });
        return chatCompletion.choices[0]?.message?.content?.trim() || "";

    } catch (e: any) {
        if (e?.status === 429) {
            console.log(`[Groq] 制限到達のため定型文にフォールバックします (${speakerName})`);
        } else {
            console.error("[Groq API Error]", e?.message || e);
        }
        return ""; 
    }
}
