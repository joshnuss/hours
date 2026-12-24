<script lang="ts">
  import { ArrowUpDown, CalendarDays, CalendarRange, Check, Pencil, Plus, X } from '@lucide/svelte';
  import { chatTime as time, type Change, type RecordDay } from './journal';

  type Result = (RecordDay & { conflict?: boolean }) | { days: RecordDay[] };
  type Modification = {
    op: Change['op'];
    activity: string;
    minutes: number;
    oldActivity?: string;
    oldMinutes?: number;
    from?: number;
    to?: number;
  };
  type Metadata = { start?: string; end?: string; modification?: Modification };
  const titles = {
    add: { icon: Plus, label: 'Added' },
    edit: { icon: Pencil, label: 'Edited' },
    move: { icon: ArrowUpDown, label: 'Moved' },
    remove: { icon: X, label: 'Removed' },
    saved: { icon: Check, label: 'Saved' },
  };
  let result = $state.raw<Result | null>();
  let meta = $state.raw<Metadata>();

  export function show(value: Result | null, metadata?: Metadata) {
    result = value ?? null;
    meta = metadata;
  }

  const date = (iso: string) => new Date(`${iso}T12:00:00`);
  const format = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
  const dayLabel = {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  } as const;
  const weekday = new Intl.DateTimeFormat('en-US', { ...dayLabel, year: 'numeric' });
  const rangeDay = new Intl.DateTimeFormat('en-US', dayLabel);
  const change = $derived(meta?.modification);
  const days = $derived(result && 'days' in result ? result.days : result ? [result] : []);
  const start = $derived(meta?.start ?? days[0]?.date);
  const end = $derived(meta?.end ?? days.at(-1)?.date);
  const single = $derived(start && start === end);
  const title = $derived(titles[change?.op ?? 'saved']);
  const Calendar = $derived(single ? CalendarDays : CalendarRange);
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
      <p role="alert">{weekday.format(date(result.date))} changed. Nothing saved.</p>
    {:else}
      <div class="flex flex-wrap items-center justify-between gap-x-2">
        <strong class="flex items-center gap-1.5">
          <title.icon class="size-4" aria-hidden="true" />{title.label}
        </strong>
        <span class="text-xs text-muted-foreground">{weekday.format(date(result.date))}</span>
      </div>
      <table class="w-full text-left">
        {#if change}
          <tbody>
            <tr>
              <td>
                {#if change.op === 'remove'}
                  <del>{change.activity}</del>
                {:else}
                  {#if change.oldActivity && change.oldActivity !== change.activity}
                    <del class="block">{change.oldActivity}</del>
                  {/if}
                  {change.activity}
                  {#if change.op === 'move'}
                    <span class="whitespace-nowrap text-muted-foreground">
                      #{change.from} → #{change.to}
                    </span>
                  {/if}
                {/if}
              </td>
              <td>
                {#if change.op === 'remove'}
                  <del>{time(change.minutes)}</del>
                {:else}
                  {#if change.oldMinutes !== undefined && change.oldMinutes !== change.minutes}
                    <del class="mr-2">{time(change.oldMinutes)}</del>
                  {/if}
                  {change.op === 'add' ? '+' : ''}{time(change.minutes)}
                {/if}
              </td>
            </tr>
          </tbody>
        {/if}
        <tfoot class="font-semibold"><tr><th>Total</th><td>{total}</td></tr></tfoot>
      </table>
    {/if}
  {:else}
    <table class="w-full text-left">
      <caption class="pb-2 text-left text-base font-semibold tracking-tight">
        <span class="flex items-center gap-1.5">
          <Calendar class="size-4 shrink-0" aria-hidden="true" />
          {single
            ? weekday.format(date(start))
            : start && end
              ? format.formatRange(date(start), date(end))
              : 'Hours'}
        </span>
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
              <td>{rangeDay.format(date(day.date))}</td><td>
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
  del {
    color: var(--color-muted-foreground);
  }
  tr:has(del) td {
    vertical-align: bottom;
  }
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
