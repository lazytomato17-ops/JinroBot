const assert = require("node:assert/strict");
const { ChannelType, GuildScheduledEventStatus } = require("discord.js");
const { games, initGame, resetGame, findGameByUserId } = require("./dist/legacy/src/state.js");
const { minimumPlayers, ROLE_MAP } = require("./dist/legacy/src/roles.js");
const { getLobbyPayload, getPlayGuide } = require("./dist/legacy/src/messages.js");
const phases = require("./dist/legacy/src/phase.js");
const db = require("./dist/legacy/src/db.js");

module.exports = async function checkLobbies(client) {
  const dispatch = client.listeners("interactionCreate")[0];
  const host = { id: "123456789012345678", username: "Host", displayName: "Host" };
  const guest = { id: "234567890123456789", username: "Guest" };
  const posts = [];
  const channel = {
    id: "345678901234567890",
    name: "lobby",
    type: ChannelType.GuildText,
    isTextBased: () => true,
    async send(payload) {
      const message = {
        id: String(posts.length + 1),
        url: "https://discord.com/channels/1/2/3",
        payload,
        async edit(update) { this.payload = update; return this; },
      };
      posts.push(message);
      return message;
    },
  };
  const event = {
    id: "456789012345678901",
    status: GuildScheduledEventStatus.Scheduled,
    scheduledStartTimestamp: Date.now() + 60000,
    async fetchSubscribers() {
      return new Map([[host.id, { user: host }], [guest.id, { user: guest }]]);
    },
  };
  const guild = {
    channels: { fetch: async () => channel },
    scheduledEvents: { create: async () => event, fetch: async () => event },
  };

  async function interact(user, action, message, command = false, guideOnly = false) {
    const interaction = {
      user, message, channel, channelId: channel.id, guild, guildId: "567890123456789012",
      customId: command ? undefined : action,
      commandName: command ? action : undefined,
      options: { getBoolean: key => key === "guide" && guideOnly },
      isButton: () => !command,
      isChatInputCommand: () => command,
      isStringSelectMenu: () => false,
      isAutocomplete: () => false,
      isModalSubmit: () => false,
      inGuild: () => true,
      isRepliable: () => true,
      async reply(payload) { this.response = payload; this.replied = true; },
      async deferReply() { this.deferred = true; },
      async deferUpdate() { this.deferred = true; },
      async editReply(payload) {
        this.response = payload;
        if (command && action === "jinro" && payload.embeds) return channel.send(payload);
        if (message && ["game_start", "role_retry"].includes(action)) return message.edit(payload);
      },
      async update(payload) { return message.edit(payload); },
    };
    await dispatch(interaction);
    return interaction.response;
  }

  const originalNight = phases.startNightPhase;
  const originalStreak = db.getCurrentStreak;
  const originalPresets = db.getPresets;
  try {
    db.getCurrentStreak = async () => 0;
    db.getPresets = async () => [];
    const guide = await interact(guest, "jinro", null, true, true);
    assert.equal(guide.ephemeral, true);
    assert.match(JSON.stringify(guide.embeds[0].toJSON()), /NPCで補充/);
    assert.equal(games.has(channel.id), false);
    assert.equal(posts.length, 0);
    const old = initGame({ id: "old" }, host);
    old.state = "idle";
    assert.equal(findGameByUserId(host.id), null);
    await interact(host, "jinro", null, true);
    const lobby = games.get(channel.id);
    assert.equal(lobby.hostId, host.id);
    const msg = lobby.lobbyMessage;
    const button = (id, payload = msg.payload) =>
      payload.components.flatMap(row => row.toJSON().components).find(c => c.custom_id === id);
    assert.match(msg.payload.embeds[0].toJSON().description, /待機中: 1 \/ 15 名.*\n.■□/);
    assert.deepEqual(msg.payload.components.map(row => row.toJSON().components.map(c => c.custom_id)), [
      ["join_leave", "npc_add", "npc_remove", "open_settings"],
      ["game_start", "lobby_cancel", "npc_fill"],
      ["lobby_preset"],
    ]);
    assert.equal(button("game_start").disabled, true);
    assert.match(button("npc_fill").label, /\+3/);

    const rules = await interact(guest, "lobby_help", msg);
    assert.equal(rules.ephemeral, true);
    assert.match(rules.embeds[0].toJSON().description, /占い師/);
    assert.doesNotMatch(rules.embeds[0].toJSON().description, /霊能者|Host|Guest/);
    assert.equal(button("lobby_share"), undefined);
    const retired = await interact(guest, "lobby_share", msg);
    assert.match(retired.content, /終了/);
    assert.equal(posts.length, 1);
    assert.equal(lobby.players.length, 1);

    const refused = await interact(guest, "npc_fill", msg);
    assert.match(refused.content, /ホスト/);
    assert.equal(lobby.npcCount, 0);
    await Promise.all([interact(host, "npc_fill", msg), interact(host, "npc_fill", msg)]);
    assert.equal(lobby.state, "recruiting");
    assert.equal(lobby.npcCount, 3);
    assert.equal(button("game_start").disabled, false);
    assert.equal(button("npc_fill"), undefined);
    await interact(guest, "join_leave", msg);
    assert.equal(lobby.npcCount, 2);
    assert.equal(lobby.players.length, 2);
    await interact(host, "join_leave", msg);
    assert.equal(lobby.players.length, 1);
    assert.equal(lobby.npcCount, 3);
    await interact(host, "npc_add", msg);
    assert.equal(lobby.scheduledSize, undefined);
    assert.equal(lobby.npcCount, 4);

    const settings = lobby.settings;
    const fiveSlots = ["seer", "medium", "guard", "freemason"];
    const nineSlots = [...fiveSlots, "madman", "coroner", "mayor", "baker"];
    for (const [roles, wolfMode, minimum] of [
      [["seer", "loquacious"], "auto", 4],
      [fiveSlots, "auto", 7],
      [nineSlots, "auto", 12],
      [["seer"], 2, 5],
      [["seer"], 3, 7],
      [[...nineSlots, "fanatic", "cat", "thief"], "auto", 15],
      [Object.keys(ROLE_MAP), "auto", null],
    ]) {
      const test = { ...lobby, settings: { ...settings, roles, wolfMode } };
      assert.equal(minimumPlayers(test.settings), minimum);
      getPlayGuide(test.settings).embeds[0].toJSON();
      const payload = await getLobbyPayload(test, host.id);
      assert.equal(button("game_start", payload).disabled, minimum === null || minimum > 5);
      if (minimum === null) {
        assert.equal(button("npc_fill", payload), undefined);
        assert.match(payload.embeds[0].toJSON().footer.text, /役職を減らし/);
      } else {
        assert.equal(phases.decideRoles(test, minimum).length, minimum);
      }
    }
    const withWhiteWolf = { ...settings, roles: ["white_wolf"] };
    assert.equal(minimumPlayers(withWhiteWolf, 4), 5);
    assert.equal(minimumPlayers(withWhiteWolf, 5), 5);
    assert.equal(minimumPlayers(withWhiteWolf, 6), 7);
    assert.equal(minimumPlayers(withWhiteWolf, 7), 7);
    lobby.settings = { ...settings, roles: fiveSlots };
    lobby.npcCount = 5;
    const blocked = await interact(host, "game_start", msg);
    assert.match(blocked.content, /あと1人/);
    assert.equal(lobby.state, "recruiting");
    const duplicate = await interact(guest, "jinro", null, true);
    assert.match(duplicate.content, /募集中/);
    assert.equal(games.get(channel.id), lobby);
    client.emit("messageDelete", { channelId: channel.id, id: lobby.lobbyMessage.id });
    assert.equal(games.has(channel.id), false);

    const setup = await interact(host, "next_recruit:15");
    const controls = setup.components.map(row => row.toJSON().components);
    assert.equal(controls[3][0].options.find(option => option.default).value, "15");
    const createId = controls[4].find(button => button.custom_id.endsWith(":create")).custom_id;
    await interact(host, createId);
    const invitation = posts.at(-1);
    const start = invitation.payload.components[0].toJSON().components[1].custom_id;
    await interact(guest, start, invitation);
    await interact(host, start, invitation);
    assert.equal(games.has(channel.id), false);
    event.scheduledStartTimestamp = Date.now() - 1000;
    await Promise.all([interact(host, start, invitation), interact(host, start, invitation)]);
    const game = games.get(channel.id);
    assert.equal(game.players.length, 1);
    assert.equal(game.npcCount, 14);
    assert.equal(posts.filter(post => post.payload.allowedMentions).length, 1);
    assert.deepEqual(posts.at(-1).payload.allowedMentions.users, [guest.id]);
    const stale = await interact(host, "npc_fill", { id: "older-lobby" });
    assert.match(stale.content, /古い募集/);
    assert.equal(game.npcCount, 14);
    await interact(guest, "join_leave", lobby.lobbyMessage);
    assert.equal(game.players.length, 1);
    await interact(guest, "join_leave", game.lobbyMessage);
    assert.equal(game.players.length, 2);
    assert.equal(game.npcCount, 13);

    let nights = 0;
    let delivered = 0;
    let attempts = 0;
    phases.startNightPhase = async () => { nights++; };
    host.send = async () => { delivered++; };
    guest.send = async () => {
      if (++attempts === 1) throw new Error("Simulated closed DM");
    };
    await interact(host, "game_start", game.lobbyMessage);
    assert.equal(game.state, "waitingForDM");
    assert.equal(nights, 0);
    assert.doesNotMatch(game.lobbyMessage.payload.content, /Guest|Host/);
    const assigned = game.players.map(player => player.role);
    await Promise.all([interact(guest, "role_retry", game.lobbyMessage), interact(host, "role_retry", game.lobbyMessage)]);
    assert.equal(nights, 1);
    assert.equal(delivered, 1);
    assert.equal(attempts, 2);
    assert.deepEqual(game.players.map(player => player.role), assigned);

    game.state = "idle";
    game.resultMessageId = "result";
    const other = initGame({ id: "other" }, guest);
    await interact(host, "game_rematch", { id: "result" });
    assert.equal(game.state, "recruiting");
    assert.equal(findGameByUserId(guest.id), other);
    assert.deepEqual(game.players.map(p => p.id), [host.id]);
    resetGame("other", true);

    host.send = async () => { resetGame(channel.id, true); };
    await interact(host, "game_start", game.lobbyMessage);
    assert.equal(games.has(channel.id), false);
    assert.equal(nights, 1);
    console.log("PASS: help, NPC fill, role limits, recruitment, duplicate starts, DM retry, rematch and reset.");
  } finally {
    phases.startNightPhase = originalNight;
    db.getCurrentStreak = originalStreak;
    db.getPresets = originalPresets;
    games.clear();
  }
};
