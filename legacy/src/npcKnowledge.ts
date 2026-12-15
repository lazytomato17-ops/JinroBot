import type { GameState } from './types';

// 昼の推理と投票で共有する情報。分断中、当日のCOは発表者と同じ部屋でのみ聞ける。
export function publicEvidence(game: GameState, listenerId: string) {
    const groups = game.dividedGroups;
    const room = groups && [groups.roomA, groups.roomB].find(ids => ids.includes(listenerId));
    return game.evidence.filter(e => e.visible && e.day <= game.dayCount &&
        (!groups || e.day < game.dayCount || room?.includes(e.from)));
}

export function publicVotes(game: GameState): GameState['voteLog'] {
    if (game.settings.voteTransparency !== 'public') return [];
    // 独裁者が決めた日は全員の票が上書きされ、個人別の集計は公表されない。
    return game.voteLog.filter(v => !v.hidden && v.day <= game.dayCount);
}

// 前日までの公表分も残す。今日の結果だけを聞かれたときは呼び出し側で日を絞る。
export function publicClaims(game: GameState, listenerId: string) {
    return publicEvidence(game, listenerId).filter(e => e.type === 'divine');
}

export function ownBlack(game: GameState, speakerId: string, claims: GameState['evidence']) {
    return claims.find(e => e.from === speakerId && e.result &&
        game.players.some(p => p.alive && p.id !== speakerId && p.id === e.target));
}
