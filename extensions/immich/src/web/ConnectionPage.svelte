<script lang="ts">
	import { Button } from '@famos/ui/button';
	import {
		Card,
		Dialog,
		FieldError,
		fieldAria,
		focusFirstInvalid,
		IconButton,
		Menu,
		type MenuItem,
		Notice,
		Page,
		PageHeader,
		Row,
		Section,
		SidePanel,
	} from '@famos/ui/famos';
	import { Input } from '@famos/ui/input';
	import { Label } from '@famos/ui/label';
	import { Ellipsis, Plus, RefreshCw } from '@lucide/svelte';
	import { onDestroy, onMount } from 'svelte';
	import {
		type Album,
		ApiKeySchema,
		type Connection,
		type ConnectionStatus,
		normalizeBaseUrl,
		type SelectionStatus,
		type Settings,
	} from '../contract/index.js';
	import {
		checkAgain,
		clearAlbum,
		connect,
		disconnect,
		loadAlbums,
		loadConnection,
		loadSettings,
		selectAlbum,
		setSync,
		syncNow,
		testConnection,
	} from './data.js';
	import { useImmich } from './i18n.js';

	/**
	 * Settings → Family → Immich: the address and the API key of the family's Immich, which album
	 * feeds the slideshow and how often it is checked. Managers only; the key is typed once and
	 * never shown again, so changing the connection asks for it again.
	 */
	const { app, t } = useImmich();

	const field =
		'border-input focus-visible:border-ring focus-visible:ring-ring/50 h-11 rounded-md border bg-transparent px-2.5 text-base outline-none focus-visible:ring-3 md:text-sm';
	const SYNC_OPTIONS = [15, 30, 60, 180, 360, 720, 1440] as const;

	let connection = $state<Connection>({ connected: false });
	let settings = $state<Settings | null>(null);
	let loadError = $state(false);

	let panelOpen = $state(false);
	let address = $state('');
	let apiKey = $state('');
	let busy = $state(false);
	let failed = $state(false);
	let showErrors = $state(false);
	let formEl = $state<HTMLFormElement>();
	let testing = $state(false);
	let tested = $state<{
		key: string;
		result: { status: ConnectionStatus; version: string | null };
	} | null>(null);

	let albums = $state<Album[] | null>(null);
	let albumsStatus = $state<'loading' | 'ok' | 'not_connected' | 'unavailable'>('loading');
	let chosenAlbumId = $state('');
	let savingAlbum = $state(false);
	let stopping = $state(false);
	let disconnecting = $state(false);

	const mayConnect = $derived(app.fullSignIn());
	const connected = $derived(connection.connected ? connection : null);
	const working = $derived(connected?.status === 'ok');

	async function load() {
		try {
			connection = await loadConnection();
			settings = await loadSettings();
			loadError = false;
		} catch {
			loadError = true;
		}
	}
	onMount(() => void load());
	let off: (() => void) | undefined;
	onMount(() => {
		off = app.onEvent('immich.', () => void load());
	});
	onDestroy(() => off?.());

	// Read the albums once the connection is working.
	$effect(() => {
		if (working && albums === null && albumsStatus !== 'loading') void refreshAlbums();
		if (working && albums === null && albumsStatus === 'loading' && !loadError)
			void refreshAlbums();
	});

	async function refreshAlbums() {
		albumsStatus = 'loading';
		try {
			const res = await loadAlbums();
			albums = res.albums;
			albumsStatus = res.status;
			if (settings?.album && albums.some((a) => a.id === settings?.album?.id))
				chosenAlbumId = settings.album.id;
		} catch {
			albums = [];
			albumsStatus = 'unavailable';
		}
	}

	function addressText(c: NonNullable<typeof connected>): string {
		const { scheme, host, port } = c.address;
		const shown = host.includes(':') ? `[${host}]` : host;
		return `${scheme}://${shown}${port === null ? '' : `:${port}`}`;
	}

	function startConnect() {
		address = connected ? addressText(connected) : '';
		apiKey = '';
		showErrors = false;
		failed = false;
		tested = null;
		panelOpen = true;
	}

	const errors = $derived({
		...(normalizeBaseUrl(address) ? {} : { address: 'immich:address_error' }),
		...(ApiKeySchema.safeParse(apiKey).success ? {} : { apiKey: 'immich:key_error' }),
	} as Record<string, string>);

	const testKey = $derived(`${address.trim()}|${apiKey.trim()}`);
	const step = $derived(
		tested && tested.key === testKey ? (tested.result.status === 'ok' ? 'save' : 'failed') : 'test',
	);

	async function runTest() {
		testing = true;
		failed = false;
		try {
			const result = await testConnection({ url: address.trim(), apiKey: apiKey.trim() });
			tested = { key: testKey, result };
		} catch {
			tested = null;
			failed = true;
		} finally {
			testing = false;
		}
	}

	async function save() {
		busy = true;
		failed = false;
		try {
			await connect({ url: address.trim(), apiKey: apiKey.trim() });
			app.toast(t('connect_started'));
			apiKey = '';
			panelOpen = false;
			await load();
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		showErrors = true;
		if (Object.keys(errors).length) {
			void focusFirstInvalid(event.currentTarget as HTMLElement);
			return;
		}
		if (step === 'save') await save();
		else await runTest();
	}

	async function recheck() {
		try {
			await checkAgain();
			app.toast(t('check_started'));
			await load();
		} catch {
			app.toast(t('error'));
		}
	}

	async function forget() {
		disconnecting = false;
		try {
			await disconnect();
			app.toast(t('disconnected'));
			albums = null;
			albumsStatus = 'loading';
			await load();
		} catch {
			app.toast(t('error'));
		}
	}

	async function chooseAlbum() {
		const album = albums?.find((a) => a.id === chosenAlbumId);
		if (!album) return;
		savingAlbum = true;
		try {
			settings = await selectAlbum({ albumId: album.id, albumName: album.name });
		} catch {
			app.toast(t('error'));
		} finally {
			savingAlbum = false;
		}
	}

	async function stopAlbum() {
		stopping = false;
		try {
			settings = await clearAlbum();
		} catch {
			app.toast(t('error'));
		}
	}

	async function changeSync(minutes: number) {
		try {
			settings = await setSync(minutes);
		} catch {
			app.toast(t('error'));
		}
	}

	async function checkNow() {
		try {
			settings = await syncNow();
			app.toast(t('check_started'));
		} catch {
			app.toast(t('error'));
		}
	}

	const needsChange = $derived(
		connected?.status === 'key_refused' ||
			connected?.status === 'not_immich' ||
			connected?.status === 'blocked_address',
	);

	const menu = $derived<MenuItem[]>([
		...(working || needsChange
			? [{ id: 'check', label: t('check_again'), onselect: recheck }]
			: []),
		...(needsChange ? [] : [{ id: 'change', label: t('change'), onselect: startConnect }]),
		{
			id: 'disconnect',
			label: t('disconnect'),
			danger: true,
			onselect: () => (disconnecting = true),
		},
	]);

	const when = (ms: number) =>
		new Intl.DateTimeFormat(app.dateLocale(), {
			day: 'numeric',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: app.hourCycle(),
			timeZone: app.timeZone(),
		}).format(ms);

	const STATUS_TEXT = {
		checking: 'status_checking',
		ok: 'status_ok',
		key_refused: 'status_key_refused',
		not_immich: 'status_not_immich',
		unreachable: 'status_unreachable',
		blocked_address: 'status_blocked_address',
		timeout: 'status_timeout',
		failed: 'status_failed',
	} as const satisfies Record<ConnectionStatus, string>;

	const ADVICE_TEXT = {
		checking: 'advice_checking',
		ok: 'advice_ok',
		key_refused: 'advice_key_refused',
		not_immich: 'advice_not_immich',
		unreachable: 'advice_unreachable',
		blocked_address: 'advice_blocked_address',
		timeout: 'advice_timeout',
		failed: 'advice_failed',
	} as const satisfies Record<ConnectionStatus, string>;

	function adviceFor(status: ConnectionStatus, host: string): string {
		if (status === 'unreachable' && host.endsWith('.local')) return t('advice_unreachable_local');
		return t(ADVICE_TEXT[status]);
	}
	const advice = (c: NonNullable<typeof connected>) => adviceFor(c.status, c.address.host);

	function syncLine(s: Settings): string {
		const map = {
			idle: 'sync_status_idle',
			syncing: 'sync_status_syncing',
			ok: 'sync_status_ok',
			album_gone: 'sync_status_album_gone',
			failed: 'sync_status_failed',
		} as const satisfies Record<SelectionStatus, string>;
		return s.status === 'ok' ? t('sync_status_ok', { count: s.photoCount }) : t(map[s.status]);
	}

	const testedSays = $derived.by(() => {
		if (step === 'test' || !tested) return null;
		const { status, version } = tested.result;
		if (status === 'ok')
			return {
				tone: 'info' as const,
				text: t('test_ok', { version: version ? t('test_version', { version }) : '' }),
			};
		const host = normalizeBaseUrl(address)?.host ?? '';
		return {
			tone: 'alert' as const,
			text: `${t(STATUS_TEXT[status])}. ${adviceFor(status, host)}`,
		};
	});
</script>

<Page template="settings">
	<PageHeader title={t('nav_label')} subtitle={t('subtitle')}>
		{#snippet actions()}
			{#if loadError}
				<!-- Nothing to offer until the settings can be read. -->
			{:else if connected}
				{#if needsChange}
					<Button variant="outline" onclick={startConnect}>{t('change')}</Button>
				{:else}
					<Button variant="outline" onclick={recheck}
						><RefreshCw class="size-4" aria-hidden="true" />{t('check_again')}</Button
					>
				{/if}
				<Menu label={t('options')} title={t('nav_label')} cancelLabel={t('cancel')} items={menu}>
					{#snippet trigger({ attrs })}
						<IconButton label={t('options')} variant="outline" {...attrs}
							><Ellipsis class="size-5" /></IconButton
						>
					{/snippet}
				</Menu>
			{:else}
				<Button onclick={startConnect}
					><Plus class="size-4" aria-hidden="true" />{t('connect')}</Button
				>
			{/if}
		{/snippet}
	</PageHeader>

	<div class="grid gap-5">
		{#if loadError}
			<div class="grid gap-2" role="alert">
				<Notice tone="alert">{t('load_failed')}</Notice>
				<div>
					<Button variant="outline" size="sm" onclick={() => void load()}>{t('load_retry')}</Button>
				</div>
			</div>
		{:else if connected}
			<Card rows>
				<Row title={addressText(connected)} meta={t('fact_address')} />
				{#if connected.version}<Row title={connected.version} meta={t('fact_version')} />{/if}
				{#if connected.checkedAt !== null}
					<Row title={when(connected.checkedAt)} meta={t('fact_checked')} />
				{/if}
			</Card>
			<Notice
				tone={connected.status === 'ok' || connected.status === 'checking' ? 'info' : 'alert'}
			>
				<strong
					>{t(STATUS_TEXT[connected.status])}{connected.status === 'checking' ? '' : '.'}</strong
				>
				{advice(connected)}
			</Notice>

			{#if working}
				<Section label={t('album_title')}>
					<p class="text-ink-soft max-w-prose text-sm">{t('album_hint')}</p>
					{#if settings?.album}
						<Card rows>
							<Row title={settings.album.name} meta={t('album_current')} />
						</Card>
						<p class="text-ink-soft text-sm" aria-live="polite">{syncLine(settings)}</p>
						{#if settings.syncedAt !== null}
							<p class="text-ink-soft text-[0.8125rem]">
								{t('last_synced', { when: when(settings.syncedAt) })}
							</p>
						{/if}
						<div class="flex flex-wrap gap-2">
							<Button variant="outline" size="sm" onclick={checkNow}>{t('sync_now')}</Button>
							<Button variant="outline" size="sm" onclick={() => (stopping = true)}
								>{t('stop_album')}</Button
							>
						</div>
					{/if}

					<div class="grid gap-1.5">
						<Label for="immich-album"
							>{settings?.album ? t('change_album') : t('album_label')}</Label
						>
						{#if albumsStatus === 'loading'}
							<p class="text-ink-soft text-sm">{t('album_loading')}</p>
						{:else if albumsStatus === 'unavailable'}
							<Notice tone="alert">{t('albums_unavailable')}</Notice>
							<div>
								<Button variant="outline" size="sm" onclick={refreshAlbums}
									>{t('album_refresh')}</Button
								>
							</div>
						{:else if albums && albums.length === 0}
							<p class="text-ink-soft text-sm">{t('albums_none')}</p>
							<div>
								<Button variant="outline" size="sm" onclick={refreshAlbums}
									>{t('album_refresh')}</Button
								>
							</div>
						{:else if albums}
							<div class="flex flex-wrap items-center gap-2">
								<select id="immich-album" bind:value={chosenAlbumId} class={field}>
									<option value="" disabled>{t('album_choose')}</option>
									{#each albums as album (album.id)}
										<option value={album.id}
											>{album.name} · {t('album_count', { count: album.count })}</option
										>
									{/each}
								</select>
								<Button
									size="sm"
									disabled={savingAlbum ||
										chosenAlbumId === '' ||
										chosenAlbumId === settings?.album?.id}
									onclick={chooseAlbum}>{t('album_choose_button')}</Button
								>
								<IconButton
									label={t('album_refresh')}
									variant="outline"
									size="sm"
									onclick={refreshAlbums}><RefreshCw class="size-4" /></IconButton
								>
							</div>
						{/if}
					</div>
				</Section>

				{#if settings?.album}
					<Section label={t('sync_title')}>
						<p class="text-ink-soft max-w-prose text-sm">{t('sync_hint')}</p>
						<div class="grid max-w-xs gap-1.5">
							<Label for="immich-sync">{t('sync_label')}</Label>
							<select
								id="immich-sync"
								class={field}
								value={String(settings.syncMinutes)}
								onchange={(e) =>
									void changeSync(Number((e.currentTarget as HTMLSelectElement).value))}
							>
								{#each SYNC_OPTIONS as m (m)}
									<option value={String(m)}>{t(`minutes_${m}` as 'minutes_60')}</option>
								{/each}
							</select>
						</div>
					</Section>
				{/if}

				<Notice tone="info">{t('shared_link_note')}</Notice>
			{/if}
		{:else}
			<Card variant="quiet" pad>
				<p class="font-semibold">{t('none')}</p>
				<p class="text-ink-soft mt-1 max-w-prose text-sm">{t('none_hint')}</p>
			</Card>
		{/if}
	</div>
</Page>

<SidePanel
	open={panelOpen}
	title={connected ? t('change_title') : t('connect_title')}
	closeLabel={t('close')}
	cancelLabel={t('cancel')}
	saveLabel={testing
		? t('test_testing')
		: step === 'save'
			? t('connect_save')
			: step === 'failed'
				? t('test_again')
				: t('test_button')}
	saveDisabled={busy || testing || !mayConnect}
	onsave={() => formEl?.requestSubmit()}
	onclose={() => (panelOpen = false)}
	dirty={panelOpen && (apiKey !== '' || address !== (connected ? addressText(connected) : ''))}
	discard={{
		title: t('discard_title'),
		description: t('discard_hint'),
		keep: t('discard_keep'),
		discard: t('discard_confirm'),
	}}
>
	<form
		class="grid gap-5"
		bind:this={formEl}
		onsubmit={submit}
		aria-label={connected ? t('change_title') : t('connect_title')}
	>
		{#if !mayConnect}
			<Notice tone="info">{t('password_needed')}</Notice>
		{/if}
		<div class="grid gap-1.5">
			<Label for="immich-address">{t('field_address')}</Label>
			<Input
				id="immich-address"
				bind:value={address}
				maxlength={2000}
				inputmode="url"
				autocomplete="off"
				autocapitalize="off"
				spellcheck={false}
				placeholder="https://immich.example.net"
				{...fieldAria(showErrors ? errors.address : undefined, 'immich-address')}
			/>
			<FieldError for="immich-address" error={showErrors ? errors.address : undefined} />
			<p class="text-ink-soft text-[0.8125rem]">{t('address_hint')}</p>
		</div>
		<div class="grid gap-1.5">
			<Label for="immich-key">{t('field_key')}</Label>
			<Input
				id="immich-key"
				type="password"
				bind:value={apiKey}
				maxlength={512}
				autocomplete="off"
				autocapitalize="off"
				spellcheck={false}
				{...fieldAria(showErrors ? errors.apiKey : undefined, 'immich-key')}
			/>
			<FieldError for="immich-key" error={showErrors ? errors.apiKey : undefined} />
			<p class="text-ink-soft text-[0.8125rem]">{t('key_hint')}</p>
			{#if connected}<p class="text-ink-soft text-[0.8125rem]">{t('key_change_hint')}</p>{/if}
		</div>
		{#if testedSays}
			<div class="grid gap-2" aria-live="polite">
				<Notice tone={testedSays.tone}>{testedSays.text}</Notice>
				{#if step === 'failed'}
					<Button variant="outline" type="button" disabled={busy || !mayConnect} onclick={save}
						>{t('test_save_anyway')}</Button
					>
				{/if}
			</div>
		{/if}
		{#if failed}<p class="text-attention text-sm font-semibold" role="alert">{t('error')}</p>{/if}
	</form>
</SidePanel>

<Dialog
	open={disconnecting}
	title={t('disconnect_title')}
	description={t('disconnect_hint')}
	onclose={() => (disconnecting = false)}
>
	{#snippet actions()}
		<Button variant="ghost" data-autofocus onclick={() => (disconnecting = false)}
			>{t('cancel')}</Button
		>
		<Button variant="danger" data-armed="true" onclick={forget}>{t('disconnect')}</Button>
	{/snippet}
</Dialog>

<Dialog
	open={stopping}
	title={t('stop_album_title')}
	description={t('stop_album_hint')}
	onclose={() => (stopping = false)}
>
	{#snippet actions()}
		<Button variant="ghost" data-autofocus onclick={() => (stopping = false)}>{t('cancel')}</Button>
		<Button variant="danger" data-armed="true" onclick={stopAlbum}>{t('stop_album')}</Button>
	{/snippet}
</Dialog>
