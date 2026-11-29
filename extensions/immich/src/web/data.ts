import { unwrap } from '@famos/api-client';
import type { AlbumList, Connection, Settings, TestResult } from '../contract/index.js';
import { api } from './api.js';

/** Immich API calls, all through the generated client. */
export const loadConnection = async (): Promise<Connection> =>
	unwrap(await api.GET('/api/v1/immich/connection'));

/** Connects, or changes the connection; the key goes to the server once and is not kept here. */
export async function connect(input: { url: string; apiKey: string }): Promise<void> {
	unwrap(await api.PUT('/api/v1/immich/connection', { body: input }));
}

/** Tries an address and a key without saving them. */
export const testConnection = async (input: { url: string; apiKey: string }): Promise<TestResult> =>
	unwrap(await api.POST('/api/v1/immich/connection/test', { body: input }));

export async function checkAgain(): Promise<void> {
	unwrap(await api.POST('/api/v1/actions/immich.check', { body: {} }));
}

export async function disconnect(): Promise<void> {
	unwrap(await api.POST('/api/v1/actions/immich.disconnect', { body: {} }));
}

export const loadAlbums = async (): Promise<AlbumList> =>
	unwrap(await api.GET('/api/v1/immich/albums'));

export const loadSettings = async (): Promise<Settings> =>
	unwrap(await api.GET('/api/v1/immich/settings'));

type Result = { data?: unknown; error?: unknown; response: Response };

/** Runs an action that is always applied (managers only; no approval) and returns its output. */
async function act<T>(request: Promise<Result>): Promise<T> {
	const result = unwrap(await request) as { status: string; output?: T };
	if (result.status !== 'applied') throw new Error('The change was not applied');
	return result.output as T;
}

export const selectAlbum = (input: { albumId: string; albumName: string }) =>
	act<Settings>(api.POST('/api/v1/actions/immich.selectAlbum', { body: input }));

export const clearAlbum = () =>
	act<Settings>(api.POST('/api/v1/actions/immich.clearAlbum', { body: {} }));

export const setSync = (minutes: number) =>
	act<Settings>(api.POST('/api/v1/actions/immich.setSync', { body: { minutes } }));

export const syncNow = () =>
	act<Settings>(api.POST('/api/v1/actions/immich.syncNow', { body: {} }));
