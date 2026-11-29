/**
 * Pure helpers for the admin-panel channel and role pickers.
 * The Discord gateway cache is often empty with Guilds intent only, so the bridge loads these over REST
 * (GET /guilds/{id}/channels, /guilds/{id}/roles, /guilds/{id}/threads/active) and we shape them here.
 */
export interface RawChannel { id: string; name?: string | null; type: number; parent_id?: string | null; position?: number | null }
export interface RawRole { id: string; name: string; color: number; managed?: boolean; position: number }
export interface PickerChannel { id: string; name: string; type: number }
export interface PickerRole { id: string; name: string; color: string }

/** Text, announcement, forum, media, and thread channel types (Discord API numbers). */
export const PICKABLE_CHANNEL_TYPES = new Set([0, 5, 10, 11, 12, 15, 16]);

export function roleColor(color: number): string {
  if (!color) return '#99aab5';
  return `#${color.toString(16).padStart(6, '0')}`;
}

export function formatGuildRoles(roles: RawRole[], guildId: string): PickerRole[] {
  return roles
    .filter((r) => r.id !== guildId && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ id: r.id, name: r.name, color: roleColor(r.color) }));
}

/** Merge guild channels with active threads; threads are labelled as "parent / thread". */
export function formatGuildChannels(channels: RawChannel[], threads: RawChannel[] = []): PickerChannel[] {
  const byId = new Map(channels.map((c) => [c.id, c]));
  const out: PickerChannel[] = [];
  const add = (c: RawChannel, isThread = false) => {
    if (!PICKABLE_CHANNEL_TYPES.has(c.type) || !c.id) return;
    const raw = (c.name ?? '').trim();
    if (!raw) return;
    let name = raw;
    if (isThread) {
      const parent = c.parent_id ? byId.get(c.parent_id) : undefined;
      name = parent?.name ? `${parent.name} / ${raw}` : raw;
    }
    out.push({ id: c.id, name, type: c.type });
  };
  const sorted = [...channels].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  for (const c of sorted) add(c, false);
  for (const t of threads) add(t, true);
  const seen = new Set<string>();
  return out.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}
