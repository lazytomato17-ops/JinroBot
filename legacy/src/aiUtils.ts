// src/aiUtils.ts
import { GameState, Player } from './types';
import * as Roles from './roles';
import { getAllGames } from './state';
import { publicVotes } from './npcKnowledge';
import { polish, quoteLine } from './commentary';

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
    const ballots = publicVotes(game);
    const finals = new Map(ballots.map(v => [v.day, v]));
    const villageWin = game.winnerTeam === 'villager' && Roles.ROLE_CATALOG[player.role ?? '']?.team === 'villager'
        && !game.settings.roles.includes('cursed');
    if (villageWin) {
        for (const [day, last] of [...finals].reverse()) {
            if (!last.runoffCandidates) continue;
            const before = ballots.find(v => v.day === day)?.votes[id];
            const after = last.votes[id];
            const target = game.players.find(p => p.id === after);
            if (!before || !target || target.deathReason !== 'execution' || target.deathDay !== day ||
                !Roles.isActualWolf(target.role ?? '')) continue;
            return before === after
                ? `${day}日目、最初の一票から決選まで人狼を指名。最後まで読みが当たってたね！`
                : `${day}日目の決選で票を変えて、見事に人狼を追放！ あそこで選び直したのがよかったね。`;
        }
    }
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
        const sameVote = black.target && finals.get(black.day!)?.votes[id] === black.target;
        if (sameVote) return `${when}に黒を引いて、その日の投票でも同じ相手を指名！ ブレなかったね。`;
        if (revealed) return `${when}の黒出し、あれは大きかった！ 村に手がかりを残したね。`;
        return `${when}に黒を引いた！ あの占い先、よく選んだね。`;
    }
    const saves = [...new Set(actions.filter(t => t.detail === 'guard' && t.result === true && Number.isInteger(t.day)).map(t => t.day!))];
    if (saves.length === 1) return `${saves[0]}日目、襲撃先をぴたりと読んだ！ あの護衛は大きかったね。`;
    if (saves.length > 1) return `${saves.length}回も護衛に成功！ ${saves.at(-1)}日目も襲撃先を読み切ったね。`;
    if (player.role === '純愛者') return '';
    const hits = new Set([...finals.values()]
        .filter(v => game.players.some(p => p.id === v.votes[id] && Roles.isActualWolf(p.role ?? '')))
        .map(v => v.day));
    if (hits.size && villageWin) {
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
