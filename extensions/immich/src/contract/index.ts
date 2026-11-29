import { z } from 'zod';

/**
 * Immich contract: the connection to the family's Immich (address and API key), the albums it
 * offers, and which album feeds the idle slideshow. The photos themselves are not stored in
 * FamilyOS: a shared link lets a display load them straight from Immich, so only the album and a
 * list of image URLs cross over (through the ambient extension's `setExternalPhotos`).
 */

const MAX_URL = 2000;

export interface ImmichBaseUrl {
	/** What is stored and requested: no trailing slash, no `/api`. */
	readonly url: string;
	readonly scheme: 'http' | 'https';
	readonly host: string;
	readonly port: number | null;
}

/** The normalized address, or null when it is not an http(s) address without user info or query. */
export function normalizeBaseUrl(raw: string): ImmichBaseUrl | null {
	const text = raw.trim();
	if (!text || text.length > MAX_URL || /[\s?#]/.test(text)) return null;
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	if (url.username || url.password || !url.hostname) return null;
	let path = url.pathname.replace(/\/+$/, '');
	// `/api` at the end is what people copy from Immich's docs; it is not part of the base.
	if (/\/api$/i.test(path)) path = path.slice(0, -4).replace(/\/+$/, '');
	const scheme = url.protocol === 'https:' ? 'https' : 'http';
	return {
		url: `${scheme}://${url.host}${path}`,
		scheme,
		host: url.hostname,
		port: url.port ? Number(url.port) : null,
	};
}

/** An Immich API key, one word as Immich shows it. */
export const ApiKeySchema = z
	.string()
	.trim()
	.min(1)
	.max(512)
	.regex(/^\S+$/, 'An API key has no spaces');

export const AddressSchema = z
	.string()
	.max(MAX_URL)
	.refine((value) => normalizeBaseUrl(value) !== null, {
		message: 'Use an http or https address without a user name, query or fragment',
	});

export const ConnectInputSchema = z.object({ url: AddressSchema, apiKey: ApiKeySchema });
export type ConnectInput = z.infer<typeof ConnectInputSchema>;

/** What the last connection check found; `checking` until the job has answered. */
export const CONNECTION_STATUSES = [
	'checking',
	'ok',
	'key_refused',
	'not_immich',
	'unreachable',
	'blocked_address',
	'timeout',
	'failed',
] as const;
export const ConnectionStatusSchema = z.enum(CONNECTION_STATUSES);
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

/** What testing an address and a key found; nothing is stored. */
export const TestResultSchema = z.object({
	status: ConnectionStatusSchema.exclude(['checking']),
	version: z.string().nullable(),
});
export type TestResult = z.infer<typeof TestResultSchema>;

export const ConnectionAddressSchema = z.object({
	scheme: z.enum(['http', 'https']),
	host: z.string(),
	port: z.number().int().nullable(),
});
export type ConnectionAddress = z.infer<typeof ConnectionAddressSchema>;

/** The connection as the API shows it: never the key. */
export const ConnectionSchema = z.discriminatedUnion('connected', [
	z.object({ connected: z.literal(false) }),
	z.object({
		connected: z.literal(true),
		address: ConnectionAddressSchema,
		status: ConnectionStatusSchema,
		checkedAt: z.number().int().nullable(),
		version: z.string().nullable(),
	}),
]);
export type Connection = z.infer<typeof ConnectionSchema>;

/** One album the family could show. */
export const AlbumSchema = z.object({
	id: z.string().min(1).max(200),
	name: z.string().max(500),
	count: z.number().int().min(0),
});
export type Album = z.infer<typeof AlbumSchema>;

export const AlbumListSchema = z.object({
	albums: z.array(AlbumSchema),
	status: z.enum(['ok', 'not_connected', 'unavailable']),
});
export type AlbumList = z.infer<typeof AlbumListSchema>;

export const MIN_SYNC_MINUTES = 15;
export const MAX_SYNC_MINUTES = 1440;
export const DEFAULT_SYNC_MINUTES = 60;
export const SyncMinutesSchema = z.number().int().min(MIN_SYNC_MINUTES).max(MAX_SYNC_MINUTES);

export const SelectAlbumInputSchema = z.object({
	albumId: z.string().min(1).max(200),
	albumName: z.string().max(500),
});
export type SelectAlbumInput = z.infer<typeof SelectAlbumInputSchema>;

export const SetSyncInputSchema = z.object({ minutes: SyncMinutesSchema });

/** How the last sync of the chosen album went. */
export const SELECTION_STATUSES = ['idle', 'syncing', 'ok', 'album_gone', 'failed'] as const;
export const SelectionStatusSchema = z.enum(SELECTION_STATUSES);
export type SelectionStatus = z.infer<typeof SelectionStatusSchema>;

/** The album selection and how its last sync went, for the settings page. */
export const SettingsSchema = z.object({
	album: z.object({ id: z.string(), name: z.string() }).nullable(),
	syncMinutes: SyncMinutesSchema,
	status: SelectionStatusSchema,
	photoCount: z.number().int().min(0),
	syncedAt: z.number().int().nullable(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const connectionChangedPayload = z.object({});
export const settingsChangedPayload = z.object({});

/** The source id this extension uses when feeding photos to the ambient slideshow. */
export const PHOTO_SOURCE = 'immich';

/** At most this many album photos feed the slideshow (the display itself is capped by ambient). */
export const MAX_ALBUM_PHOTOS = 500;
