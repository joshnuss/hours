<script lang="ts">
  import type { Snippet } from 'svelte';
  import { X } from '@lucide/svelte';
  import { Button } from './components/ui/button/index.js';

  let { title, children, onclose }: { title: string; children: Snippet; onclose?: () => void } = $props();
  const id = $props.id();
  let dialog: HTMLDialogElement;
  export function show() {
    dialog.showModal();
  }
  export function close() {
    dialog.close();
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby={id}
  {onclose}
  closedby="any"
  class="mx-auto mt-auto mb-0 max-h-[90dvh] w-full max-w-none space-y-4 overflow-y-auto overscroll-contain rounded-t-3xl bg-background px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-foreground shadow-xl backdrop:bg-black/35 sm:m-auto sm:max-w-md sm:rounded-2xl sm:px-6"
>
  <div class="flex items-center justify-between gap-3">
    <h2 id={id}>{title}</h2>
    <Button variant="ghost" size="icon" aria-label="Close" class="-mr-2 size-11 text-muted-foreground" onclick={close}><X /></Button>
  </div>
  {@render children()}
</dialog>

<style>
  :global(html:has(dialog[open])) { overflow: hidden; }
  @media (prefers-reduced-motion: no-preference) {
    dialog[open] { animation: enter 160ms ease-out; }
    @keyframes enter { from { opacity: 0; transform: translateY(1.5rem); } }
  }
</style>
