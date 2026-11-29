import { openDatabase } from '@famos/testing';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { displayImageOrigins } from '../src/http/display-image-origins.ts';
import { contentSecurityPolicy, extraImageSources } from '../src/http/static.ts';

describe('extraImageSources', () => {
	it('keeps whole http(s) origins and drops anything else', () => {
		expect(
			extraImageSources('https://a.example http://b.example:2283 ftp://x javascript:1 https://c/x'),
		).toBe('https://a.example http://b.example:2283');
		expect(extraImageSources(undefined)).toBe('');
	});
});

describe('contentSecurityPolicy', () => {
	it('adds the extra image origins to img-src', () => {
		const csp = contentSecurityPolicy('<head></head>', 'https://immich.example');
		expect(csp).toContain("img-src 'self' data: blob: https://immich.example");
	});
	it('keeps img-src at self when there are none', () => {
		expect(contentSecurityPolicy('<head></head>', '')).toContain("img-src 'self' data: blob:;");
	});
});

describe('displayImageOrigins', () => {
	async function withImmich(baseUrl: string | null) {
		const { db } = openDatabase({ path: ':memory:' });
		if (baseUrl !== null) {
			await sql`create table immich_connection (id text primary key, base_url text not null)`.execute(
				db,
			);
			await sql`insert into immich_connection (id, base_url) values ('main', ${baseUrl})`.execute(
				db,
			);
		}
		return db;
	}

	it('adds the connected Immich origin (no path), without a Docker variable', async () => {
		const db = await withImmich('https://immich.example/photos');
		expect(await displayImageOrigins(db, undefined)).toBe('https://immich.example');
	});

	it('combines the env override with the connected origin, without duplicates', async () => {
		const db = await withImmich('https://immich.example');
		expect(await displayImageOrigins(db, 'https://cdn.example https://immich.example')).toBe(
			'https://cdn.example https://immich.example',
		);
	});

	it('contributes nothing when Immich is not installed (no table)', async () => {
		const db = await withImmich(null);
		expect(await displayImageOrigins(db, undefined)).toBe('');
	});

	it('contributes nothing when Immich is not connected (no row)', async () => {
		const { db } = openDatabase({ path: ':memory:' });
		await sql`create table immich_connection (id text primary key, base_url text not null)`.execute(
			db,
		);
		expect(await displayImageOrigins(db, 'https://cdn.example')).toBe('https://cdn.example');
	});
});
