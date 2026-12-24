<script lang="ts">
  import '../app.css';
  import geistLicense from '@fontsource-variable/geist/LICENSE?raw';
  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <title>Hours</title>
</svelte:head>

{@render children()}
<div hidden>{geistLicense}</div>
