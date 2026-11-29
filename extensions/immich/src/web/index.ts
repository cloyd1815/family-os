import { defineWebExtension } from '@famos/ui/slots';
import { Image } from '@lucide/svelte';
import pkg from '../../package.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };

const SETTINGS_PATH = '/settings/immich';

/**
 * Immich UI: the connection and the album that feeds the slideshow, in Settings → Family. Managers
 * only. The photos themselves are shown by the ambient extension's slideshow; this page only
 * chooses what it shows.
 */
export default defineWebExtension({
	manifest: pkg.famos,
	messages: en,
	labelKey: 'immich:feature_name',
	descriptionKey: 'immich:feature_description',
	nav: [
		{
			id: 'immich.connection',
			path: SETTINGS_PATH,
			labelKey: 'immich:nav_label',
			icon: Image,
			placement: 'more',
			group: 'settings',
			section: 'family',
			// After Photos and weather (order 35) and Home Assistant (order 40).
			order: 45,
			requires: 'immich.manage',
		},
	],
	pages: [
		{
			id: 'immich.settings',
			requires: 'immich.manage',
			path: SETTINGS_PATH,
			component: () => import('./ConnectionPage.svelte'),
		},
	],
});
