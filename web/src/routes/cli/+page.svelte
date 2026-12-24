<script lang="ts">
  import { onMount } from 'svelte';
  import { Terminal, Check, Fingerprint } from '@lucide/svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { auth, passkey } from '#lib/passkey.js';

  let id = '';
  let device = $state<{ name: string; code: string }>();
  let approved = $state(false),
    busy = $state(false),
    message = $state('');

  onMount(() => {
    id = new URL(location.href).searchParams.get('device') ?? '';
    auth(`device?id=${encodeURIComponent(id)}`)
      .then((result) => (device = result))
      .catch((error) => (message = error.message));
  });

  async function approve() {
    busy = true;
    message = '';
    try {
      await passkey({ device: id });
      approved = true;
    } catch (error) {
      message = error instanceof Error ? error.message : 'Approval failed.';
    } finally {
      busy = false;
    }
  }
</script>

<main class="panel mx-auto mt-[12vh] w-[min(24rem,92vw)] space-y-5 p-6">
  {#if approved}
    <Check class="size-8 text-primary" />
    <h1 class="text-xl font-semibold">Device approved</h1>
    <p>Return to your terminal to finish signing in. You can close this tab.</p>
  {:else}
    <Terminal class="size-8 text-primary" />
    <h1 class="text-xl font-semibold">Connect the Hours CLI</h1>
    {#if device}
      <p class="wrap-anywhere">
        <strong>{device.name}</strong> wants to read and edit your journal.
      </p>
      <p
        class="rounded-xl bg-blue-50 py-4 text-center text-3xl font-semibold tracking-widest text-primary"
      >
        {device.code}
      </p>
      <p class="text-sm text-muted-foreground">
        Only approve if you ran <code>hours login</code> and this code matches your terminal. Otherwise,
        close this tab.
      </p>
      <Button class="h-11 w-full" disabled={busy} onclick={approve}>
        <Fingerprint />Approve with passkey
      </Button>
    {:else if !message}
      <p role="status">Checking the device…</p>
    {/if}
    {#if message}<p role="alert">{message}</p>{/if}
  {/if}
</main>
