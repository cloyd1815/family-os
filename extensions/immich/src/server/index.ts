import { defineExtension } from '@famos/sdk';
import pkg from '../../package.json' with { type: 'json' };
import de from '../messages/de.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import es from '../messages/es.json' with { type: 'json' };
import nl from '../messages/nl.json' with { type: 'json' };
import tr from '../messages/tr.json' with { type: 'json' };
import { getAlbums } from './albums.ts';
import { connectionChanged, immichManage, settingsChanged } from './capabilities.ts';
import {
	check,
	checkJob,
	disconnect,
	getConnection,
	saveConnection,
	testConnection,
} from './connection.ts';
import { clearAlbum, getSettings, selectAlbum, setSync, syncNow } from './settings.ts';
import { migrations } from './store.ts';
import { clearPhotosJob, syncJob } from './sync.ts';

/**
 * Immich extension: shows a chosen Immich album in the idle slideshow. An admin connects with an
 * address and an API key (sealed); FamilyOS reads the album list and makes an Immich shared link,
 * and a background job keeps the album's photo URLs in the ambient slideshow. The photos are never
 * downloaded into FamilyOS: a display loads them from Immich with the shared link, so the family's
 * library stays in Immich. Turning the extension off stops the syncing and the outbound calls.
 */
export default defineExtension({
	manifest: pkg.famos,
	messages: { en, tr, de, es, nl },
	migrations,
	actions: [check, disconnect, selectAlbum, clearAlbum, setSync, syncNow],
	jobs: [checkJob, syncJob, clearPhotosJob],
	routes: [getConnection, saveConnection, testConnection, getAlbums, getSettings],
	events: [connectionChanged, settingsChanged],
	capabilities: [immichManage],
});
