const { MessageFlags } = require('discord.js');

const NO_PERMISSION = '⛔ Bạn không có quyền dùng chức năng này.';

function eph(content, extra = {}) {
  return { content, flags: MessageFlags.Ephemeral, ...extra };
}

function displayNameOf(interaction) {
  const m = interaction.member;
  return (m && (m.displayName || m.nick)) || interaction.user.globalName || interaction.user.username;
}

module.exports = { NO_PERMISSION, eph, displayNameOf };
