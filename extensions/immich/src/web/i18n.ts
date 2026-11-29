import { type AppContext, namespaced, useApp } from '@famos/ui/app';
import type en from '../messages/en.json';

export type ImmichT = ReturnType<typeof namespaced<typeof en>>;

/** The Immich translator: keys are typed by the English catalog. */
export function useImmich(): { app: AppContext; t: ImmichT } {
	const app = useApp();
	return { app, t: namespaced<typeof en>(app, 'immich') };
}
