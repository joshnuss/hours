<script lang="ts">
  import { Menu, LogOut, Copy, Check } from '@lucide/svelte';
  import { Button } from './components/ui/button/index.js';
  import Sheet from './Sheet.svelte';
  import Confirm from './Confirm.svelte';
  import { auth } from './passkey';

  type Connection = { id: string; name: string; createdAt: number; redirectUri?: string };
  let { busy, signOut }: { busy: boolean; signOut: () => void } = $props();
  let sheet: Sheet, confirmation: Confirm;
  let devices = $state<Connection[]>(),
    assistants = $state<Connection[]>();
  let endpoint = $state(''),
    message = $state(''),
    copied = $state(false);

  async function show() {
    endpoint = `${location.origin}/mcp`;
    copied = false;
    devices = assistants = undefined;
    message = '';
    sheet.show();
    try {
      const [cli, mcp] = await Promise.all([auth('devices'), auth('assistants')]);
      devices = cli.devices;
      assistants = mcp.assistants;
    } catch (error) {
      message = error instanceof Error ? error.message : 'Could not load connections.';
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(endpoint);
      copied = true;
    } catch {
      message = 'Select the URL and copy it manually.';
    }
  }

  async function revoke(item: Connection) {
    const assistant = !!item.redirectUri;
    if (
      !(await confirmation.ask(
        assistant ? 'Disconnect assistant?' : 'Revoke access?',
        `${item.name} will need your passkey to reconnect.`,
        assistant ? 'Disconnect' : 'Revoke',
      ))
    )
      return;
    message = '';
    try {
      await auth(assistant ? 'disconnect' : 'revoke', { id: item.id });
      if (assistant) assistants = assistants?.filter((a) => a.id !== item.id);
      else devices = devices?.filter((d) => d.id !== item.id);
    } catch (error) {
      message = error instanceof Error ? error.message : 'Could not revoke access.';
    }
  }
</script>

{#snippet connection(item: Connection)}
  <div class="flex items-center justify-between gap-3">
    <div class="min-w-0 wrap-anywhere">
      <strong><bdi>{item.name}</bdi></strong>
      {#if item.redirectUri}<p class="text-sm text-muted-foreground" dir="ltr">
          {item.redirectUri}
        </p>{/if}
      <p class="text-sm text-muted-foreground">
        Connected {new Date(item.createdAt).toLocaleDateString()}
      </p>
    </div>
    <Button variant="outline" class="h-11" onclick={() => revoke(item)}>
      {item.redirectUri ? 'Disconnect' : 'Revoke'}
    </Button>
  </div>
{/snippet}

<Button
  variant="ghost"
  aria-label="Settings"
  aria-haspopup="dialog"
  title="Settings"
  class="size-11 text-muted-foreground"
  onclick={show}
>
  <Menu class="size-5" />
</Button>
<Sheet bind:this={sheet} title="Settings">
  <section class="space-y-2">
    <h3 class="font-semibold">MCP server URL</h3>
    <div class="flex items-center gap-2 rounded-xl border bg-stone-50 p-1.5 pl-3">
      <code class="grow select-all text-sm wrap-anywhere">{endpoint}</code>
      <Button class="h-11" onclick={copy}>
        {#if copied}<Check />Copied{:else}<Copy />Copy{/if}
      </Button>
    </div>
    <p class="text-sm text-muted-foreground">
      Choose Streamable HTTP in your assistant, paste this URL and approve with your passkey.
    </p>
    {#if endpoint && location.hostname === 'localhost'}
      <p class="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
        This URL only works on this computer. For a phone or hosted assistant, use an HTTPS address
        it can reach.
      </p>
    {/if}
  </section>
  {#if message}<p role="alert">{message}</p>{/if}
  {#if assistants && devices}
    <section class="space-y-2 border-t pt-4">
      <h3 class="font-semibold">Assistants</h3>
      {#each assistants as item (item.id)}{@render connection(item)}{:else}
        <p class="text-sm text-muted-foreground">No assistants connected.</p>
      {/each}
    </section>
    <section class="space-y-2 border-t pt-4">
      <h3 class="font-semibold">CLI devices</h3>
      {#each devices as item (item.id)}{@render connection(item)}{:else}
        <p class="text-sm text-muted-foreground">
          No connected devices. Run <code>hours login</code> in your terminal to connect one.
        </p>
      {/each}
    </section>
  {:else if !message}
    <p role="status">Loading connections…</p>
  {/if}
  <div class="border-t pt-4">
    <Button
      variant="outline"
      class="h-11 w-full"
      disabled={busy}
      onclick={() => {
        sheet.close();
        signOut();
      }}
    >
      <LogOut />Sign out
    </Button>
  </div>
</Sheet>
<Confirm bind:this={confirmation} />
