/**
 * Registers slash commands. Uses DEV_GUILD_ID for instant per-guild registration, else global (can take up to ~1h to
 * appear). When registering globally it also clears old per-guild copies in every server the bot is in, so nothing
 * shows twice. Then makes sure the Activity app (ACTIVITY_CLIENT_ID) has its Entry Point "launch" command.
 */
import { REST, Routes } from 'discord.js';
import { config } from './config.js';
import { commandJson } from './bot/commands.js';
import { ENTRY_POINT, clearActivityGuildCommands, ensureEntryPoint } from './web/entryPoint.js';

if (!config.discordToken || !config.clientId) {
  console.error('DISCORD_TOKEN and CLIENT_ID are required to register commands.');
  process.exit(1);
}
const rest = new REST().setToken(config.discordToken);
// Same app for bot and Activity: a bulk overwrite must carry the Entry Point too (Discord keeps only what is sent).
const sameApp = !config.devGuildId && config.clientId === config.activityClientId;
const body = sameApp ? [...commandJson(), ENTRY_POINT] : commandJson();
const route = config.devGuildId ? Routes.applicationGuildCommands(config.clientId, config.devGuildId) : Routes.applicationCommands(config.clientId);
const res = (await rest.put(route, { body })) as unknown[];
console.log(`Registered ${res.length} commands ${config.devGuildId ? `to guild ${config.devGuildId}` : 'globally'}.`);

if (!config.devGuildId) {
  // Leftovers from an earlier DEV_GUILD_ID registration would show every command twice: remove them.
  try {
    const guilds = (await rest.get(Routes.userGuilds(), { query: new URLSearchParams({ limit: '200' }) })) as { id: string; name: string }[];
    for (const g of guilds) {
      try {
        const old = (await rest.get(Routes.applicationGuildCommands(config.clientId, g.id))) as unknown[];
        if (!old.length) continue;
        await rest.put(Routes.applicationGuildCommands(config.clientId, g.id), { body: [] });
        console.log(`Removed ${old.length} old server-only commands from ${g.name} (${g.id}).`);
      } catch (e) {
        console.warn(`Could not check server-only commands in ${g.name} (${g.id}): ${(e as Error).message}`);
      }
    }
    try { for (const line of await clearActivityGuildCommands(guilds)) console.log(line); }
    catch (e) { console.warn(`Could not clean Activity app server-only commands: ${(e as Error).message}`); }
    console.log(`Checked ${guilds.length} server(s) for old server-only commands.`);
  } catch (e) {
    console.warn(`Could not list servers to clean old server-only commands: ${(e as Error).message}`);
  }
}

try {
  console.log((await ensureEntryPoint()).message);
} catch (e) {
  console.error(`Entry Point command NOT registered: ${(e as Error).message}`);
  process.exitCode = 1;
}
