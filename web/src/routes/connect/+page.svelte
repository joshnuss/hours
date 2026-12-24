<script lang="ts">
  import { onMount } from 'svelte';
  import { Plug, Fingerprint } from '@lucide/svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { auth, passkey } from '#lib/passkey.js';

  let assistant = '';
  let client = $state<{ name: string; redirectUri: string }>();
  let busy = $state(false),
    message = $state('');

  onMount(() => {
    assistant = new URL(location.href).searchParams.get('request') ?? '';
    auth(`assistant?id=${encodeURIComponent(assistant)}`)
      .then((result) => (client = result))
      .catch((error) => (message = error.message));
  });

  async function decide(approve: boolean) {
    busy = true;
    message = '';
    try {
      const { redirect } = approve
        ? await passkey({ assistant })
        : await auth('deny', { assistant });
      location.replace(redirect);
    } catch (error) {
      message = error instanceof Error ? error.message : 'Could not finish connecting.';
      busy = false;
    }
  }
</script>

<svelte:head><meta name="referrer" content="no-referrer" /></svelte:head>
<main class="panel mx-auto my-[8vh] w-[min(26rem,92vw)] space-y-5 p-6">
  <Plug class="size-8 text-primary" />
  <h1 class="text-xl font-semibold">Connect an assistant to Hours?</h1>
  {#if client}
    <p class="wrap-anywhere">
      <strong><bdi>{client.name}</bdi></strong> wants to read and edit your entire journal, including
      future entries.
    </p>
    <div class="space-y-1 rounded-xl bg-stone-100 p-3">
      <p class="eyebrow">Callback URL</p>
      <code class="block text-sm wrap-anywhere" dir="ltr">{client.redirectUri}</code>
    </div>
    <p class="text-sm text-muted-foreground">
      The assistant supplies its own name. Only approve if you started this connection and trust the
      callback URL.
    </p>
    <div class="grid gap-2">
      <Button class="h-11" disabled={busy} onclick={() => decide(true)}>
        <Fingerprint />Approve with passkey
      </Button>
      <Button variant="outline" class="h-11" disabled={busy} onclick={() => decide(false)}>
        Deny
      </Button>
    </div>
  {:else if !message}
    <p role="status">Checking the request…</p>
  {/if}
  {#if message}<p role="alert">{message}</p>{/if}
</main>
