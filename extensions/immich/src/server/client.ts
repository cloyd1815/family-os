import { type ExternalHttp, isExternalHttpError } from '@famos/sdk';
import type { Album, ConnectionStatus } from '../contract/index.ts';

/**
 * The Immich API, through the guarded HTTP port (JSON only; the photos themselves never pass
 * through FamilyOS — a display loads them from Immich with the shared-link key). Every call sends
 * the API key as `x-api-key` and allows the home network. Targets the current Immich API
 * (`/api/server/ping`, `/api/users/me`, `/api/albums`, `/api/shared-links`, `/api/assets`).
 */

export const CALL_TIMEOUT_MS = 15_000;
export const TEST_TIMEOUT_MS = 20_000;
/** An album's JSON can be large (many assets); allow more than the default 5 MB. */
export const CALL_MAX_BYTES = 16 * 1024 * 1024;

const keyHeaders = (apiKey: string) => ({ 'x-api-key': apiKey, accept: 'application/json' });

/** A reachable-and-checked status; a check never stays `checking`. */
export type CheckStatus = Exclude<ConnectionStatus, 'checking'>;

/** Turns an outbound failure into the connection status that explains it. */
export function statusOfError(error: unknown): CheckStatus {
	if (isExternalHttpError(error)) {
		switch (error.code) {
			case 'bad_url':
			case 'blocked_address':
				return 'blocked_address';
			case 'timeout':
				return 'timeout';
			case 'unreachable':
			case 'redirect_refused':
			case 'too_large':
				return 'unreachable';
			default:
				if (error.code.startsWith('http_')) {
					const code = Number(error.code.slice(5));
					if (code === 401 || code === 403) return 'key_refused';
				}
				return 'failed';
		}
	}
	return 'failed';
}

export interface ServerCheck {
	status: CheckStatus;
	version: string | null;
}

/**
 * Asks Immich who it is. `/api/server/ping` (no key) confirms it is Immich; `/api/users/me` (key)
 * confirms the key; `/api/server/about` (key) reads the version. Each read may take
 * `CALL_TIMEOUT_MS`, or, with `deadlineMs`, all reads share that one deadline.
 */
export async function checkImmich(
	http: ExternalHttp,
	baseUrl: string,
	apiKey: string,
	deadlineMs?: number,
): Promise<ServerCheck> {
	const started = Date.now();
	const request = (path: string, withKey: boolean) => ({
		url: `${baseUrl}${path}`,
		allowLocal: true,
		headers: withKey ? keyHeaders(apiKey) : { accept: 'application/json' },
		timeoutMs:
			deadlineMs === undefined ? CALL_TIMEOUT_MS : Math.max(1, deadlineMs - (Date.now() - started)),
		maxBytes: CALL_MAX_BYTES,
	});
	try {
		const ping = await http.get(request('/api/server/ping', false));
		if (ping.status !== 200) return { status: 'not_immich', version: null };
		if (!/"res"\s*:\s*"pong"/.test(ping.text)) return { status: 'not_immich', version: null };
		const me = await http.get(request('/api/users/me', true));
		if (me.status !== 200) return { status: 'key_refused', version: null };
		let version: string | null = null;
		try {
			const about = await http.get(request('/api/server/about', true));
			if (about.status === 200) version = /"version"\s*:\s*"([^"]+)"/.exec(about.text)?.[1] ?? null;
		} catch {
			// The version is a nicety; a connection without it is still fine.
		}
		return { status: 'ok', version };
	} catch (error) {
		return { status: statusOfError(error), version: null };
	}
}

/** A GET through the guard, returning the body text (empty for the unused 304 case). */
async function getText(http: ExternalHttp, url: string, apiKey: string): Promise<string> {
	const res = await http.get({
		url,
		allowLocal: true,
		headers: keyHeaders(apiKey),
		timeoutMs: CALL_TIMEOUT_MS,
		maxBytes: CALL_MAX_BYTES,
	});
	return res.status === 200 ? res.text : '';
}

/** The family's albums, for the picker. */
export async function listAlbums(
	http: ExternalHttp,
	baseUrl: string,
	apiKey: string,
): Promise<Album[]> {
	const text = await getText(http, `${baseUrl}/api/albums`, apiKey);
	const parsed = text ? JSON.parse(text) : [];
	if (!Array.isArray(parsed)) return [];
	return parsed
		.map((album: Record<string, unknown>) => ({
			id: String(album.id ?? ''),
			name: String(album.albumName ?? ''),
			count: Number(album.assetCount ?? 0) || 0,
		}))
		.filter((album) => album.id !== '');
}

/** The image asset ids of an album, or `'gone'` when the album no longer exists. */
export async function albumImageIds(
	http: ExternalHttp,
	baseUrl: string,
	apiKey: string,
	albumId: string,
): Promise<string[] | 'gone'> {
	let text: string;
	try {
		text = await getText(http, `${baseUrl}/api/albums/${encodeURIComponent(albumId)}`, apiKey);
	} catch (error) {
		if (isExternalHttpError(error) && (error.code === 'http_400' || error.code === 'http_404'))
			return 'gone';
		throw error;
	}
	const album = (text ? JSON.parse(text) : {}) as { assets?: Array<Record<string, unknown>> };
	const assets = Array.isArray(album.assets) ? album.assets : [];
	return assets
		.filter((asset) => (asset.type ?? asset.assetType) === 'IMAGE')
		.map((asset) => String(asset.id ?? ''))
		.filter((id) => id !== '');
}

/**
 * The shared-link key for the album: an existing album link if there is one, otherwise a new one.
 * A shared link lets a display load the album's photos with no API key. Creating it is a POST, so
 * this runs from a job only.
 */
export async function ensureSharedLinkKey(
	http: ExternalHttp,
	baseUrl: string,
	apiKey: string,
	albumId: string,
): Promise<string> {
	try {
		const text = await getText(http, `${baseUrl}/api/shared-links`, apiKey);
		const links = text ? JSON.parse(text) : [];
		if (Array.isArray(links)) {
			const found = links.find(
				(link: Record<string, unknown>) =>
					link.type === 'ALBUM' &&
					((link.album as Record<string, unknown> | undefined)?.id === albumId ||
						link.albumId === albumId) &&
					typeof link.key === 'string',
			);
			if (found) return String(found.key);
		}
	} catch {
		// Could not read existing links; fall through and make a new one.
	}
	const created = await http.post({
		url: `${baseUrl}/api/shared-links`,
		allowLocal: true,
		headers: keyHeaders(apiKey),
		json: { type: 'ALBUM', albumId, allowDownload: true, allowUpload: false, showMetadata: true },
		timeoutMs: CALL_TIMEOUT_MS,
	});
	const link = JSON.parse(created.text) as { key?: unknown };
	if (typeof link.key !== 'string' || link.key === '')
		throw new Error('Immich did not return a shared-link key');
	return link.key;
}

/** The URL a display loads for one album photo, through the shared link (no API key). */
export function thumbnailUrl(baseUrl: string, assetId: string, sharedKey: string): string {
	return `${baseUrl}/api/assets/${encodeURIComponent(assetId)}/thumbnail?size=preview&key=${encodeURIComponent(sharedKey)}`;
}
