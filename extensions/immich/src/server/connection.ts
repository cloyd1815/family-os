import {
	assertFullSignIn,
	defineAction,
	defineJob,
	defineRoute,
	FamosError,
	type UnitOfWork,
} from '@famos/sdk';
import { z } from 'zod';
import {
	ConnectInputSchema,
	type Connection,
	ConnectionSchema,
	normalizeBaseUrl,
	TestResultSchema,
} from '../contract/index.ts';
import { connectionChanged, immichManage } from './capabilities.ts';
import { checkImmich, TEST_TIMEOUT_MS } from './client.ts';
import {
	CONNECTION_ID,
	type ImmichTables,
	loadConnection,
	loadSettingsRow,
	tables,
} from './store.ts';

/**
 * The connection to the family's Immich. An admin enters the address and an API key; the key is
 * sealed. FamilyOS reads the album list with it and makes the shared link; it never downloads the
 * photos (a display loads those from Immich directly).
 */

type Row = ImmichTables['immich_connection'];

/** Longer than the check job can run (two attempts of at most 40 s each). */
const STUCK_AFTER_MS = 2 * 60_000;

/** The connection as the API shows it. Never the key. */
export function toConnection(row: Row | undefined): Connection {
	const base = row && normalizeBaseUrl(row.base_url);
	if (!row || !base) return { connected: false };
	return {
		connected: true,
		address: { scheme: base.scheme, host: base.host, port: base.port },
		status: row.status,
		checkedAt: row.checked_at,
		version: row.server_version,
	};
}

const CheckPayload = z.object({ stamp: z.number().int() });

function askForCheck(uow: UnitOfWork, stamp: number) {
	return uow.enqueue('immich.check', { stamp }, { dedupeKey: `immich.check:${stamp}` });
}

export const checkJob = defineJob({
	name: 'immich.check',
	payload: CheckPayload,
	timeoutMs: 40_000,
	maxAttempts: 2,
	async handle(ctx, { stamp }) {
		const row = await loadConnection(ctx.db);
		// Changed or removed since this check was asked for: a newer check has been asked for, or none.
		if (!row || row.updated_at !== stamp) return;
		const key = ctx.secrets.open(row.sealed_key);
		const result =
			key === null
				? { status: 'failed' as const, version: null }
				: await checkImmich(ctx.http, row.base_url, key);
		const done = await tables(ctx.db)
			.updateTable('immich_connection')
			.set({
				status: result.status,
				checked_at: ctx.clock.now(),
				server_version: result.version,
			})
			.where('id', '=', CONNECTION_ID)
			.where('updated_at', '=', stamp)
			.executeTakeFirst();
		// Only the status: the address and the key stay out of the logs.
		ctx.logger.info({ status: result.status }, 'immich checked');
		if (Number(done.numUpdatedRows) > 0) {
			await ctx.events.emit(connectionChanged, {});
			// Now that Immich answers, sync the chosen album (covers choosing one before this check).
			if (result.status === 'ok') {
				const settings = await loadSettingsRow(ctx.db);
				if (settings?.album_id)
					await ctx.enqueue('immich.sync', {}, { dedupeKey: 'immich.syncNow' });
			}
		}
	},
});

/**
 * Saves the address and the key. Setting a secret is a route, not an action: an action's input is
 * kept for drafts and its answer for replays, and the key must be in neither. It records itself in
 * the audit log (who, never the key) and needs a person at a password sign-in.
 */
export const saveConnection = defineRoute({
	method: 'put',
	path: '/connection',
	operationId: 'immich.saveConnection',
	summary: 'Connect to Immich, or change the connection',
	requires: immichManage.id,
	body: ConnectInputSchema,
	response: ConnectionSchema,
	async handle(ctx, { body, actor }) {
		assertFullSignIn(actor);
		const base = normalizeBaseUrl(body.url);
		if (!base) throw new FamosError('bad_request', 'The address is not an http or https address');
		const db = tables(ctx.db);
		const current = await loadConnection(ctx.db);
		// Strictly after the last change, so every change has a stamp of its own.
		const now = Math.max(ctx.clock.now(), (current?.updated_at ?? 0) + 1);
		const fresh = {
			base_url: base.url,
			sealed_key: ctx.secrets.seal(body.apiKey),
			status: 'checking' as const,
			checked_at: null,
			server_version: null,
			updated_at: now,
		};
		await db
			.insertInto('immich_connection')
			.values({ id: CONNECTION_ID, ...fresh, created_at: now })
			.onConflict((conflict) => conflict.column('id').doUpdateSet(fresh))
			.execute();
		await ctx.audit.record(actor, 'immich.saveConnection', CONNECTION_ID);
		await ctx.enqueue('immich.check', { stamp: now }, { dedupeKey: `immich.check:${now}` });
		await ctx.events.emit(connectionChanged, {});
		return toConnection(await loadConnection(ctx.db));
	},
});

export const check = defineAction({
	id: 'immich.check',
	title: 'Check the connection to Immich again',
	input: z.object({}),
	output: ConnectionSchema,
	requires: immichManage.id,
	approval: 'never',
	async run(uow) {
		const current = await loadConnection(uow.db);
		if (!current) throw new FamosError('not_found', 'Immich is not connected');
		// Already being checked: asking again would only check twice. A check that never answered
		// (the server stopped while it ran) must not keep the button from working, though.
		if (current.status === 'checking' && uow.clock.now() - current.updated_at < STUCK_AFTER_MS)
			return toConnection(current);
		const now = Math.max(uow.clock.now(), current.updated_at + 1);
		await tables(uow.db)
			.updateTable('immich_connection')
			.set({ status: 'checking', updated_at: now })
			.where('id', '=', CONNECTION_ID)
			.execute();
		await askForCheck(uow, now);
		uow.emit(connectionChanged, {});
		return toConnection(await loadConnection(uow.db));
	},
});

export const disconnect = defineAction({
	id: 'immich.disconnect',
	title: 'Disconnect from Immich and forget the key',
	input: z.object({}),
	output: z.object({ ok: z.literal(true) }),
	requires: immichManage.id,
	approval: 'never',
	async run(uow) {
		await tables(uow.db).deleteFrom('immich_connection').execute();
		// The album's photos should stop showing once Immich is gone.
		await uow.enqueue('immich.clearPhotos', {}, { dedupeKey: 'immich.clearPhotos' });
		uow.emit(connectionChanged, {});
		return { ok: true as const };
	},
});

export const getConnection = defineRoute({
	method: 'get',
	path: '/connection',
	operationId: 'immich.getConnection',
	summary: 'The connection to Immich (never the key)',
	requires: immichManage.id,
	response: ConnectionSchema,
	async handle(ctx) {
		return toConnection(await loadConnection(ctx.db));
	},
});

/**
 * Tries an address and a key before they are saved, so the form can say what is wrong while the
 * person is still typing. Nothing is stored and the key is neither kept nor logged. It reaches
 * addresses on the home network, so it asks for the same password sign-in as saving does.
 */
export const testConnection = defineRoute({
	method: 'post',
	path: '/connection/test',
	operationId: 'immich.testConnection',
	summary: 'Try an address and an API key without saving them',
	requires: immichManage.id,
	body: ConnectInputSchema,
	response: TestResultSchema,
	async handle(ctx, { body, actor }) {
		assertFullSignIn(actor);
		const base = normalizeBaseUrl(body.url);
		if (!base) throw new FamosError('bad_request', 'The address is not an http or https address');
		const result = await checkImmich(ctx.http, base.url, body.apiKey, TEST_TIMEOUT_MS);
		ctx.logger.info({ status: result.status }, 'immich tested');
		return result;
	},
});
