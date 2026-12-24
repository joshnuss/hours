<script lang="ts">
  import { Laptop } from '@lucide/svelte';
  import { Button } from './components/ui/button/index.js';
  import Sheet from './Sheet.svelte';
  import Confirm from './Confirm.svelte';
  import { auth } from './passkey';

  type Device = { id: string; name: string; createdAt: number };
  let sheet: Sheet, confirmation: Confirm;
  let devices = $state<Device[]>(),
    message = $state('');

  async function show() {
    devices = undefined;
    message = '';
    sheet.show();
    try {
      devices = (await auth('devices')).devices;
    } catch (error) {
      message = error instanceof Error ? error.message : 'Could not load devices.';
    }
  }

  async function revoke(device: Device) {
    if (
      !(await confirmation.ask(
        'Revoke access?',
        `${device.name} will need your passkey to sign in again.`,
        'Revoke',
      ))
    )
      return;
    message = '';
    try {
      await auth('revoke', { id: device.id });
      devices = devices?.filter((item) => item.id !== device.id);
    } catch (error) {
      message = error instanceof Error ? error.message : 'Could not revoke access.';
    }
  }
</script>

<Button
  variant="ghost"
  aria-label="Connected devices"
  title="Connected devices"
  class="size-11 text-muted-foreground"
  onclick={show}
>
  <Laptop />
</Button>
<Sheet bind:this={sheet} title="Connected devices">
  {#if message}<p role="alert">{message}</p>{/if}
  {#if devices}
    {#each devices as device (device.id)}
      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0 wrap-anywhere">
          <strong>{device.name}</strong>
          <p class="text-sm text-muted-foreground">
            Connected {new Date(device.createdAt).toLocaleString()}
          </p>
        </div>
        <Button variant="outline" class="h-11" onclick={() => revoke(device)}>Revoke</Button>
      </div>
    {:else}
      <p class="text-muted-foreground">
        No connected devices. Run <code>hours login</code> in your terminal to connect one.
      </p>
    {/each}
  {:else if !message}
    <p role="status">Loading devices…</p>
  {/if}
</Sheet>
<Confirm bind:this={confirmation} />
