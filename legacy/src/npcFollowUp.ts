import type { SemanticIntent } from './npcUnderstanding';

const topics = {
    suspect: '誰を疑ってるか', vote: '今日の投票先', trust: '誰を信じてるか',
    why: 'さっきの理由', other: 'ほかの候補', outlook: '今の村の状況',
};
type Topic = keyof typeof topics;
export type Choice = [Topic, Topic];

export function clarify(pair?: [SemanticIntent, SemanticIntent]) {
    const offered = pair?.filter((intent): intent is Topic => Object.hasOwn(topics, intent));
    const choices: Choice = offered?.length === 2 ? [offered[0], offered[1]] : ['suspect', 'trust'];
    return { text: '聞きたいのは' + topics[choices[0]] + '？ それとも' + topics[choices[1]] + '？', choices };
}

// 選択肢を出した本人への返事でだけ、短い指示語を解決する。
export function selectTopic(q: string, choices?: Choice) {
    if (!choices) return;
    const short = q.replace(/(?:がいい|のほう|の方|のやつ|でお願い|だよ|やで|です|で|かな|ね|[?!。])+$/u, '');
    if (/^(?:前者|前|最初|先|ひとつめ|一つ目|1つ目|1|一番目|1番目|上)$/.test(short)) return choices[0];
    if (/^(?:後者|後|あと|後ろ|ふたつめ|二つ目|2つ目|2|二番目|2番目|下)$/.test(short)) return choices[1];
    return choices.find(topic => topics[topic] === short);
}

export function compoundQuestion(q: string) {
    if (!/理由|根拠|なんで|どうして|なぜ|決め手/.test(q) || !/誰|だれ|どこ|候補|投票先|吊り先/.test(q)
        || /昨日|前回|きのう|前日|さっき|変え|替え|入れた|占い/.test(q)) return;
    if (/投票|票先|入れ|いれ|吊|つる/.test(q)) return 'vote';
    if (/疑|怪し|あやし|気になる|狼候補/.test(q)) return 'suspect';
}
