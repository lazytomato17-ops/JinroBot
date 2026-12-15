// llama-server は同時に1件だけ処理する。別の卓の返事を待たせない。
let busy = false;
let retryAfter = 0;

export type Shape = { starts: string[]; end: string };
function grammar(shape?: Shape) {
    if (!shape) return String.raw`root ::= "「" [^「」\n\r]+ "」"`;
    // 固定の書き出しからモデルが選ぶ。続きは短い一文だけ生成する。
    const alternatives = shape.starts.map(start => JSON.stringify('「' + start)).join(' | ');
    return 'root ::= (' + alternatives + ')' + String.raw` [^「」\n\r?!？！。]{1,16} ` + JSON.stringify(shape.end + '」');
}

export async function localChat(prompt: string, user: string, timeout: number, shape?: Shape) {
    if (busy || Date.now() < retryAfter) return;
    busy = true;
    try {
        const response = await fetch('http://127.0.0.1:18083/v1/chat/completions', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'jinro', stream: false, max_tokens: 64, temperature: 0.3, top_k: 50, repeat_penalty: 1.05,
                grammar: grammar(shape),
                chat_template_kwargs: { enable_thinking: false },
                messages: [{ role: 'system', content: prompt }, { role: 'user', content: user }],
            }),
        });
        if (!response.ok) throw Error('unavailable');
        const data = await response.json() as { choices?: { message?: { content?: unknown }; finish_reason?: string }[] };
        const choice = data.choices?.[0];
        const content = choice?.message?.content;
        if (choice?.finish_reason === 'stop' && typeof content === 'string') return content.trim();
    } catch {
        retryAfter = Date.now() + 30000;
        console.warn('[AI] 接続できないため、30秒間は通常の返答を使います。');
    } finally {
        busy = false;
    }
}
