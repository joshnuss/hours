<script lang="ts">
  import { onMount } from 'svelte';
  import { WebAuthnAbortService } from '@simplewebauthn/browser';
  import { LogOut, Fingerprint } from '@lucide/svelte';
  import Dashboard from '#lib/Dashboard.svelte';
  import * as journal from '#lib/api.js';
  import Settings from '#lib/Settings.svelte';
  import { auth, passkey } from '#lib/passkey.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  let registered = $state<boolean>(),
    embedded = $state(false),
    prompting = $state(false),
    setupCode = $state(''),
    busy = $state(false),
    message = $state('');
  let dashboard: Dashboard;
  onMount(() => {
    embedded = window.self !== window.top;
    sessionStorage.removeItem('hoursToken');
    checkSession();
  });

  function checkSession() {
    return dashboard.run(async () => {
      const status = await auth('status');
      registered = status.registered;
      if (status.signedIn) await dashboard.openJournal();
    });
  }

  function signIn() {
    return dashboard.run(async () => {
      await passkey(registered ? {} : { setupCode: setupCode.trim() }, (waiting) => {
        prompting = waiting;
      });
      registered = true;
      setupCode = '';
      await dashboard.openJournal();
    });
  }
</script>

<Dashboard bind:this={dashboard} {journal} bind:busy bind:message>
  {#snippet account()}
    <Settings />
    <Button
      variant="ghost"
      aria-label="Sign out"
      class="h-11 text-muted-foreground"
      disabled={busy}
      onclick={() => dashboard.signOut(() => auth('logout', {}))}
    >
      <LogOut /><span class="hidden min-[375px]:inline">Sign out</span>
    </Button>
  {/snippet}
  {#snippet login()}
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
  {/snippet}
</Dashboard>
