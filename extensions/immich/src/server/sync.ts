import { defineJob, type JobContext, systemActor, type UnitOfWork } from '@famos/sdk';
import { z } from 'zod';
import {
	DEFAULT_SYNC_MINUTES,
	MAX_ALBUM_PHOTOS,
	PHOTO_SOURCE,
	type SelectionStatus,
} from '../contract/index.ts';
import { settingsChanged } from './capabilities.ts';
import { albumImageIds, ensureSharedLinkKey, thumbnailUrl } from './client.ts';
import { loadConnection, loadSettingsRow, SETTINGS_ID, tables } from './store.ts';

/** Retry the album soon when Immich is not connected yet, rather than wait a whole cycle. */
const RETRY_MINUTES = 5;

/** Asks for a sync of the album as soon as the worker is free (once, however often it is asked). */
export async function scheduleSyncNow(uow: UnitOfWork): Promise<void> {
	await uow.enqueue('immich.sync', {}, { dedupeKey: 'immich.syncNow' });
}

/**
 * Plans the next cycle. Slots are fixed windows of the chosen length, so however many syncs happen
 * in one window only one follow-up exists, and the follow-up's slot differs from the running job's
 * so its own re-enqueue is never deduped away.
 */
async function scheduleNextCycle(ctx: JobContext, minutes: number): Promise<void> {
	const windowMs = Math.max(1, minutes) * 60_000;
	const slot = Math.floor(ctx.clock.now() / windowMs) + 1;
	await ctx.enqueue(
		'immich.sync',
		{},
		{ runAt: slot * windowMs, dedupeKey: `immich.sync:${minutes}:${slot}` },
	);
}

/** Hands the current photo URLs to the ambient slideshow (an empty list removes the source). */
async function pushPhotos(ctx: JobContext, urls: string[]): Promise<void> {
	await ctx.actions.invoke(
		'ambient.setExternalPhotos',
		{ source: PHOTO_SOURCE, urls },
		systemActor('immich'),
	);
}

async function finish(ctx: JobContext, status: SelectionStatus, photoCount: number): Promise<void> {
	const now = ctx.clock.now();
	await tables(ctx.db)
		.updateTable('immich_settings')
		.set({ status, photo_count: photoCount, synced_at: now, updated_at: now })
		.where('id', '=', SETTINGS_ID)
		.execute();
	await ctx.events.emit(settingsChanged, {});
}

/**
 * Syncs the chosen album: makes the shared link if needed, reads the album's image ids, builds the
 * URLs a display loads from Immich and hands them to the slideshow. It reschedules itself on the
 * chosen interval; selecting an album or pressing Sync now asks for one right away.
 */
export const syncJob = defineJob({
	name: 'immich.sync',
	payload: z.object({}),
	timeoutMs: 60_000,
	maxAttempts: 3,
	lane: 'long',
	async handle(ctx) {
		const conn = await loadConnection(ctx.db);
		const row = await loadSettingsRow(ctx.db);
		const minutes = row?.sync_minutes ?? DEFAULT_SYNC_MINUTES;
		const connected = conn?.status === 'ok';
		try {
			if (!row?.album_id) return;
			if (!conn || !connected) return;
			const apiKey = ctx.secrets.open(conn.sealed_key);
			if (apiKey === null) {
				await finish(ctx, 'failed', row.photo_count);
				return;
			}
			let sharedKey = row.sealed_shared_key ? ctx.secrets.open(row.sealed_shared_key) : null;
			if (!sharedKey) {
				sharedKey = await ensureSharedLinkKey(ctx.http, conn.base_url, apiKey, row.album_id);
				await tables(ctx.db)
					.updateTable('immich_settings')
					.set({ sealed_shared_key: ctx.secrets.seal(sharedKey) })
					.where('id', '=', SETTINGS_ID)
					.execute();
			}
			const ids = await albumImageIds(ctx.http, conn.base_url, apiKey, row.album_id);
			if (ids === 'gone') {
				await pushPhotos(ctx, []);
				await finish(ctx, 'album_gone', 0);
				return;
			}
			const urls = ids
				.slice(0, MAX_ALBUM_PHOTOS)
				.map((id) => thumbnailUrl(conn.base_url, id, sharedKey as string));
			await pushPhotos(ctx, urls);
			await finish(ctx, 'ok', urls.length);
		} catch (error) {
			ctx.logger.warn({ err: error }, 'immich sync failed');
			await finish(ctx, 'failed', row?.photo_count ?? 0);
		} finally {
			// Keep the cycle alive while an album is chosen; retry sooner if not connected yet.
			if (row?.album_id) await scheduleNextCycle(ctx, connected ? minutes : RETRY_MINUTES);
		}
	},
});

/** Takes the album's photos out of the slideshow (on disconnect or when the album is cleared). */
export const clearPhotosJob = defineJob({
	name: 'immich.clearPhotos',
	payload: z.object({}),
	timeoutMs: 20_000,
	maxAttempts: 5,
	async handle(ctx) {
		try {
			await pushPhotos(ctx, []);
		} catch (error) {
			// Ambient may be off or uninstalled; there is then nothing to clear.
			ctx.logger.info({ err: error }, 'immich could not clear slideshow photos');
		}
	},
});
