<script lang="ts">
  import { chatTime as time, type RecordDay } from './journal';

  type Result = (RecordDay & { conflict?: boolean }) | { days: RecordDay[] };
  type Metadata = { start?: string; end?: string; summary?: string };
  let result = $state.raw<Result | null>();
  let meta = $state.raw<Metadata>();

  export function show(value: Result | null, metadata?: Metadata) {
    result = value ?? null;
    meta = metadata;
  }

  const date = (iso: string) => new Date(`${iso}T12:00:00`);
  const format = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
  const days = $derived(result && 'days' in result ? result.days : result ? [result] : []);
  const start = $derived(meta?.start ?? days[0]?.date);
  const end = $derived(meta?.end ?? days.at(-1)?.date);
  const single = $derived(start && start === end);
  const total = $derived(
    days.some((day) => day.invalid)
      ? 'Check times'
      : time(days.reduce((sum, day) => sum + day.total, 0)),
  );
</script>

<main class="bg-background px-3 py-2 text-sm">
  {#if result === undefined}
    <p>Loading hours…</p>
  {:else if !result}
    <p role="alert">Could not load this result. Try again.</p>
  {:else if 'conflict' in result}
    {#if result.conflict}
      <p role="alert">{format.format(date(result.date))} changed. Nothing saved.</p>
    {:else}
      <p class="wrap-anywhere font-medium">{meta?.summary ?? 'Saved'}</p>
      <p class="mt-1 flex flex-wrap justify-between gap-x-2">
        <span class="text-muted-foreground">{format.format(date(result.date))}</span>
        <strong>{total} total</strong>
      </p>
    {/if}
  {:else}
    <table class="w-full text-left">
      <caption class="pb-2 text-left text-base font-semibold tracking-tight">
        {start && end ? format.formatRange(date(start), date(end)) : 'Hours'}
      </caption>
      <thead class="text-xs text-muted-foreground">
        <tr><th>{single ? 'Activity' : 'Date'}</th><th>Time</th></tr>
      </thead>
      <tbody>
        {#if single && days[0]?.invalid}
          <tr><td colspan="2">Check line {days[0].invalid} on desktop.</td></tr>
        {:else if single}
          {#each days[0]?.entries ?? [] as entry}
            <tr><td>{entry.activity}</td><td>{time(entry.minutes)}</td></tr>
          {:else}
            <tr><td colspan="2">No activities logged.</td></tr>
          {/each}
        {:else}
          {#each days as day}
            <tr>
              <td>{format.format(date(day.date))}</td><td>
                {day.invalid ? 'Check times' : time(day.total)}
              </td>
            </tr>
          {:else}
            <tr><td colspan="2">No activities logged.</td></tr>
          {/each}
        {/if}
      </tbody>
      <tfoot class="font-semibold"><tr><th>Total</th><td>{total}</td></tr></tfoot>
    </table>
  {/if}
</main>

<style>
  th,
  td {
    padding-block: 0.375rem;
    overflow-wrap: anywhere;
  }
  th {
    font-weight: 600;
  }
  tr {
    border-bottom: 1px solid var(--color-border);
  }
  tfoot tr {
    border: none;
  }
  tr > :nth-child(2) {
    text-align: right;
    white-space: nowrap;
    padding-left: 0.75rem;
    width: 1%;
  }
</style>
