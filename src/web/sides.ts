/** Map sides for a guild (the same ours/allies/enemies the map colours use), shared by the web app and the bot. */
import type { Ctx } from '../services.js';
import type { WorldSnapshot } from '../data/snapshot.js';
import { mapSides, type MapSides } from './mapData.js';

export function guildMapSides(ctx: Pick<Ctx, 'store'>, g: string, snap: WorldSnapshot, ownAlliances: number[], live: { own: number[]; attackers: number[] }, nowSec: number): MapSides {
  const explicit = ctx.store.getWarSides(g, snap.world);
  return mapSides(snap, {
    explicitOurs: explicit.ours, explicitEnemies: explicit.enemies, explicitOwn: ownAlliances, now: nowSec,
    linkedPlayers: ctx.store.linksForGuild(g).filter((l) => l.world === snap.world).map((l) => l.playerId),
    roleAlliances: [...ctx.store.getAllianceRoles(g).keys()], liveOwn: live.own, liveAttackers: live.attackers,
  });
}
