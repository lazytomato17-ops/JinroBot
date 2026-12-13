import type { Player } from './types';

// ============================================================
// 🎮 gameConfig.ts
// ゲーム内の「テキスト・タイミング・UI」を一元管理するファイル
// ここを編集するだけでDiscord上の表示・演出・間を全て調整できます
// ============================================================


// ============================================================
// ⏱️  TIMING  ── 全ての「タメ」はここで調整
// ============================================================
export const TIMING = {
    // --- 昼フェーズ ---
    /** 占い師が結果を公表するまでの遅延 (ms) */
    seerAnnounceDelay: 1500,

    // --- 投票フェーズ ---
    /** 通常投票の制限時間 (ms) */
    voteTimeLimit: 45000,
    /** 決選投票の制限時間 (ms) */
    revoteTimeLimit: 30000,
    /** 全員投票後のNPC投票待機 (ms) */
    npcVoteDelay: 2000,

    // --- 処刑・朝フェーズ ---
    /** 処刑後、次フェーズへ進むまでの演出間隔 (ms) */
    afterExecutionDelay: 1000,
    /** 遺言収集の制限時間 (ms) */
    willTimeLimit: 20000,
    /** 処刑後から翌朝メッセージまでの遅延 (ms) */
    executionToNightDelay: 2000,
    /** 霊媒師がNPCの場合の結果発表遅延: 基本 + ランダム (ms) */
    mediumResultDelayBase: 1000,
    mediumResultDelayRandom: 2000,

    // --- 夜フェーズ ---
    /** 夜フェーズの制限時間 (ms) */
    nightTime: 30000,
    /** 検死官NPCが報告するまでの遅延: 基本 + ランダム (ms) */
    coronerDelayBase: 2000,
    coronerDelayRandom: 3000,

    // --- 翌朝フェーズ ---
    /** 朝メッセージから昼フェーズへ移行するまでの遅延 (ms) */
    morningToDayDelay: 2000,
    /** 分断合流後の演出タメ (ms) */
    sectorMergeDelay: 2000,

    // --- ガヤ発言 ---
    /** NPCガヤ発言の間隔 (ms) */
    gayaInterval: 2000,
    /** ガヤ発言が「スキップ」される確率 (0.0〜1.0) */
    gayaSkipChance: 0.1,

    // --- ゲーム終了 ---
    /** 「結果を表示します…」から詳細結果を送信するまでの遅延 (ms) */
    endGameResultDelay: 2000,
    /** 死亡後の賭けの締め切り時間 (秒) */
    ghostBetDeadline: 90,
    /** ゲーム終了からチャンネル削除までの時間 (分) */
    channelAutoDeleteMinutes: 5,
    /** アイドル状態のゲームデータを自動削除するまでの時間 (時間) */
    idleGameCleanupHours: 1,
};


// ============================================================
// 🎨 COLORS  ── Embedの色
// ============================================================
export const COLORS = {
    MAIN:     0x2B2D31,
    VILLAGER: 0x1F618D, // 🟦深い青（冷静と真実）※元は明るい緑でした
    WOLF:     0x8B0000, // 🟥ダークレッド（血と恐怖）
    THIRD:    0x7D3C98, // 🟪ディープパープル（妖しさと混沌）
    SYSTEM:   0x7F8C8D, // ⬜グレー（無機質なシステム感）
    LOBBY:    0x000000, // ⬛漆黒（夜の訪れ・ダークな募集画面）
};


// ============================================================
// 🖱️  UI  ── ボタン・メニューのラベル
// ============================================================
export const UI = {
    lobby: {
        joinLeaveButton:    '🚪 参加 / 退出',
        npcAddButton:       '+ NPC追加',
        npcRemoveButton:    '- NPC削除',
        settingsButton:     '⚙️ 設定変更',
        startButton:        '▶️ ゲーム開始',
        cancelButton:       '🗑️ 解散',
        lobbyTitle:         '🐺人狼ゲーム 現在: {total}名 / 最低4名',
        waitingMessage:     '参加者を募集しています。',
    },
    settings: {
        tabBasic:           '基本設定',
        tabRule:            'ルール設定',
        tabAdvanced:        '詳細・特殊',
        tabDone:            '完了',
    },
    vote: {
        skipButton:         '処刑しない',
        dictatorButton:     '🗡️ 独裁', // ⚖️から変更
        rematchButton:      '🔁 再戦',
        resetButton:        'リセット',
        villagerBetButton:  '村人陣営に賭ける',
        wolfBetButton:      '人狼陣営に賭ける',
        otherBetButton:     '第三陣営に賭ける',
    },
    night: {
        hideModeButton:     '🕶️ 潜伏する',
        coButton:           '📢 即COする',
        godSkipButton:      '今夜は蘇生しない',
        coronerPublishBtn:  '📢 検死結果を公表する',
        fakeMediumWhiteBtn: '📢 【人間(白)】として公表',
        fakeMediumBlackBtn: '📢 【人狼(黒)】として公表',
        fakeSeerWhiteBtn:   '{name} を人間(白)に',
        fakeSeerBlackBtn:   '{name} を人狼(黒)に',
        mediumPublishBtn:   '📢 【{name}】の結果を公表',
        fakeCoronerBtn:     '📢 偽の検死結果を作る',
    },
    wolfChat: {
        npcStratPlaceholder:    '🎭 {name} の騙り方針を指示',
        claimSeerOption:        '🔮 占い師を騙らせる',
        claimMediumOption:      '👻 霊能者を騙らせる',
        claimHideOption:        '🥷 潜伏させる（騙らない）',
        npcDividerPlaceholder:  '🌀 {name}(分断者) のターゲットを指示',
        divideTargetLabel:      '🌀 {name} を隔離する',
    },
};


// ============================================================
// 💬 MESSAGES  ── Discord に流れる全テキスト
// ============================================================
export const MSG = {

    // ─────────────────────────────────────
    // 🌅 昼フェーズ
    // ─────────────────────────────────────
    day: {
        /** 昼フェーズ開始メッセージ。変数: {day} {alive} {duration} */
        morningAnnounce:    `------------------------\n🌅 **{day}日目の朝**\n生存: {alive}名\n📢 **議論開始 ({duration}秒)**`,
        /** 議論終了・投票開始メッセージ */
        discussionEnd:      `------------------------\n⏰ **議論終了。**\n投票の時間です。`,
        /** 饒舌ミッション DM テキスト。変数: {word} */
        loquaciousMission:  `🐺 議論中に **「{word}」** を含む発言をしてください。時間切れになると脱落します。`,
        /** 饒舌ワード達成 DM テキスト。変数: {word} */
        loquaciousSuccess:  `✅ 「{word}」を確認しました。今日のお題はクリアです。`,
        /** 饒舌突然死アナウンス。変数: {names} */
        suddenDeath:        `💀 **{names}** が突然死しました。`,
    },

    // ─────────────────────────────────────
    // 🗳️ 投票フェーズ
    // ─────────────────────────────────────
    vote: {
        /** 投票開始メッセージ。変数: {seconds} */
        prompt:             `🗳️ **投票してください ({seconds}秒)**`,
        /** 決選投票開始メッセージ。変数: {seconds} */
        revotePrompt:       `🗳️ **決選投票してください ({seconds}秒)**`,
        /** 投票完了確認 (ephemeral)。変数: {target} */
        voteConfirm:        `{target} に投票しました。`,
        /** 投票済みエラー */
        alreadyVoted:       `投票済みです。`,
        /** 死者による投票エラー */
        deadVoteError:      `投票できるのは生存中の参加者だけです。`,
        /** 投票結果タイトル */
        tallyTitle:         `📊 **投票結果**`,
        /** 処刑見送り */
        noExecution:        `処刑見送り。夜へ向かいます。`,
        /** 同票処刑見送り */
        tieNoExecution:     `処刑見送り。夜へ向かいます。`,
        /** 同票 → 決選投票アナウンス */
        tieRevote:          `⚖️ **同票のため、決選投票を行います。**`,
        /** ランダム処刑。変数: {name} */
        randomExecution:    `🎲 同票のため、抽選で **{name}** に決まりました。`,
        /** 処刑実行アナウンス。変数: {name} */
        executedAnnounce:   `💀 **{name}** は処刑されました。`,
        /** 処刑ログ見出し。変数: {name} */
        executedLog:        `------------------------\n💀 処刑実行: {name}`,
        /** 遺言を求めるアナウンス。変数: {name} {seconds} */
        willRequest:        `**{name}** さん、遺言があれば{seconds}秒以内にどうぞ。`,
        /** 遺言なし (沈黙) */
        willSilence:        `遺言はありませんでした。`,
        /** 猫又の道連れアナウンス。変数: {executed} {victim} */
        catCurse:           `🐈‍⬛ **{executed}** は猫又でした。**{victim}** も道連れになりました。`,
        /** 独裁者宣言アナウンス。変数: {dictator} {target} */
        dictatorExec:       `🗡️ **{dictator}** が独裁者の能力を使ったため、投票を終了し、**{target}** を処刑します。`,
        /** 独裁権限行使ボタン後 (ephemeral) */
        dictatorUsed:       `🗡️ 処刑する相手を決めました。`,
        /** 独裁ターゲット選択画面 (ephemeral) */
        dictatorSelectPrompt: `🗡️ **独裁者**\n処刑する相手を選んでください。選ぶとすぐに投票が終了します。`,
        /** 独裁権限なし (ephemeral) */
        dictatorNoAuth:     `権限がありません。`,
        /** 独裁権限使用済み (ephemeral) */
        dictatorAlreadyUsed: `既に権限を使用済みです。`,
    },

    // ─────────────────────────────────────
    // 🌙 夜フェーズ (MSG.night 内)
    // ─────────────────────────────────────
    night: {
        /** 夜フェーズ開始アナウンス。変数: {seconds} */
        nightStart:         `🌑 **夜が訪れました。** ({seconds}秒)`,
        /** 各役職への夜DM */
        roles: {
            thief:          `🎩 **怪盗アクション**: 役職を盗む相手を選んでください。`,
            cupid:          `🏹 **恋人の指名**: 2人のプレイヤーを選んでください。`,
            god:            `💀 **死霊術師の能力**\n今夜、死者の中から1人を選んで蘇生させることができます。(1回使い切り)\n※あなたが死亡した場合、蘇生した者も道連れになります。`,
            devotee:        `❤️‍🔥 指名する相手を1人選んでください。その人が勝つと、あなたも勝利です。`,
            fugitive:       `💨 **逃亡アクション**\n今夜、誰の家に泊まりに行きますか？`,
            wolfFirstNight: `🐺 初日は襲撃できません。(平和村設定)`,
            wolfChat:       `🐺 襲撃先は人狼のDMで選んでください。最初の1票で決まります。`,
            seer:           `🔮 **占い行動**\n対象を選択してください。`,
            sorcerer:       `👁️ **妖術アクション**\n正体を見抜く相手を選んでください。`,
            fakeSeer:       `🎭 **偽占いアクション**\n占い師を騙る場合、ターゲットを選んでください。`,
            guard:          `🛡️ **護衛アクション**\n今夜、誰を護衛しますか？`,
            wolfAlreadyChosen: `✅ 今夜の襲撃先は既に決定しています。(仲間の人狼が選択済み)`,
            wolfKillPrompt: `🐺 **襲撃先を選択:**`,
        },

        /** 夜アクション結果DM */
        results: {
            thiefSuccess:   `🎩 成功: **{target}** から **【{role}】** を盗みました！\nあなたは今から **{role}** です。`,
            godRevive:      `🧟 明日の朝、**{target}** が復帰します。`,
            devoteeSet:     `❤️‍🔥 **{target}** を指名しました。この人が勝つと、あなたも勝利です。`,
            fugitiveHide:   `💨 今夜は **{target}** の家に逃げ込みます。`,
            seerResult:     `🔮 結果: {target} は **{result}** です。`,
            fakeSeerChoose: `🎯 **{target}** に出す結果を選択:`,
            fakeResult:     `🎭 **偽結果**: {target} を **{result}** としました。`,
            sorceryResult:  `👁️ 結果: {target} の正体は **【{role}】** です。`,
            guardSet:       `🛡️ **{target}** を護衛します。`,
            dividerSet:     `🌀 明日は **{target}** と同じ部屋で議論します。`,
            hideModeOn:     `🕶️ 潜伏モードに変更しました。`,
            coModeOn:       `📢 即COモードに変更しました。`,
            godSkip:        `🌙 今夜は蘇生しません。`,
            errorTarget:    `⚠️ エラー：対象プレイヤーが見つかりませんでした。`,
        },

        /** 強制アクション（時間切れ）DM */
        forced: {
            /** 変数: {target} {role} */
            thief:          `⏳ 時間切れのため、ランダムに **{target}** から役職を盗みました。\n今からあなたは **{role}** です。`,
            /** 変数: {l1} {l2} */
            cupid:          `⏳ 時間切れのため、ランダムに **{l1}** と **{l2}** を恋人にしました。`,
            /** 変数: {target} */
            fugitive:       `⏳ 時間切れのため、ランダムに **{target}** の家に逃亡しました。`,
            /** 変数: {target} {result} */
            seer:           `⏳ 時間切れのため、ランダムに **{target}** を占いました。\n結果: **{result}**`,
            /** 変数: {target} {role} */
            sorcery:        `⏳ 時間切れのため、ランダムに **{target}** の正体を見抜きました。\n正体: **{role}**`,
            /** 変数: {target} */
            guard:          `⏳ 時間切れのため、ランダムに **{target}** を護衛しました。`,
            /** 変数: {target} */
            kill:           `⏳ 時間切れのため、ランダムに **{target}** を襲撃します。`,
        },
    },

    // ─────────────────────────────────────
    // 🌄 朝フェーズ
    // ─────────────────────────────────────
    morning: {
        /** 通常の犠牲者発見メッセージ。変数: {names} */
        victimFound:        `💀 昨夜の犠牲者は **{names}** です。`,
        /** 護衛成功メッセージ */
        guardSuccess:       `------------------------\n騎士の活躍により、昨晩は犠牲者が出ませんでした！`,
        /** 平和な夜メッセージ */
        noVictim:           `------------------------\n昨晩は誰も襲われませんでした。`,

        /** 分断中：セクター内に犠牲者あり。変数: {names} */
        sectorVictimFound:  `💀 この部屋の昨夜の犠牲者は **{names}** です。`,
        /** 分断中：セクター内に犠牲者なし */
        sectorNoVictim:     `この部屋では昨夜、犠牲者はいませんでした。`,

        /** 猫又による道連れ（夜）。変数: {victim} */
        catRevenge:         `🐈‍⬛ 猫又の能力で人狼の **{victim}** が道連れになりました。`,

        /** 死霊術師の蘇生。変数: {name} */
        godRevive:          `🧟 死霊術師の能力で **{name}** が復帰しました。`,

        /** 検死官報告アナウンス。変数: {name} {report} */
        coronerAnnounce:    `🔍 **{name}（検死官CO）**\n{report}`,
        /** 検死官レポート見出し */
        coronerReportHeader:`**検死結果**\n`,
        /** 検死官レポート行。変数: {name} {role} */
        coronerReportLine:  `▪ {name} ➔ **【{role}】**\n`,
        /** 偽検死官DM文。変数: {name} */
        fakeCoronerDm:      `🔍 **検死官を騙る**\n公表したい役職を一人ずつ入力してください。`,

        /** 分断解除・合流テキスト */
        sectorMerge:        `🌀 **分断が解除されました。元の部屋に合流します。**\n\n`,
        /** 分断中の犠牲者同期テキスト。変数: {names} */
        sectorDeadSync:     `💀 昨夜の犠牲者は **{names}** でした。`,
        /** 分断中の平和な朝同期テキスト */
        sectorPeaceSync:    `昨夜の犠牲者はいませんでした。`,

        /** 分断アナウンス（各セクター）。変数: {mentions} {names} */
        sectorSplit:        `{mentions}\n🌀 **今日は2つの部屋に分かれて議論します。**\nこの部屋のメンバーは {names} です。投票後に合流します。`,
    },

    // ─────────────────────────────────────
    // 👻 霊媒・占い結果
    // ─────────────────────────────────────
    roleActions: {
        /** 霊媒結果アナウンス（NPC）。変数: {medium} {target} {role} */
        mediumResult:       `👻 **{medium}（霊能者CO）**\n{target} は **{role}** でした。`,
        /** 霊媒結果DM（人間）。変数: {target} {role} */
        mediumDm:           `👻 **霊能結果**: {target} は **【{role}】** でした。\n下のボタンを押すと公表できます。`,
        /** 偽霊媒DM。変数: {target} */
        fakeMediumDm:       `👻 **霊能者を騙る**\n処刑された {target} の判定を選んでください。`,

        /** 占い師CO（過去の潜伏を含む）。変数: {seer} {pastResults} {today} {result} */
        seerCoWithHistory:  `🔮 **{seer}（占い師CO）**\n{pastResults}昨夜は **{today}** を占いました。結果は **{result}** です。`,
        /** 占い師CO（シンプル）。変数: {seer} {target} {result} */
        seerCo:             `🔮 **{seer}（占い師CO）**\n昨夜は **{target}** を占いました。結果は **{result}** です。`,
        /** 占い師潜伏中DM */
        seerHiding:         `🕶️ **潜伏中... 結果は公開されません。**`,
        /** 占い師黒発見→潜伏解除DM */
        seerBlackFound:     `⚠ **黒発見のため潜伏解除しました。**`,

        /** 共有者への顔合わせDM。変数: {names} */
        freemasonIntro:     `🔗 共有者は **{names}** です。`,
    },

    // ─────────────────────────────────────
    // 🐺 人狼チャット
    // ─────────────────────────────────────
    wolfChat: {
        kicked:             `**{name}** が人狼の部屋から退出しました。`,
        killConfirmed:      `**{wolf}** が襲撃先を **{target}** に決めました。`,
        controlPanel:       `**NPCの作戦**　夜が明けるまで変更できます。`,
        dividerAlert:       `明日は **{divider}** と **{target}** が同じ部屋になります。`,
    },

    // ─────────────────────────────────────
    // 🏆 ゲーム終了
    // ─────────────────────────────────────
    endGame: {
        resultLoading:      `結果を表示します…`,
        resultHeader:       `------------------------`,
        playerListHeader:   `📘 **【最終結果】**`,
        historyHeader:      `📜 **【記録】**`,
        historyTooLong:     `(ログが長すぎるため省略します)`,
        historyEmpty:       `(記録なし)`,
        /** チャンネル削除告知。変数: {minutes} */
        channelCloseNotice: `☕ **【試合終了 / 感想戦】**\nお疲れ様でした！この専用チャンネルは、感想戦のために**「{minutes}分後」に自動的にクローズ（削除）**されます。\n(※誰かが「再戦」を押した場合は削除がキャンセルされ、この部屋をそのまま使って次の村が始まります！)`,
        errorFallback:      `結果表示中にエラーが発生しましたが、ゲームは終了しました。`,

        /** 各勝利チームの名前マップ */
        winnerNames: {
            villager:       `村人チーム`,
            wolf:           `人狼チーム`,
            fox:            `妖狐`,
            lovers:         `恋人`,
            teruteru:       `テルテル`,
            god:            `神`, // 👈 ここを追加！
            draw:           `引き分け`,
        },

        /** 勝利テキストテンプレート。変数: {winner} */
        winText: {
            villager:       `🏘️ **村人チームの勝利！**`,
            wolf:           `🐺 **人狼チームの勝利！**`,
            fox:            `🦊 **妖狐の単独勝利！**`,
            lovers:         `🏹 **恋人の勝利！**`,
            teruteru:       `☔ **テルテルの単独勝利！**`,
            god:            `🕊️ **神の単独勝利！**`, // 👈 ここを追加！
            draw:           `🤝 **引き分け**`,
        },
    },

    // ─────────────────────────────────────
    // 👻 ゴースト賭けDM
    // ─────────────────────────────────────
    ghostBet: {
        prompt:             `👻 **死んでも終わりではありません！**\nどちらの陣営が勝つか「賭け」をしませんか？\n予想が当たれば、**敗北時のレート減少がほんの少しだけ免除** されます！\n\n**⚠️ 締め切り: {seconds}秒以内**`,
        dmFailed:           `⚠ {name} さん、DMが送れませんでした。`,
    },

    // ─────────────────────────────────────
    // 📢 DM送達エラー (チャンネル通知)
    // ─────────────────────────────────────
    system: {
        /** DM送信失敗アナウンス。変数: {name} */
        dmFailed:           `⚠ **{name}** さんにDMが送信できませんでした。サーバーのプライバシー設定を確認してください。`,
        /** 2日目の怪盗被害発覚DM */
        thiefVictimNotice:  `🎩 初日の夜に怪盗があなたの役職を盗みました。今の役職は **村人** です。`,
    },

    // ─────────────────────────────────────
    // ✍️ NPC 遺言リスト
    // ─────────────────────────────────────
    npcWills: [
        '自分に入れた人の理由、あとで聞きたいな',
        '明日、今日の投票も見返してみて',
        'もうちょっと話せばよかったな',
        '残った人、あとはよろしく',
        'そっか、ここで自分か',
        '誰が人狼だったか、結果が気になる',
        '今日はもう少し意見を聞きたかったな',
        'おつかれ。最後まで見てるね',
    ],
};

// Keep the personality keys shared with the voting logic. Only the wording varies here.
export const PERSONALITY_TONES = [
    'aggressive', 'witty', 'serious', 'normal', 'sans', 'jax',
    'logical', 'cautious', 'ninja', 'chuuni', 'dio'
];

type Voice = 'casual' | 'direct' | 'polite' | 'careful';
export function discussionVoice(personality: string): Voice {
    if (['aggressive', 'jax', 'dio'].includes(personality)) return 'direct';
    if (['serious', 'logical', 'witty'].includes(personality)) return 'polite';
    if (['cautious', 'sans', 'chuuni'].includes(personality)) return 'careful';
    return 'casual';
}

export const GAYA_DICTIONARY: Record<string, Record<Voice, string[]>> = {
    day1: {
        casual: ['よろしく。誰かCOある？', '初日どうする？', '今のところ誰が気になる？', 'みんなの第一印象聞きたいな'],
        direct: ['今日は誰に入れる？', 'COある人は早めにお願い', 'まず気になる人を挙げていこう', '今日って吊る？ いったん見送る？'],
        polite: ['ほかにCOする人はいますか？', '今日はどう進めますか？', '今のうちに意見を聞いておきたいです', '初日の投票、どうしますか？'],
        careful: ['まだ全然絞れないな', 'もう少し話を聞いてから決めたい', '初日は迷うね', 'とりあえずCO待ちかな'],
    },
    neutral: {
        casual: ['みんなどこに入れるつもり？', '昨日から印象変わった人いる？', 'いま一番気になるの誰？', 'ちょっと意見聞かせて'],
        direct: ['そろそろ候補を絞ろう', '投票先と理由を聞きたい', 'いったん昨日の投票を見返そう', '今日はどうする？'],
        polite: ['昨日の投票結果、どう見てますか？', '今のところ誰を疑っていますか？', '投票先を決めた人はいますか？', 'ほかの意見も聞きたいです'],
        careful: ['まだ決めきれないな', '昨日のやり取りを見返してる', 'ほかの人の見方も聞いておきたい', 'もう少し様子を見たいかな'],
    },
    defensive: {
        casual: ['自分に黒？ その占いは偽だよ', '自分は白だよ。ほかの人はどう見てる？'],
        direct: ['自分に黒を出した占いを疑ってる', 'その黒は違うよ。占いのほうも見てほしい'],
        polite: ['私は白です。占いを信じた理由も聞かせてもらえますか？', '私から見ると、その占い結果は違いますね'],
        careful: ['自分に黒が出るとは思わなかったな', 'その結果だけで決めるのはちょっと待ってほしい'],
    },
    attacking: {
        casual: ['今はTARGETが気になってる', 'TARGETは誰を疑ってる？', 'TARGETの意見も聞きたいな'],
        direct: ['今の候補はTARGET', '自分はTARGETに入れるつもり', 'TARGET、今日は誰に入れる？'],
        polite: ['今のところTARGETさんを疑っています', 'TARGETさんはどう見てますか？', 'TARGETさんの考えも聞きたいです'],
        careful: ['まだ迷ってるけど、TARGETかな', 'TARGETが少し気になる。みんなはどう？', '今のところはTARGET寄りかな'],
    },
    quiet_gray: {
        casual: ['TARGET、今どんな感じ？', 'TARGETの意見も聞いてみたい'],
        direct: ['TARGET、投票先は決めた？', 'TARGETは誰が怪しいと思う？'],
        polite: ['TARGETさん、今のところ誰が気になりますか？', 'TARGETさんの見方も教えてください'],
        careful: ['TARGETのことはまだよく分からないな', 'TARGETの話を聞いてから決めたい'],
    },
    black: {
        casual: ['TARGETの黒、みんな信じてる？', '黒が出たTARGETの話を聞きたい'],
        direct: ['黒が出てるし、今日はTARGETかな', 'TARGET、黒が出てるけどどう？'],
        polite: ['TARGETさんの黒判定、どう見ていますか？', '今は黒が出たTARGETさんが気になります'],
        careful: ['TARGETの黒をどこまで信じるか迷うな', 'TARGETに黒が出てるのは気になるね'],
    },
    self_破綻: {
        casual: ['自分に黒を出したTARGETは偽だよ', '自分は白だからTARGETを疑ってる'],
        direct: ['自分に黒ならTARGETは偽でしょ', '自分に黒を出したTARGETに入れるよ'],
        polite: ['私に黒を出したTARGETさんは偽だと思います', '私から見るとTARGETさんの結果は違います'],
        careful: ['自分に黒が出たから、TARGETは信用できないかな', 'TARGETの結果は違うよ。自分は白だよ'],
    },
    liar: {
        casual: ['TARGETの結果って話が合わなくない？', 'TARGETの判定、もう一回見てみて'],
        direct: ['TARGETの結果が合わないと思う', 'TARGET、その判定の理由を聞きたい'],
        polite: ['TARGETさんの判定に矛盾があるように思います', 'TARGETさんの結果を確認しませんか？'],
        careful: ['TARGETの結果、どこか食い違ってない？', 'TARGETの判定がちょっと引っかかる'],
    },
    roller: {
        casual: ['TARGETのCO、みんなどう見てる？', 'TARGETは本物だと思う？'],
        direct: ['COした中だとTARGETを疑ってる', '自分はTARGETのCOをあまり信じてない'],
        polite: ['TARGETさんのCOを信じる理由はありますか？', '私はTARGETさんのCOが気になります'],
        careful: ['TARGETのCOを信じていいか迷ってる', 'TARGETが本物か、まだ判断つかないな'],
    },
    line_defense: {
        casual: ['TARGETは誰を信用してる？', 'TARGETがその人を信じる理由を聞きたい'],
        direct: ['TARGET、誰を白で見てる？', 'TARGETの判断の理由が知りたい'],
        polite: ['TARGETさんは誰を白だと思っていますか？', 'TARGETさんの考えをもう少し聞きたいです'],
        careful: ['TARGETが誰を信じてるのか気になる', 'TARGETの見方も聞いておきたいな'],
    },
    revenge: {
        casual: ['TARGET、前の投票で自分に入れたのはなんで？', 'TARGETはまだ自分を疑ってる？'],
        direct: ['TARGET、自分に入れた理由を聞きたい', 'TARGET、今も自分に入れるつもり？'],
        polite: ['TARGETさん、私に投票した理由を聞いてもいいですか？', 'TARGETさんは今も私を疑っていますか？'],
        careful: ['TARGETが自分に入れた理由が気になる', 'TARGETには自分がどう見えてるんだろう'],
    },
    coroner_truth: {
        casual: ['TARGETの結果、もう一度確認したいな', 'TARGETの話って合ってる？'],
        direct: ['TARGETの判定は信用してない', 'TARGETの結果に違和感がある'],
        polite: ['TARGETさんの判定をもう一度確認したいです', 'TARGETさんの結果が気になっています'],
        careful: ['TARGETの判定は少し引っかかるな', 'TARGETの結果、合ってるのかな'],
    },
};

// ============================================================
// 📝 EASY_WORDS  ── 饒舌なお題ワードリスト
// ============================================================
export const EASY_WORDS: string[] = [
    'たしかに', 'また', 'なるほど', 'とりあえず', '怪しい', '草', 'そう', '今',
    '村人', '人狼', '占い', '白', '黒', 'グレー', '吊り', 'やはり', 'はい',
    '嘘', '信じません', 'いい', 'なんで', 'いや', 'たぶん', 'なんか',
];


// ============================================================
// 🔧 ユーティリティ  ── テキスト変数を置換するヘルパー
// ============================================================
/**
 * テンプレート文字列の {変数名} を置換する
 * 例: fill(MSG.vote.voteConfirm, { target: "田中" })
 *     → "田中 に投票しました。"
 */
export function fill(template: string, vars: Record<string, string | number>): string {
    return Object.entries(vars).reduce(
        (str, [key, val]) => str.replaceAll(`{${key}}`, String(val)),
        template
    );
}

// ============================================================
// 🎭 NPCセリフ用ヘルパー関数群
// ============================================================
export function getDictatorCoMessage(pTone: string, targetName: string) {
    switch (discussionVoice(pTone)) {
        case 'direct': return `今日は${targetName}にするよ`;
        case 'polite': return `今日は${targetName}さんを選びます`;
        case 'careful': return `迷ったけど、${targetName}に決めた`;
        default: return `今回は${targetName}でいくね`;
    }
}

export function getDivideReply(tone: string, targetName: string) {
    if (tone === 'serious' || tone === 'logical') return `明日は${targetName}と同じ部屋にします。`;
    if (tone === 'cautious' || tone === 'normal') return `じゃあ、${targetName}と同じ部屋にするね`;
    return `了解、${targetName}はこっちに呼ぶよ`;
}

type WolfPlan = 'claim_seer' | 'claim_medium' | 'claim_hide';

export function getRoleClaimReply(tone: string, plan: WolfPlan) {
    const polite = tone === 'serious' || tone === 'logical';
    const relaxed = ['witty', 'sans', 'jax', 'ryu'].includes(tone);
    if (plan === 'claim_hide') {
        if (polite) return '了解です。潜伏します。';
        if (relaxed) return 'じゃ、潜っとく';
        return 'わかった、潜伏するね';
    }
    const role = plan === 'claim_seer' ? '占い' : '霊能';
    if (polite) return `では、${role}で出ます。`;
    if (relaxed) return `おっけー、${role}いくわ`;
    return `じゃあ${role}で出るね`;
}

export function getWolfBriefing(speaker: Player, canDiscussAttack: boolean, roles: string[]) {
    const polite = speaker.personality === 'serious' || speaker.personality === 'logical';
    if (!speaker.isHiding && speaker.isFakeSeer) {
        return polite ? '占いで出てもいいですか？' : '占いで出るつもりだけど、ほかに出たい人いる？';
    }
    if (!speaker.isHiding && speaker.isFakeMedium) {
        return polite ? '霊能で出る予定です。' : '霊能は自分が出るよ';
    }
    if (canDiscussAttack) return polite ? '今夜は誰を噛みますか？' : '自分は潜伏するね。今日どこ噛む？';
    if (roles.includes('seer')) return polite ? '占いに出る人はいますか？' : '自分は潜るけど、誰か占い出る？';
    return polite ? 'ひとまず潜伏します。' : 'とりあえず潜っとくね';
}
