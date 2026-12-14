import { escapeMarkdown, type MessageCollector, type Message, type TextChannel } from 'discord.js';
import { games } from './state';
import { discussionVoice, fill, MSG } from './gameConfig';
import { rememberRead } from './npcLogic';
import type { GameState, Player } from './types';

type Seat = Pick<Player, 'id' | 'name' | 'personality' | 'isNpc' | 'alive'>;
type Line = { speaker: Seat; text: string };
type Read = { target?: Seat; text: string; rebuttal?: string };
const name = (seat: Seat) => escapeMarkdown(seat.name);
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];

// 質問への回答では実際の役職や夜の行動を参照しない。発表された占いもあくまで主張として扱う。
export function discuss(game: GameState, speaker: Seat): Read {
    const others: Seat[] = game.players.filter(p => p.alive && p.id !== speaker.id);
    const claims = game.evidence.filter(e => e.visible && e.type === 'divine' && e.day === game.dayCount);
    const own = claims.filter(e => e.from === speaker.id);
    const candidates = others.filter(p => !own.some(e => e.target === p.id && !e.result));
    const voice = discussionVoice(speaker.personality ?? 'normal');
    const suspect = (p: Seat) => {
        switch (voice) {
            case 'polite': return `${name(p)}さんが気になります。`;
            case 'careful': return `まだ迷ってるけど、${name(p)}かな。`;
            case 'direct': return `今は${name(p)}を疑ってる。`;
            default: return `今のところ${name(p)}かな。`;
        }
    };
    const myBlack = candidates.find(p => own.some(e => e.result && e.target === p.id));
    if (myBlack) return {
        target: myBlack, text: `${name(myBlack)}。占ったら黒だったよ。`,
        rebuttal: 'その結果は違うよ。ほかに占い師いない？',
    };
    const accuser = candidates.find(p => claims.some(e => e.from === p.id && e.target === speaker.id && e.result));
    if (accuser) return {
        target: accuser, text: `${name(accuser)}。自分に黒を出してるし、その占いは信じられない。`,
        rebuttal: 'こっちは占った結果をそのまま言ってるよ。',
    };
    for (const target of candidates) {
        const black = claims.find(e => e.target === target.id && e.result);
        const source = black && game.players.find(p => p.id === black.from);
        if (!source) continue;
        const white = claims.find(e => e.target === target.id && !e.result && e.from !== source.id);
        if (white) {
            const rival = game.players.find(p => p.id === white.from);
            if (rival) return {
                text: `${name(target)}の結果、${name(source)}は黒で${name(rival)}は白だよね。みんなはどっちを信じてる？`,
            };
        }
        return {
            target, text: `${suspect(target)}${name(source)}の黒をどう見てるか聞きたい。`,
            rebuttal: `${name(source)}が本物って決まったわけじゃないよね？`,
        };
    }

    if (game.settings.voteTransparency === 'public') {
        const last = game.voteLog.filter(v => v.day === game.dayCount - 1).at(-1);
        const voter = candidates.find(p => last?.votes[p.id] === speaker.id);
        if (voter) return {
            target: voter, text: `${suspect(voter)}昨日、自分に入れた理由を聞きたい。`,
            rebuttal: '昨日の時点で一番気になったから。逆に、誰に入れてほしかった？',
        };
    }

    const gray = candidates.filter(p => !claims.some(e => e.target === p.id || e.from === p.id));
    if (!gray.length) return { text: 'まだ決めてない。みんなが占いをどこまで信じてるか聞きたいな。' };
    const spoken = new Set(game.chatLog.filter(l => l.day === game.dayCount).map(l => l.id));
    const quiet = gray.filter(p => !spoken.has(p.id));
    if (spoken.size && quiet.length && quiet.length < gray.length) {
        const target = pick(quiet);
        return { target, text: `${suspect(target)}今日はまだ意見を聞けてないし。`,
            rebuttal: '考えてたところ。先に話した人が村人とは限らないよ。' };
    }
    const target = pick(gray);
    if (gray.length === 1 && claims.length) return {
        target, text: `${suspect(target)}占いを信じるなら、ほかに候補が残ってないんだよね。`,
        rebuttal: 'その占いを信じていい理由って何かある？',
    };
    return {
        target, text: suspect(target) + pick(['まだ勘だけど、そっちは誰だと思う？', '決め手はないから、意見を聞いてから決めたい。']),
        rebuttal: pick(['それだけで決めるのは早くない？', '自分もまだ迷ってる。ほかの人はどう？']),
    };
}

const active = new WeakMap<GameState, MessageCollector>();

// 朝の告知に合わせて、その日の質問だけを受け付ける。表示内容は変更しない。
export function observeDayPost(channel: TextChannel, content: string) {
    const game = games.get(channel.id);
    if (!game || game.state !== 'playing') return;
    if (content === MSG.day.discussionEnd) {
        active.get(game)?.stop();
        return;
    }
    if (game.dividedGroups || !game.players.some(p => p.alive && p.isNpc)) return;
    const day = game.dayCount;
    const duration = game.settings.discussionTime;
    const alive = game.players.filter(p => p.alive).length;
    if (content !== fill(MSG.day.morningAnnounce, { day, alive, duration })) return;
    active.get(game)?.stop();
    const asked = new Map<string, string>();
    const round = channel.createMessageCollector({
        time: duration * 1000,
        filter: m => !m.author.bot && !!addressedNpc(m.content),
    });
    active.set(game, round);
    game.collectors.push(round);
    round.once('end', () => {
        if (active.get(game) === round) active.delete(game);
        game.collectors = game.collectors.filter(c => c !== round);
    });
    round.on('collect', message => {
        if (day !== game.dayCount || active.get(game) !== round) return;
        answerNpcQuestion(game, message, round, asked).catch(e => console.error('NPC reply failed:', e.message));
    });
}

function addressedNpc(text: string) {
    const input = text.normalize('NFKC').trim();
    // 雑談や「NPC1が怪しい」といった意見には割り込まない。
    const match = input.match(/^🤖?NPC\s*([1-9]\d?)(?:さん|くん)?(?:は|って)?[\s、,:]*(.+)$/iu);
    if (!match) return;
    const question = match[2].replace(/[?!。]+$/, '').trim().replace(/^だれ/, '誰');
    const suspicion = /^誰(?:が)?(?:怪しい|あやしい|人狼|狼|気になる)(?:だ?と思う|の)?$/u;
    const vote = /^誰(?:に(?:入れる|投票する|投票)|を(?:疑ってる|怪しんでる))(?:の)?$/u;
    if (suspicion.test(question) || vote.test(question) || /^(どう思う|どう見る|誰だと思う)$/.test(question)) {
        return `NPC${match[1]}`;
    }
}

async function answerNpcQuestion(game: GameState, message: Message, round: MessageCollector, asked: Map<string, string>) {
    if (game.state !== 'playing' || game.winnerTeam || game.dividedGroups || round.ended ||
        message.author.bot || message.channelId !== game.channel.id) return;
    const addressed = addressedNpc(message.content);
    if (!addressed) return;
    const asker = game.players.find(p => p.id === message.author.id && p.alive && !p.isNpc);
    const speaker = game.players.find(p => p.alive && p.isNpc && p.name.replace(/^🤖/, '') === addressed);
    if (!asker || !speaker) return;

    if (asked.has(speaker.id) || asked.size >= 3 || [...asked.values()].filter(id => id === asker.id).length >= 2) return;
    const read = discuss(game, speaker);
    const lines: Line[] = [{ speaker, text: read.text }];
    if (read.target?.isNpc && read.rebuttal) lines.push({ speaker: read.target, text: read.rebuttal });
    asked.set(speaker.id, asker.id);
    try {
        await message.reply({
            content: lines.map(l => `**${name(l.speaker)}**　${l.text}`).join('\n'),
            allowedMentions: { parse: [], repliedUser: false },
        });
    } catch (error) {
        asked.delete(speaker.id);
        throw error;
    }
    if (round.ended || active.get(game) !== round) return;
    if (read.target) rememberRead(speaker, game.dayCount, read.target.id);
    for (const { speaker: p, text } of lines) {
        const entry = { id: p.id, name: p.name, content: text, day: game.dayCount };
        game.chatLog.push(entry);
        game.timeline.push({ ...entry, type: 'chat' });
    }
    if (game.chatLog.length > 100) game.chatLog.splice(0, game.chatLog.length - 100);
    if (game.timeline.length > 500) game.timeline.splice(0, game.timeline.length - 500);
}
