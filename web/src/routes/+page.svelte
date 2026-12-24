<script lang="ts">
  import { onMount } from 'svelte';
  import { WebAuthnAbortService } from '@simplewebauthn/browser';
  import { Clock3, ChevronLeft, ChevronRight, Copy, LogOut, Fingerprint } from '@lucide/svelte';
  import Settings from '#lib/Settings.svelte';
  import { auth, passkey } from '#lib/passkey.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import Daily from '#lib/Daily.svelte';
  import Calendar from '#lib/Calendar.svelte';
  import Sheet from '#lib/Sheet.svelte';
  import Confirm from '#lib/Confirm.svelte';
  import {
    advance,
    datesFor,
    iso,
    parseDay,
    spreadsheet,
    time,
    title,
    type Day,
    type RecordDay,
    type Period,
  } from '#lib/journal.js';
  import { read, write, subscribe, SessionExpired } from '#lib/api.js';

  const periods = ['day', 'week', 'month'] as const;
  const labels = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
  let registered = $state<boolean>(),
    embedded = $state(false),
    prompting = $state(false),
    setupCode = $state(''),
    signedIn = $state(false),
    busy = $state(false),
    live = $state(false),
    dirty = $state(false);
  let records = $state.raw<Record<string, RecordDay>>({}),
    anchor = $state(new Date()),
    period = $state<Period>('day');
  let message = $state(''),
    copyStatus = $state(''),
    fallback = $state('');
  let dialog = $state<Sheet>();
  let confirmation = $state<Confirm>();
  function range(option: Period) {
    return datesFor(anchor, option).map((date) => parseDay(date, records[iso(date)]));
  }
  const ranges = $derived({ day: range('day'), week: range('week'), month: range('month') });
  const days = $derived(ranges[period]);
  const selectedDay = $derived(ranges.day[0]);
  const invalid = $derived(days.some((d) => d.invalid));
  function total(items: Day[]) {
    return items.some((d) => d.invalid)
      ? 'Check times'
      : time(items.reduce((sum, d) => sum + d.total, 0));
  }
  let operation: Promise<void> | undefined;

  onMount(() => {
    embedded = window.self !== window.top;
    sessionStorage.removeItem('hoursToken');
    checkSession();
  });

  function checkSession() {
    return run(async () => {
      const status = await auth('status');
      registered = status.registered;
      if (status.signedIn) await openJournal();
    });
  }

  async function openJournal() {
    records = await read(anchor);
    signedIn = true;
  }

  function signIn() {
    return run(async () => {
      await passkey(registered ? {} : { setupCode: setupCode.trim() }, (waiting) => {
        prompting = waiting;
      });
      registered = true;
      setupCode = '';
      await openJournal();
    });
  }

  function expired() {
    document
      .querySelectorAll('dialog[open]')
      .forEach((dialog) => (dialog as HTMLDialogElement).close());
    signedIn = live = false;
    message = 'Sign in again to continue.';
  }

  $effect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    subscribe(
      controller.signal,
      async () => {
        // A save or navigation can start while the background request is in flight.
        // Re-read the new selection instead of applying an older snapshot.
        while (!controller.signal.aborted) {
          const before = operation;
          await before;
          if (controller.signal.aborted) return;
          const latest = await read(anchor);
          if (before !== operation) continue;
          if (!controller.signal.aborted) records = latest;
          return;
        }
      },
      (connected) => (live = connected),
      () => {
        if (!controller.signal.aborted) expired();
      },
    );
    return () => controller.abort();
  });

  async function run(action: () => Promise<void>) {
    busy = true;
    message = '';
    try {
      await action();
    } catch (error) {
      if (error instanceof SessionExpired) expired();
      message = error instanceof Error ? error.message : 'Could not reach Hours.';
    } finally {
      busy = false;
    }
  }

  async function load(date: Date, next: Period = period) {
    if (busy || (dirty && !(await confirmation?.discard()))) return;
    operation = run(async () => {
      const result = await read(date);
      dirty = false;
      anchor = new Date(date);
      period = next;
      records = result;
    });
  }
  async function save(markdown: string) {
    if (busy) return false;
    let saved = false;
    operation = run(async () => {
      const result = await write(selectedDay, markdown);
      records = { ...records, [selectedDay.date]: result.data };
      if (result.conflict)
        message = 'Another device saved changes. Review the updated rows before retrying.';
      else saved = true;
    });
    await operation;
    return saved;
  }
  async function signOut() {
    if (dirty && !(await confirmation?.discard())) return;
    await run(async () => {
      await auth('logout', {});
      signedIn = dirty = live = false;
      message = fallback = '';
      records = {};
      anchor = new Date();
      period = 'day';
    });
  }
  async function copy() {
    const text = spreadsheet(days);
    if (!text) {
      copyStatus = 'No activities to copy.';
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      copyStatus = 'Copied to clipboard.';
    } catch {
      fallback = text;
      copyStatus = 'Select and copy the text below.';
    }
  }
</script>

<div class="mx-auto max-w-3xl px-4 pb-12 sm:px-8">
  <header class="mb-5 flex items-center justify-between border-b py-4">
    <h1 class="flex items-center gap-2 text-2xl font-bold tracking-tight">
      <Clock3 class="size-8 rounded-full bg-primary p-1 text-primary-foreground" />Hours
    </h1>
    {#if signedIn}
      <div class="flex items-center gap-1 sm:gap-3">
        <span role="status" class="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span class="size-2 rounded-full {live ? 'bg-emerald-600' : 'bg-gray-400'}"></span>{live
            ? 'Live'
            : 'Connecting…'}
        </span>
        <Settings />
        <Button
          variant="ghost"
          aria-label="Sign out"
          class="h-11 text-muted-foreground"
          disabled={busy}
          onclick={signOut}
        >
          <LogOut /><span class="hidden min-[375px]:inline">Sign out</span>
        </Button>
      </div>
    {/if}
  </header>
  {#if !signedIn}
    <form
      id="login"
      class="panel mx-auto mt-[12vh] max-w-sm space-y-5 p-6"
      onsubmit={(event) => {
        event.preventDefault();
        if (busy || embedded) return;
        if (registered === undefined) checkSession();
        else signIn();
      }}
    >
      <Fingerprint class="size-10 text-primary" />
      <h2>{registered === false ? 'Set up Hours' : 'Sign in to Hours'}</h2>
      {#if embedded}
        <p class="text-sm text-muted-foreground">
          Open Hours in its own tab so your browser can show the passkey prompt.
        </p>
        <Button
          href={location.origin}
          target="_blank"
          rel="noopener noreferrer"
          class="h-11 w-full"
        >
          Open Hours in a new tab
        </Button>
      {:else if registered === false}
        <p class="eyebrow font-normal">
          Enter your server’s one-time setup code to create a passkey for this journal.
        </p>
        {#if location.hostname === 'localhost'}
          <p class="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
            A localhost passkey only works on localhost. To use Hours across devices, open your
            permanent HTTPS address before creating the passkey.
          </p>
        {/if}
        <label>
          Setup code<Input
            type="password"
            disabled={busy}
            required
            autocomplete="off"
            class="h-11"
            bind:value={setupCode}
          />
        </label>
      {:else if registered}
        <p class="eyebrow font-normal">
          Use your fingerprint, face, or device PIN to unlock your journal.
        </p>
      {/if}
      {#if message}<p role="alert">{message}</p>{/if}
      {#if prompting}
        <div role="status" class="space-y-1 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
          <p class="font-semibold">Waiting for your device…</p>
          <p>
            Confirm the passkey prompt. If it doesn’t appear, cancel and open Hours directly in
            Safari or Chrome.
          </p>
        </div>
        <Button
          variant="outline"
          class="h-11 w-full"
          onclick={() => WebAuthnAbortService.cancelCeremony()}
        >
          Cancel
        </Button>
      {:else if !embedded}
        <Button type="submit" disabled={busy} class="h-11 w-full">
          {busy
            ? registered === false
              ? 'Checking setup…'
              : 'Opening Hours…'
            : registered === undefined
              ? 'Try again'
              : registered
                ? 'Sign in with passkey'
                : 'Create passkey'}
        </Button>
      {/if}
    </form>
  {/if}
  {#if signedIn || dirty}
    <main hidden={!signedIn} inert={busy} aria-busy={busy} class="space-y-4">
      <div
        role="group"
        aria-label="Time period"
        class="grid grid-cols-3 rounded-xl bg-stone-200/80 p-1"
      >
        {#each periods as option}
          <Button
            variant="ghost"
            value={option}
            aria-label={labels[option]}
            aria-describedby="{option}-total"
            aria-pressed={period === option}
            class="h-14 flex-col gap-0.5 px-1 font-semibold text-muted-foreground aria-pressed:border-blue-300 aria-pressed:bg-blue-50 aria-pressed:text-primary aria-pressed:shadow-sm"
            onclick={() => load(anchor, option)}
          >
            {labels[option]}
            <span id="{option}-total" class="text-[13px] leading-4 font-medium">
              {total(ranges[option])}
            </span>
          </Button>
        {/each}
      </div>
      <nav class="flex items-center gap-1.5">
        <h2 class="mr-auto leading-tight" id="range">{title(days, period)}</h2>
        <Button variant="outline" class="h-10" onclick={() => load(new Date())}>Today</Button>
        <Button
          variant="outline"
          size="icon"
          class="size-10"
          aria-label="Previous {period}"
          onclick={() => load(advance(anchor, period, -1))}
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="outline"
          size="icon"
          class="size-10"
          id="next"
          aria-label="Next {period}"
          onclick={() => load(advance(anchor, period, 1))}
        >
          <ChevronRight />
        </Button>
      </nav>
      <section class="panel">
        <div class="flex items-center justify-between p-4 sm:p-5">
          <div>
            <span class="eyebrow capitalize">
              {period} <span class="lowercase">total</span>
            </span><strong id="total" class="mt-0.5 block text-3xl font-semibold tracking-tight">
              {total(days)}
            </strong>
          </div>
          <Button
            variant="outline"
            id="export"
            class="h-10"
            disabled={invalid}
            onclick={() => {
              copyStatus = fallback = '';
              dialog?.show();
            }}
          >
            <Copy />Export
          </Button>
        </div>
        {#if period !== 'day'}<Calendar {days} {anchor} open={(date) => load(date)} />{/if}
      </section>
      {#if message}<p role="alert">{message}</p>{/if}
      {#if period !== 'day'}
        <h2 class="flex items-baseline justify-between gap-2 pt-2" aria-live="polite">
          {title(ranges.day, 'day')}
          <span class="text-base text-primary">{total(ranges.day)}</span>
        </h2>
      {/if}
      {#key anchor}<Daily day={selectedDay} {save} bind:dirty />{/key}
    </main>
    <Confirm bind:this={confirmation} />
    <Sheet bind:this={dialog} title="Export to Google Sheets">
      <p class="text-muted-foreground">
        Copy the activities for {title(days, period)}, then paste them into your sheet.
      </p>
      <Button id="copyPeriod" class="h-11 w-full" onclick={copy}><Copy />Copy {period}</Button>
      {#if copyStatus}<p role="status">{copyStatus}</p>{/if}
      {#if fallback}<textarea
          class="w-full rounded-lg border p-2"
          aria-label="Spreadsheet data"
          readonly
          value={fallback}></textarea>{/if}
    </Sheet>
  {/if}
</div>
