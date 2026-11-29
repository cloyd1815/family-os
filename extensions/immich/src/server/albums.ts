import { defineRoute } from '@famos/sdk';
import { AlbumListSchema } from '../contract/index.ts';
import { immichManage } from './capabilities.ts';
import { listAlbums } from './client.ts';
import { loadConnection } from './store.ts';

/**
 * The albums Immich offers, for the picker. A bounded read-through a person is waiting for, so it
 * calls Immich from the route (like the weather proxy); it never downloads a photo.
 */
export const getAlbums = defineRoute({
	method: 'get',
	path: '/albums',
	operationId: 'immich.getAlbums',
	summary: 'The albums in Immich, to choose which one feeds the slideshow',
	requires: immichManage.id,
	response: AlbumListSchema,
	async handle(ctx) {
		const conn = await loadConnection(ctx.db);
		if (!conn) return { albums: [], status: 'not_connected' as const };
		const key = ctx.secrets.open(conn.sealed_key);
		if (key === null) return { albums: [], status: 'unavailable' as const };
		try {
			const albums = await listAlbums(ctx.http, conn.base_url, key);
			albums.sort((a, b) => a.name.localeCompare(b.name));
			return { albums, status: 'ok' as const };
		} catch (error) {
			ctx.logger.info({ err: error }, 'immich albums could not be read');
			return { albums: [], status: 'unavailable' as const };
		}
	},
});
