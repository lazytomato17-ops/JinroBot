// src/aiUtils.ts
import { GoogleGenAI } from '@google/genai';
import { GameState, Player } from './types';
import * as Roles from './roles';
import Groq from 'groq-sdk';
import { getAllGames } from './state';
import { polish, quoteLine } from './commentary';

// Keep the older full-history prompts disabled. Only anonymous drafts use Gemini.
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
export function mvpHighlight(game: GameState, id: string): string {
    const player = game.players.find(p => p.id === id);
    if (!player) return '';
    const actions = game.timeline.filter(t => t.type === 'action' && t.from === id);
    const blacks = actions.filter(t => t.detail === 'divine' && t.result === true && Number.isInteger(t.day));
    const black = blacks[0];
    if (black) {
        const when = `${black.day}日目`;
        if (player.role !== '占い師') return `${when}に占い師を騙って、黒出し！ 思い切ったね。`;
        const distinct = new Set(blacks.map(t => t.target).filter(Boolean)).size;
        if (distinct > 1) return `${when}に最初の黒を引いて、合計${distinct}人に黒判定！ よくそこを占ったね。`;
        const revealed = game.evidence.some(e => e.visible && e.type === 'divine' && e.from === id &&
            e.target === black.target && e.day === black.day && e.result);
        const sameVote = game.settings.voteTransparency === 'public' && black.target &&
            game.voteLog.some(v => v.day === black.day && v.votes[id] === black.target);
        if (sameVote) return `${when}に黒を引いて、その日の投票でも同じ相手を指名！ ブレなかったね。`;
        if (revealed) return `${when}の黒出し、あれは大きかった！ 村に手がかりを残したね。`;
        return `${when}に黒を引いた！ あの占い先、よく選んだね。`;
    }
    const saves = [...new Set(actions.filter(t => t.detail === 'guard' && t.result === true && Number.isInteger(t.day)).map(t => t.day!))];
    if (saves.length === 1) return `${saves[0]}日目、襲撃先をぴたりと読んだ！ あの護衛は大きかったね。`;
    if (saves.length > 1) return `${saves.length}回も護衛に成功！ ${saves.at(-1)}日目も襲撃先を読み切ったね。`;
    if (player.role === '純愛者') return '';
    const hits = new Set(game.settings.voteTransparency === 'public' ? game.voteLog
        .filter(v => game.players.some(p => p.id === v.votes[id] && Roles.isActualWolf(p.role ?? '')))
        .map(v => v.day) : []);
    if (hits.size && game.winnerTeam === 'villager' && Roles.ROLE_CATALOG[player.role ?? '']?.team === 'villager' && !game.settings.roles.includes('cursed')) {
        return hits.size === 1 ? `${[...hits][0]}日目のあの一票、見事に人狼を当ててたね！`
            : `${hits.size}日も人狼に投票してたのか！ よくそこまで見抜いたね。`;
    }
    if (player.alive && Roles.isActualWolf(player.role ?? '') && game.winnerTeam === 'wolf') {
        return '最後まで生き残って人狼側の勝利！ うまく逃げ切ったね。';
    }
    if (player.alive && game.dayCount === 1 && game.winnerTeam === 'villager' && game.voteLog.length) {
        return '初日の投票でもう決着！ 最後まで残って村の勝利を見届けたね。';
    }
    if (player.alive && game.dayCount > 1) {
        const remaining = game.players.filter(p => p.alive).length;
        return `${game.dayCount}日目、残ったのは${remaining}人。最後までよく生き残ったね！`;
    }
    return '';
}

// 旧形式の理由も許可した事実だけ使う。名前や試合ログは送信しない。
function recordedPlay(reason: string): string {
    const saves = reason.match(/護衛に(\d+)回成功/);
    if (saves) return `護衛で${saves[1]}回の襲撃を防いだ！ いい読みだったね。`;
    if (reason.includes('占い師を騙って黒判定')) return '占い師を騙って、そこで黒を出すんだ！ 思い切ったね。';
    if (reason.includes('占いで黒判定')) return 'そこで黒を引くのか！ 占い先の選び方がうまかったね。';
    if (reason.includes('指名した相手が勝利')) return '指名した相手が見事に勝利。あの人を選んで正解だったね。';
    return '';
}

export async function generateMvpComment(
    mvpData: { name: string; role: string; reason: string },
    history: string[],
): Promise<string> {
    // 既存の呼び出し元から渡された配列の参照で、同時進行中の別の試合と区別する。
    const game = [...getAllGames().values()].find(g => g.history === history);
    const matches = game?.players.filter(p => p.name === mvpData.name && p.role === mvpData.role) ?? [];
    const recorded = recordedPlay(mvpData.reason);
    const highlight = game && matches.length === 1 ? mvpHighlight(game, matches[0].id) : '';
    return quoteLine(await polish('mvp', highlight || recorded));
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
