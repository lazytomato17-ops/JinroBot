// src/npcLogic.ts
import { GameState, Player } from "./types";
import { currentDefense } from './npcDebate';
import { isActualWolf } from "./roles";
import { ownBlack, publicEvidence, publicVotes } from "./npcKnowledge";

// ==========================================
// 性格ごとの重み付けパラメーター (RustのTraitsを移植)
// ==========================================
interface Traits {
    silence: number;    // 無口な人を疑う度合い
    gray: number;       // グレー（役職なし）を吊る度合い
    liar: number;       // 嘘つき（破綻者）を許さない度合い
    roller: number;     // 役職CO者をローラー（順番吊り）する度合い
    protect: number;    // 役職者や白確を守る度合い
    logical: number;    // 投票ログやライン考察を重視する度合い
    random: number;     // 気分（乱数）でブレる度合い
    aggressive: number; // 私怨（自分に投票した奴）への攻撃性
}

function getTraits(personality: string): Traits {
    switch (personality) {
        case 'aggressive': return { silence: 3.0, gray: 1.5, liar: 1.0, roller: 1.0, protect: 0.5, logical: 0.5, random: 10.0, aggressive: 2.0 };
        case 'cautious':   return { silence: 0.5, gray: 0.5, liar: 1.0, roller: 0.2, protect: 2.0, logical: 1.0, random: 5.0,  aggressive: 0.5 };
        case 'logical':    return { silence: 1.0, gray: 1.0, liar: 2.0, roller: 2.0, protect: 1.0, logical: 2.0, random: 0.0,  aggressive: 1.0 };
        case 'joker':      return { silence: 0.0, gray: 0.5, liar: 0.5, roller: 0.0, protect: 0.0, logical: 0.0, random: 40.0, aggressive: 1.5 };
        case 'serious':    return { silence: 1.2, gray: 1.2, liar: 1.5, roller: 1.2, protect: 1.5, logical: 1.5, random: 5.0,  aggressive: 1.0 };
        case 'witty':      return { silence: 0.8, gray: 1.0, liar: 1.2, roller: 1.0, protect: 1.0, logical: 1.5, random: 10.0, aggressive: 1.0 };
        // 💀 sans: 攻撃性が極めて低いが、嘘やローラーには論理的に対応する
        case 'sans':       return { silence: 2.0, gray: 0.5, liar: 1.5, roller: 1.5, protect: 0.5, logical: 1.5, random: 5.0,  aggressive: 0.2 };
        case 'jax':        return { silence: 0.0, gray: 1.5, liar: 1.0, roller: 1.0, protect: 0.0, logical: 0.5, random: 30.0, aggressive: 2.0 };
        case 'ninja':      return { silence: 0.0, gray: 1.5, liar: 2.5, roller: 0.5, protect: 2.0, logical: 0.5, random: 20.0, aggressive: 1.5 };
        case 'chuuni':     return { silence: 0.5, gray: 1.0, liar: 1.0, roller: 1.0, protect: 0.5, logical: 0.0, random: 40.0, aggressive: 1.0 };
        case 'dio':        return { silence: 1.5, gray: 1.0, liar: 2.0, roller: 1.5, protect: 0.0, logical: 1.0, random: 25.0, aggressive: 3.5 };
        default:           return { silence: 1.0, gray: 1.0, liar: 1.0, roller: 1.0, protect: 1.0, logical: 1.0, random: 10.0, aggressive: 1.0 };
    }
}

// 質問で公言した候補はその日の接戦だけで優先する。再戦時はPlayerが作り直される。
const statedReads = new WeakMap<Pick<Player, 'id'>, { day: number; target: string; yesterday?: string }>();

// 残すのはチャットで実際に公言した候補。匿名の投票先や質問本文は保存しない。
export function yesterdayRead(speaker: Pick<Player, 'id'>, day: number) {
    const prior = statedReads.get(speaker);
    if (prior?.day === day - 1) return prior.target;
    if (prior?.day === day) return prior.yesterday;
}

export function rememberRead(speaker: Player, day: number, target: string) {
    statedReads.set(speaker, { day, target, yesterday: yesterdayRead(speaker, day) });
}

export function getNpcVoteTarget(npc: Player, game: GameState): { targetId: string, reasonType: string } | string {
    const traitVals = getTraits(npc.personality || 'normal');
    if (npc.role === 'テルテル') traitVals.random = 100.0;

    const evidence = publicEvidence(game, npc.id);
    const votes = publicVotes(game);
    const alivePlayers = game.players.filter(p => p.alive);
    const others = alivePlayers.filter(p => p.id !== npc.id);

    // 決選でも推理材料は全員分、最終的に選べるのは残った候補だけ。
    const runoff = game.isRevote ? new Set(game.revoteCandidates) : undefined;
    const eligible = (id: string) => !runoff || runoff.has(id);

    // 自分が公表した黒の優先順は、昼の回答と揃える。
    const blackClaim = ownBlack(game, npc.id, evidence.filter(e => e.type === 'divine' && eligible(e.target)));
    if (blackClaim) return { targetId: blackClaim.target, reasonType: "black" };

    let scores: Record<string, number> = {};
    let reasons: Record<string, string> = {};
    for (const p of others) {
        scores[p.id] = 0.0;
        reasons[p.id] = "gray";
    }

    // ==========================================
    // 1. 破綻者（嘘つき）の検出
    // ==========================================
    const liars = new Set<string>();
    
    // 検死官も処刑された人の役職一覧は見られない。実際の検死報告と照合する。
    if (npc.role === '検死官' && game.coronerReport) {
        const report = game.coronerReport.split('\n');
        for (const dead of game.players) {
            if (dead.alive || dead.deathReason === 'execution') continue;
            const prefix = `▪ **${dead.name}** ➔ **【`;
            const role = report.find(line => line.startsWith(prefix) && line.endsWith('】**'))?.slice(prefix.length, -3);
            if (!role || game.players.filter(p => p.name === dead.name).length !== 1) continue;
            const black = role === '狼憑き' || (role !== '白狼' && isActualWolf(role));
            for (const e of evidence) {
                if (e.type === 'divine' && e.target === dead.id && e.result !== black) liars.add(e.from);
            }
        }
    }

    // 狼憑きは本物からも黒が出る。自分への黒だけで偽と断定しない。
    if (npc.role !== '狼憑き' && !isActualWolf(npc.role ?? '') && !['狂人', '狂信者', '妖術師'].includes(npc.role ?? '')) {
        for (const e of evidence) {
            if (e.type === 'divine' && e.target === npc.id && e.result) liars.add(e.from);
        }
    }

    // 占い師と霊能者の結果の矛盾
    // 配役上、占いと霊能で色が違っても両方本物の可能性がある。
    const ambiguous = game.settings.roles.some(r => ['white_wolf', 'wolf_possessed', 'cursed'].includes(r));
    for (const med of evidence) {
        if (!ambiguous && med.type === 'medium_co') {
            for (const seer of evidence) {
                if (seer.type === 'divine' && seer.target === med.target) {
                    if (seer.result !== med.result) {
                        liars.add(seer.from);
                        liars.add(med.from);
                    }
                }
            }
        }
    }

    // 嘘つきへの超高スコア加算
    for (const liarId of Array.from(liars)) {
        if (scores[liarId] !== undefined) {
            scores[liarId] += 500.0 * traitVals.liar;
            const isSelfHatan = evidence.some(e => e.type === 'divine' && e.from === liarId && e.target === npc.id && e.result === true);
            if (isSelfHatan) reasons[liarId] = "self_破綻";
            else reasons[liarId] = "liar";
        }
    }

    // ==========================================
    // 2. CO状況と確定白黒の収集
    // ==========================================
    const validSeers = new Set<string>();
    const confirmedWhites = new Set<string>();
    const confirmedBlacks = new Set<string>();

    for (const e of evidence) {
        if (e.type === 'divine' && !liars.has(e.from)) {
            const seer = game.players.find(p => p.id === e.from);
            if (seer && seer.alive) validSeers.add(e.from);
            
            if (e.result === true) confirmedBlacks.add(e.target);
            else confirmedWhites.add(e.target);
        }
    }

    // 確定白黒への加減算
    for (const id of Array.from(confirmedBlacks)) {
        if (scores[id] !== undefined) {
            scores[id] += 80.0;
            if (reasons[id] === "gray") reasons[id] = "black";
        }
    }
    for (const id of Array.from(confirmedWhites)) {
        if (scores[id] !== undefined) scores[id] -= 80.0;
    }

    // 各種COの分類
    const isCoSet = new Set<string>();
    const claimedSeers = new Set<string>();
    const claimedMediums = new Set<string>();
    const claimedCoroners = new Set<string>();
    const claimedEnemies = new Set<string>();
    const claimedTeruteru = new Set<string>();

    for (const e of evidence) {
        const p = game.players.find(pl => pl.id === e.from);
        if (p && p.alive) {
            isCoSet.add(e.from);
            switch (e.type) {
                case 'divine': claimedSeers.add(e.from); break;
                case 'medium_co': claimedMediums.add(e.from); break;
                case 'coroner_co': claimedCoroners.add(e.from); break;
                case 'enemy_co': claimedEnemies.add(e.from); break;
                case 'teruteru_co': claimedTeruteru.add(e.from); break;
                case 'mason_co': break; 
            }
        }
    }

    // 人外CO・テルテルCOの処理
    for (const id of Array.from(claimedEnemies)) {
        if (scores[id] !== undefined) {
            scores[id] += 1000.0;
            reasons[id] = "enemy_co";
        }
    }
    for (const id of Array.from(claimedTeruteru)) {
        if (scores[id] !== undefined) {
            if (game.dayCount <= 2) {
                scores[id] -= 100.0 * traitVals.logical;
                reasons[id] = "teruteru_avoid";
            } else {
                scores[id] += 150.0 * traitVals.logical;
                reasons[id] = "teruteru_suspect";
            }
        }
    }

    // ==========================================
    // 3. ローラー＆ライン考察
    // ==========================================
    const room = game.dividedGroups && [game.dividedGroups.roomA, game.dividedGroups.roomB].find(ids => ids.includes(npc.id));
    const chatCounts: Record<string, number> = {};
    game.chatLog?.filter(l => l.day === game.dayCount).forEach(l => {
        chatCounts[l.id] = (chatCounts[l.id] || 0) + 1;
    });

    const countFor = (id: string) => room && !room.includes(id) ? undefined : chatCounts[id] || 0;
    for (const p of others) {
        const id = p.id;
        const chatCount = countFor(id);

        let hasGoodVote = false;
        for (const log of votes) {
            const myVote = log.votes[id];
            if (myVote && (liars.has(myVote) || confirmedBlacks.has(myVote))) {
                hasGoodVote = true;
            }
        }

        let isProtectingLiar = false;
        for (const e of evidence) {
            if (e.type === 'divine' && e.from === id && e.result === false && liars.has(e.target)) {
                isProtectingLiar = true;
            }
        }

        // 占い師ローラー
        if (claimedSeers.has(id) && !liars.has(id) && validSeers.has(id)) {
            if (validSeers.size < 2) {
                if (scores[id] !== undefined) scores[id] -= 60.0 * traitVals.protect;
            } else {
                if (scores[id] !== undefined) {
                    scores[id] += 80.0 * traitVals.roller;
                    if (chatCount !== undefined && chatCount <= game.dayCount) scores[id] += 40.0;
                    if (hasGoodVote) scores[id] -= 30.0; else if (game.dayCount >= 3) scores[id] += 30.0;
                    if (isProtectingLiar) { scores[id] += 80.0; reasons[id] = "line_defense"; }
                }
                if (reasons[id] === "gray") reasons[id] = "roller";
            }
        }

        // 霊能者ローラー
        if (claimedMediums.has(id) && !liars.has(id)) {
            if (claimedMediums.size < 2) {
                if (scores[id] !== undefined) scores[id] -= 60.0 * traitVals.protect;
            } else {
                if (scores[id] !== undefined) {
                    scores[id] += 80.0 * traitVals.roller;
                    if (chatCount !== undefined && chatCount <= game.dayCount) scores[id] += 40.0;
                    if (hasGoodVote) scores[id] -= 30.0; else if (game.dayCount >= 3) scores[id] += 30.0;
                    if (isProtectingLiar) { scores[id] += 80.0; reasons[id] = "line_defense"; }
                }
                if (reasons[id] === "gray") reasons[id] = "roller";
            }
        }
    }

    // ==========================================
    // 4. 過去の投票ログからの私怨＆論理
    // ==========================================
    const lastLog = votes.at(-1);
    if (lastLog) {
        const suspects = new Set(liars);
        confirmedBlacks.forEach(b => suspects.add(b));

        for (const p of others) {
            const id = p.id;
            // 黒確定に投票しなかった奴を疑う（ライン考察）
            if (suspects.size > 0) {
                const votedFor = lastLog.votes[id];
                if (votedFor && !suspects.has(votedFor)) {
                    if (scores[id] !== undefined && scores[id] < 1000.0) {
                        scores[id] += 40.0 * traitVals.logical;
                        if (reasons[id] === "gray") reasons[id] = "line_defense";
                    }
                }
            }
            // 自分に投票した奴への私怨
            const votedFor = lastLog.votes[id];
            if (votedFor === npc.id) {
                if (scores[id] !== undefined) {
                    scores[id] += 40.0 * traitVals.aggressive;
                    if (reasons[id] === "gray") reasons[id] = "revenge";
                }
            }
        }
    }

    // ==========================================
    // 5. グレーへのランダム加算と無口ペナルティ
    // ==========================================
    for (const p of others) {
        const id = p.id;
        const sVal = scores[id] || 0.0;
        if (sVal >= 100.0 || sVal <= -100.0) continue;

        const isCo = isCoSet.has(id);
        const isWhite = confirmedWhites.has(id);
        
        if (!isCo && !isWhite) {
            if (scores[id] !== undefined) {
                scores[id] += 20.0 * traitVals.gray;
                if (game.dayCount >= 3) scores[id] += 30.0;
                
                if (countFor(id) === 0) {
                    scores[id] += 15.0 * traitVals.silence;
                    // 🌟 理由を「ただのグレー」から「無口なグレー」に解像度アップ
                    if (reasons[id] === "gray") reasons[id] = "quiet_gray";
                }
            }
        }
    }

    // 公開情報に裏付けられた反論だけを、接戦の判断材料にする。
    const defense = currentDefense(game, npc);
    if (defense && scores[defense.subject] !== undefined && scores[defense.subject] < 100 &&
        !confirmedBlacks.has(defense.subject) && !liars.has(defense.subject)) {
        const weight = defense.kind === 'ballot' ? 18 + 6 * traitVals.logical : 10;
        scores[defense.subject] -= weight;
    }

    // ==========================================
    // 6. 陣営・役職特有のえげつない戦術（身内切り・狂人ムーブ）
    // ==========================================
    
    // 🐺 人狼の戦術
    if (isActualWolf(npc.role ?? '') || npc.role === '狂信者') {
        const wolfIds = new Set(alivePlayers.filter(p => isActualWolf(p.role ?? '')).map(p => p.id));
        
        // ① パワープレイ（PP）判定：人狼側が半数以上なら、村人を堂々と処刑する
        if (wolfIds.size >= alivePlayers.length - wolfIds.size) {
            const choices = others.filter(p => eligible(p.id) && !wolfIds.has(p.id));
            if (choices.length) return { targetId: choices[Math.floor(Math.random() * choices.length)].id, reasonType: "gray" };
        }
        
        // ② 身内切り（トカゲの尻尾切り）ロジック
        for (const wId of Array.from(wolfIds)) {
            if (scores[wId] !== undefined) {
                if (scores[wId] >= 300.0) {
                    // 仲間が既に村から猛烈に疑われている場合、かばうと自分も疑われるため「あえて見捨てて一緒に叩く」
                    scores[wId] += 150.0;
                    // 発言には既にある公開情報の理由だけを使う。
                } else {
                    // まだバレていない仲間は絶対に守る
                    scores[wId] = -9999.0;
                }
            }
        }
    }

    // 🤡 狂人の盤面荒らし戦術
    if (npc.role === '狂人') {
        for (const p of others) {
            const id = p.id;
            // 狂人は「白確定」や「役職者」など、村にとって有益な人物をあえて狙って邪魔をする
            if (confirmedWhites.has(id) || claimedSeers.has(id)) {
                if (scores[id] !== undefined) {
                    scores[id] += 40.0;
                }
            }
        }
    }

    // 🛡️ 人間陣営の絶対防御
    if (npc.role === '共有者') {
        const partner = alivePlayers.find(p => p.role === '共有者' && p.id !== npc.id);
        if (partner && scores[partner.id] !== undefined) scores[partner.id] = -9999.0;
    }
    
    if (game.lovers && game.lovers.includes(npc.id)) {
        const partnerId = game.lovers.find(id => id !== npc.id);
        if (partnerId && scores[partnerId] !== undefined) scores[partnerId] = -9999.0;
    }

    // ==========================================
    // 7. 乱数の適用と最終決定
    // ==========================================
    for (const id in scores) {
        if (scores[id] > -5000.0) {
            scores[id] += Math.random() * traitVals.random;
        }
    }

    const sortedCandidates = Object.entries(scores)
        .filter(([id, s]) => eligible(id) && s > -9000.0)
        .sort((a, b) => b[1] - a[1]);

    if (!sortedCandidates.length || (runoff?.has("skip") && sortedCandidates[0][1] < 0)) {
        return "skip";
    }

    // 同点のときだけ抽選。入室順やNPC番号が推理のヒントにならないようにする。
    const topScore = sortedCandidates[0][1];
    const tied = sortedCandidates.filter(([, value]) => value === topScore);
    const leader = tied.length === 1 ? tied[0][0] : tied[Math.floor(Math.random() * tied.length)][0];
    const read = statedReads.get(npc);
    const topId = read && read.day === game.dayCount && eligible(read.target) && scores[read.target] >= 0
        && topScore - scores[read.target] <= 5 ? read.target : leader;
    return { targetId: topId, reasonType: reasons[topId] || "gray" };
}