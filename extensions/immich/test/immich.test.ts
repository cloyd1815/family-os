import { ExternalHttpError } from '@famos/sdk';
import { openDatabase, runMigrations } from '@famos/testing';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { normalizeBaseUrl } from '../src/contract/index.ts';
import { statusOfError, thumbnailUrl } from '../src/server/client.ts';
import { migrations } from '../src/server/store.ts';

describe('normalizeBaseUrl', () => {
	it('keeps a plain https address', () => {
		expect(normalizeBaseUrl('https://immich.example')?.url).toBe('https://immich.example');
	});
	it('drops a trailing slash and a trailing /api', () => {
		expect(normalizeBaseUrl('https://immich.example/')?.url).toBe('https://immich.example');
		expect(normalizeBaseUrl('https://immich.example/api')?.url).toBe('https://immich.example');
	});
	it('keeps a port and a reverse-proxy path', () => {
		const base = normalizeBaseUrl('http://192.168.1.20:2283/photos');
		expect(base?.url).toBe('http://192.168.1.20:2283/photos');
		expect(base?.host).toBe('192.168.1.20');
		expect(base?.port).toBe(2283);
	});
	it('refuses what is not an http(s) base', () => {
		for (const bad of ['', 'not a url', 'ftp://x', 'https://u:p@x', 'https://x?y=1', 'https://x#a'])
			expect(normalizeBaseUrl(bad)).toBeNull();
	});
});

describe('statusOfError', () => {
	it('maps outbound failures to a connection status', () => {
		expect(statusOfError(new ExternalHttpError('timeout'))).toBe('timeout');
		expect(statusOfError(new ExternalHttpError('blocked_address'))).toBe('blocked_address');
		expect(statusOfError(new ExternalHttpError('unreachable'))).toBe('unreachable');
		expect(statusOfError(new ExternalHttpError('http_401'))).toBe('key_refused');
		expect(statusOfError(new ExternalHttpError('http_403'))).toBe('key_refused');
		expect(statusOfError(new ExternalHttpError('http_500'))).toBe('failed');
		expect(statusOfError(new Error('other'))).toBe('failed');
	});
});

describe('thumbnailUrl', () => {
	it('builds a shared-link preview URL a display can load', () => {
		expect(thumbnailUrl('https://immich.example', 'asset-1', 'shared-key')).toBe(
			'https://immich.example/api/assets/asset-1/thumbnail?size=preview&key=shared-key',
		);
	});
});

describe('migrations', () => {
	it('creates the connection and settings tables', async () => {
		const { db } = openDatabase({ path: ':memory:' });
		await runMigrations(db, [{ scope: 'immich', migrations }]);
		const names = (
			await sql<{ name: string }>`select name from sqlite_master
				where type = 'table' and name like 'immich\_%' escape '\\' order by name`.execute(db)
		).rows.map((r) => r.name);
		expect(names).toEqual(['immich_connection', 'immich_settings']);
	});
});
