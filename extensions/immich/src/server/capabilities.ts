import { defineCapability, defineEvent } from '@famos/sdk';
import { connectionChangedPayload, settingsChangedPayload } from '../contract/index.ts';

/** Connecting Immich and choosing the album: the API key is a credential of the whole library. */
export const immichManage = defineCapability({
	id: 'immich.manage',
	label: 'immich:cap_manage',
	level: 'manage',
});

/** The connection was made, changed, checked or removed (the settings page reloads). */
export const connectionChanged = defineEvent(
	'immich.connection.changed',
	connectionChangedPayload,
	{ audience: 'immich.manage' },
);

/** The album, the sync schedule or the last sync changed (the settings page reloads). */
export const settingsChanged = defineEvent('immich.settings.changed', settingsChangedPayload, {
	audience: 'immich.manage',
});
