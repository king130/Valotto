const fs = require('fs');
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder } = require('discord.js');

const SUPABASE_URL = 'https://tuldrpsizqhqwfoghfch.supabase.co';
const SUPABASE_KEY = 'sb_publishable_k5l1BVFQvh46lKdG4fW08g_Ph9d-tMp';
const SITE = 'https://king130.github.io/Valotto/';

function loadEnvFile() {
  try {
    const text = fs.readFileSync('.env', 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {}
}

loadEnvFile();

const token = process.env.BOT_TOKEN || process.env.DISCORD_TOKEN;
if (!token) {
  console.error('Missing BOT_TOKEN. Add it in Wispbyte under Configuration → Environment.');
  process.exit(1);
}

const commands = [
  new SlashCommandBuilder().setName('ping').setDescription('Check that valottobot is online.'),
  new SlashCommandBuilder().setName('valotto').setDescription('Get the VALOTTO site link.'),
  new SlashCommandBuilder().setName('rules').setDescription('Show the VALOTTO 72-hour rules.'),
  new SlashCommandBuilder().setName('check').setDescription('Check whether you can submit or claim a VALOTTO ticket.')
].map(command => command.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function statusLabel(row, now) {
  if (row.status === 'ACTIVE') return now < new Date(row.eligible_at) ? 'WAITING PERIOD' : 'CLAIM ELIGIBLE';
  return {
    REPLACED: 'RESET / REPLACED',
    CLAIM_SUBMITTED: 'CLAIM SUBMITTED',
    WINNER: 'WINNER',
    REJECTED: 'REJECTED'
  }[row.status] || row.status;
}

function waitText(eligibleAt, now) {
  const ms = Math.max(0, new Date(eligibleAt) - now);
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

async function supabase(path, options = {}) {
  const res = await fetch(SUPABASE_URL + path, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

async function lookupTicket(user) {
  const rpc = await supabase('/rest/v1/rpc/bot_check', {
    method: 'POST',
    body: JSON.stringify({ p_discord_id: user.id })
  });
  if (rpc.ok && rpc.data) return { source: 'id', row: rpc.data.found ? rpc.data : null, canSubmit: rpc.data.can_submit !== false, canClaim: !!rpc.data.can_claim };

  const names = [...new Set([user.globalName, user.username].filter(Boolean))];
  for (const name of names) {
    const query = '/rest/v1/public_tickets?select=discord,ign,skin,weapon,status,submitted_at,eligible_at&discord=eq.' + encodeURIComponent(name) + '&order=submitted_at.desc&limit=1';
    const found = await supabase(query);
    if (found.ok && Array.isArray(found.data) && found.data[0]) {
      const row = found.data[0];
      return {
        source: 'name',
        row,
        canSubmit: row.status !== 'CLAIM_SUBMITTED',
        canClaim: row.status === 'ACTIVE' && Date.now() >= new Date(row.eligible_at)
      };
    }
  }
  if (!rpc.ok && rpc.status !== 404) throw new Error('Ticket lookup failed');
  return { source: rpc.status === 404 ? 'name' : 'id', row: null, canSubmit: true, canClaim: false, lookupReady: rpc.status !== 404 };
}

function checkMessage(user, result) {
  const now = Date.now();
  if (!result.row) {
    const extra = result.lookupReady === false
      ? '\nName matching is in use until the ticket lookup update is installed.'
      : '';
    return `You can submit a ticket.\nNo current VALOTTO ticket was found for ${user.username}.\nEnter here: ${SITE}#enter${extra}`;
  }
  const row = result.row;
  const label = statusLabel(row, now);
  const lines = [
    `Ticket: **${row.skin}** (${row.weapon})`,
    `Riot ID: ${row.ign}`,
    `Status: **${label}**`
  ];
  if (label === 'WAITING PERIOD') {
    lines.push(`Time left: ${waitText(row.eligible_at, now)}`);
    lines.push('You can submit a replacement, but that starts a new 72-hour wait.');
    lines.push('You cannot claim this skin yet.');
  } else if (label === 'CLAIM ELIGIBLE') {
    lines.push('You can claim this skin on the site when it appears in your shop.');
    lines.push('You can also replace it with a new ticket.');
  } else if (label === 'CLAIM SUBMITTED') {
    lines.push('You cannot submit a new ticket while this claim is being reviewed.');
  } else if (label === 'WINNER') {
    lines.push('This ticket already won. You can submit a new ticket.');
  } else if (label === 'REJECTED') {
    lines.push('This claim was rejected. You can submit a new ticket.');
  } else {
    lines.push('You can submit a new ticket.');
  }
  lines.push(`Site: ${SITE}`);
  if (result.source === 'name') lines.push('Matched by Discord name. Sign in on the site with the same Discord account.');
  return lines.join('\n');
}

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(token);
  const body = commands;
  for (const guild of client.guilds.cache.values()) {
    await rest.put(Routes.applicationGuildCommands(client.user.id, guild.id), { body });
  }
}

client.once('ready', async () => {
  console.log(`Online as ${client.user.tag}`);
  try {
    await registerCommands();
    console.log('Slash commands registered.');
  } catch (error) {
    console.error('Could not register slash commands:', error.message);
  }
});

client.on('guildCreate', async guild => {
  try {
    const rest = new REST({ version: '10' }).setToken(token);
    await rest.put(Routes.applicationGuildCommands(client.user.id, guild.id), { body: commands });
  } catch (error) {
    console.error('Could not register commands for new server:', error.message);
  }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;
  try {
    if (interaction.commandName === 'ping') {
      await interaction.reply('valottobot is online.');
      return;
    }
    if (interaction.commandName === 'valotto') {
      await interaction.reply(`VALOTTO: ${SITE}`);
      return;
    }
    if (interaction.commandName === 'rules') {
      await interaction.reply([
        'VALOTTO rules:',
        '1. Pick a skin and submit a ticket. A mandatory 72-hour wait starts.',
        '2. If the skin appears before 72 hours, you cannot claim it. Replace it and a new wait starts.',
        '3. After 72 hours, the ticket stays active until the skin appears or you replace it.',
        '4. When it appears, upload a shop screenshot on the site.',
        '5. An admin approves or rejects the claim.',
        SITE + '#rules'
      ].join('\n'));
      return;
    }
    if (interaction.commandName === 'check') {
      await interaction.deferReply({ ephemeral: true });
      const result = await lookupTicket(interaction.user);
      await interaction.editReply(checkMessage(interaction.user, result));
    }
  } catch (error) {
    const message = 'Could not finish that command. Try again in a moment.';
    if (interaction.deferred || interaction.replied) await interaction.editReply(message);
    else await interaction.reply({ content: message, ephemeral: true });
    console.error(error.message);
  }
});

client.login(token);
