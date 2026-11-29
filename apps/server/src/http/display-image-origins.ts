import type { DbExecutor } from '@famos/sdk';
import { extraImageSources } from './static.ts';

/**
 * Origins a family display may load images from beyond FamilyOS itself: a server the family runs
 * whose photos a display shows directly. Today that is the Immich extension — the origin of the
 * address it is connected to, from which its shared-link photos load. Composed with
 * `FAMOS_EXTRA_IMG_SRC` (which still works and takes precedence as an override), so no Docker
 * variable is needed once Immich is connected.
 *
 * It is read on each full page load, so connecting or changing Immich takes effect on the next
 * load without a restart. The Immich table may not exist (the extension is not installed), which
 * simply contributes nothing. The result is a validated, space-separated origin string.
 */
export async function displayImageOrigins(
	db: DbExecutor,
	envRaw = process.env.FAMOS_EXTRA_IMG_SRC,
): Promise<string> {
	const origins = new Set<string>();
	for (const origin of extraImageSources(envRaw).split(' ').filter(Boolean)) origins.add(origin);
	const immich = await immichOrigin(db);
	if (immich) origins.add(immich);
	return [...origins].join(' ');
}

/** The origin (scheme://host[:port], no path) of the connected Immich, or null. */
async function immichOrigin(db: DbExecutor): Promise<string | null> {
	try {
		const row = await db
			.withTables<{ immich_connection: { base_url: string } }>()
			.selectFrom('immich_connection')
			.select('base_url')
			.executeTakeFirst();
		if (!row?.base_url) return null;
		const origin = new URL(row.base_url).origin;
		// Validate the shape the same way the env list is validated before it reaches the policy.
		return extraImageSources(origin) === origin ? origin : null;
	} catch {
		// The Immich extension is not installed, so its table does not exist: nothing to add.
		return null;
	}
}
