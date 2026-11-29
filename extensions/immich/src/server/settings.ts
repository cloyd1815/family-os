import { type DbExecutor, defineAction, defineRoute } from '@famos/sdk';
import { z } from 'zod';
import {
	DEFAULT_SYNC_MINUTES,
	SelectAlbumInputSchema,
	SetSyncInputSchema,
	type Settings,
	SettingsSchema,
} from '../contract/index.ts';
import { immichManage, settingsChanged } from './capabilities.ts';
import { type ImmichTables, loadSettingsRow, SETTINGS_ID, tables } from './store.ts';
import { scheduleSyncNow } from './sync.ts';

/** The album selection and last-sync status, with defaults when nothing was chosen yet. */
export function toSettings(row: ImmichTables['immich_settings'] | undefined): Settings {
	return {
		album: row?.album_id ? { id: row.album_id, name: row.album_name ?? '' } : null,
		syncMinutes: row?.sync_minutes ?? DEFAULT_SYNC_MINUTES,
		status: (row?.status as Settings['status']) ?? 'idle',
		photoCount: row?.photo_count ?? 0,
		syncedAt: row?.synced_at ?? null,
	};
}

/** Upserts the single settings row, keeping fields not given. */
async function patchSettings(
	db: DbExecutor,
	now: number,
	patch: Partial<Omit<ImmichTables['immich_settings'], 'id'>>,
): Promise<void> {
	const current = await loadSettingsRow(db);
	const next = {
		album_id: current?.album_id ?? null,
		album_name: current?.album_name ?? null,
		sealed_shared_key: current?.sealed_shared_key ?? null,
		sync_minutes: current?.sync_minutes ?? DEFAULT_SYNC_MINUTES,
		status: current?.status ?? 'idle',
		photo_count: current?.photo_count ?? 0,
		synced_at: current?.synced_at ?? null,
		...patch,
		updated_at: now,
	};
	await tables(db)
		.insertInto('immich_settings')
		.values({ id: SETTINGS_ID, ...next })
		.onConflict((oc) => oc.column('id').doUpdateSet(next))
		.execute();
}

export const getSettings = defineRoute({
	method: 'get',
	path: '/settings',
	operationId: 'immich.getSettings',
	summary: 'The chosen album, the sync schedule and how the last sync went',
	requires: immichManage.id,
	response: SettingsSchema,
	async handle(ctx) {
		return toSettings(await loadSettingsRow(ctx.db));
	},
});

/**
 * Chooses which album feeds the slideshow. It forgets any earlier shared link (the new album gets
 * its own), marks the selection `syncing` and asks for a sync now; the job makes the link, reads
 * the album and hands the photo URLs to the ambient slideshow.
 */
export const selectAlbum = defineAction({
	id: 'immich.selectAlbum',
	title: 'Choose the Immich album for the slideshow',
	input: SelectAlbumInputSchema,
	output: SettingsSchema,
	requires: immichManage.id,
	approval: 'never',
	async run(uow, { albumId, albumName }) {
		await patchSettings(uow.db, uow.clock.now(), {
			album_id: albumId,
			album_name: albumName,
			sealed_shared_key: null,
			status: 'syncing',
		});
		await scheduleSyncNow(uow);
		uow.emit(settingsChanged, {});
		return toSettings(await loadSettingsRow(uow.db));
	},
});

/** Stops using an album: its photos are removed from the slideshow on the next sync tick. */
export const clearAlbum = defineAction({
	id: 'immich.clearAlbum',
	title: 'Stop showing an Immich album in the slideshow',
	input: z.object({}),
	output: SettingsSchema,
	requires: immichManage.id,
	approval: 'never',
	async run(uow) {
		await patchSettings(uow.db, uow.clock.now(), {
			album_id: null,
			album_name: null,
			sealed_shared_key: null,
			status: 'idle',
			photo_count: 0,
			synced_at: null,
		});
		await uow.enqueue('immich.clearPhotos', {}, { dedupeKey: 'immich.clearPhotos' });
		uow.emit(settingsChanged, {});
		return toSettings(await loadSettingsRow(uow.db));
	},
});

export const setSync = defineAction({
	id: 'immich.setSync',
	title: 'Set how often the Immich album is synced',
	input: SetSyncInputSchema,
	output: SettingsSchema,
	requires: immichManage.id,
	approval: 'never',
	async run(uow, { minutes }) {
		await patchSettings(uow.db, uow.clock.now(), { sync_minutes: minutes });
		uow.emit(settingsChanged, {});
		return toSettings(await loadSettingsRow(uow.db));
	},
});

/** Asks for a sync of the chosen album now (the button on the settings page). */
export const syncNow = defineAction({
	id: 'immich.syncNow',
	title: 'Sync the Immich album now',
	input: z.object({}),
	output: SettingsSchema,
	requires: immichManage.id,
	approval: 'never',
	async run(uow) {
		const row = await loadSettingsRow(uow.db);
		if (row?.album_id) {
			await patchSettings(uow.db, uow.clock.now(), { status: 'syncing' });
			await scheduleSyncNow(uow);
			uow.emit(settingsChanged, {});
		}
		return toSettings(await loadSettingsRow(uow.db));
	},
});
