import type { DbExecutor, Migrations } from '@famos/sdk';
import { sql } from 'kysely';
import type { ConnectionStatus, SelectionStatus } from '../contract/index.ts';

/** Storage for the Immich connection and album selection (tables prefixed `immich_`). */
export type ImmichTables = {
	/** At most one row (`id = 'main'`): the family has one Immich. */
	immich_connection: {
		id: string;
		/** Normalized address, without a trailing slash or `/api`. Not a secret. */
		base_url: string;
		/** The API key, sealed: opened to read albums and to make the shared link. */
		sealed_key: string;
		status: ConnectionStatus;
		checked_at: number | null;
		/** Immich's own version, from the check. */
		server_version: string | null;
		created_at: number;
		/** Moves on every change; a check only writes if it has not moved since it started. */
		updated_at: number;
	};
	/** At most one row (`id = 'main'`): which album feeds the slideshow and how its sync went. */
	immich_settings: {
		id: string;
		/** The chosen album, or null when none is chosen. */
		album_id: string | null;
		album_name: string | null;
		/**
		 * The Immich shared-link key for the album, sealed. A display loads photos with it and no
		 * API key; null until the sync job makes the link.
		 */
		sealed_shared_key: string | null;
		/** How often the album is synced, in minutes. */
		sync_minutes: number;
		status: SelectionStatus;
		/** How many photos the last sync fed the slideshow. */
		photo_count: number;
		synced_at: number | null;
		updated_at: number;
	};
};

export const CONNECTION_ID = 'main';
export const SETTINGS_ID = 'main';

export const migrations: Migrations = {
	'0001_init': {
		async up(db) {
			await db.schema
				.createTable('immich_connection')
				.addColumn('id', 'text', (c) => c.primaryKey().check(sql`id = 'main'`))
				.addColumn('base_url', 'text', (c) => c.notNull())
				.addColumn('sealed_key', 'text', (c) => c.notNull())
				// No CHECK on the status: a released migration never changes, and a new status would
				// otherwise need the table rebuilt. The code only ever writes a known one.
				.addColumn('status', 'text', (c) => c.notNull())
				.addColumn('checked_at', 'integer')
				.addColumn('server_version', 'text')
				.addColumn('created_at', 'integer', (c) => c.notNull())
				.addColumn('updated_at', 'integer', (c) => c.notNull())
				.modifyEnd(sql`strict`)
				.execute();
			await db.schema
				.createTable('immich_settings')
				.addColumn('id', 'text', (c) => c.primaryKey().check(sql`id = 'main'`))
				.addColumn('album_id', 'text')
				.addColumn('album_name', 'text')
				.addColumn('sealed_shared_key', 'text')
				.addColumn('sync_minutes', 'integer', (c) => c.notNull().defaultTo(60))
				.addColumn('status', 'text', (c) => c.notNull().defaultTo('idle'))
				.addColumn('photo_count', 'integer', (c) => c.notNull().defaultTo(0))
				.addColumn('synced_at', 'integer')
				.addColumn('updated_at', 'integer', (c) => c.notNull())
				.modifyEnd(sql`strict`)
				.execute();
		},
	},
};

export const tables = (db: DbExecutor) => db.withTables<ImmichTables>();

export const loadConnection = (db: DbExecutor) =>
	tables(db).selectFrom('immich_connection').selectAll().executeTakeFirst();

export const loadSettingsRow = (db: DbExecutor) =>
	tables(db).selectFrom('immich_settings').selectAll().executeTakeFirst();
