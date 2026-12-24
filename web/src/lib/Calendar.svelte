<script lang="ts">
  import { iso, time, type Day } from './journal';
  let { days, anchor, today, open }: {
    days: Day[];
    anchor: Date;
    today: string;
    open: (date: Date) => void;
  } = $props();
  const weekly = $derived(days.length === 7);
  const peak = $derived(Math.max(1, ...days.map((day) => day.total)));
</script>

<div
  id="days"
  class="grid grid-cols-7 gap-y-2 px-1 pb-4 text-center sm:px-4 {weekly ? 'week' : 'month'}"
>
  {#each ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as name}
    <span class="eyebrow text-xs">{name}</span>
  {/each}
  {#each days as day, i}
    {const selected = $derived(day.date === iso(anchor))}
    {const logged = $derived(day.entries.length > 0)}
    {const duration = $derived(day.invalid ? 'Error' : time(day.total, true))}
    <button
      class="flex flex-col items-center gap-1 rounded-xl py-2 text-xs hover:bg-muted min-[375px]:text-[13px] sm:text-sm {selected
        ? 'bg-blue-100 text-primary font-semibold inset-ring inset-ring-blue-300 hover:bg-blue-100'
        : logged
          ? 'font-semibold text-[#486282] dark:text-[#c6d9f3]'
          : 'font-medium text-muted-foreground'}"
      style:grid-column-start={i === 0 ? ((day.local.getDay() + 6) % 7) + 1 : undefined}
      aria-label="{day.local.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      })}, {duration}"
      aria-current={day.date === today ? 'date' : undefined}
      aria-pressed={selected}
      onclick={() => !selected && open(day.local)}
    >
      <span class="text-base {day.date > today && !selected ? 'font-normal text-muted-foreground' : ''}">
        {day.local.getDate()}
      </span>
      {#if weekly}
        <span class="my-2 flex h-24 w-2/5 items-end overflow-hidden rounded-md bg-stone-100 sm:h-36">
          <span
            class="w-full rounded-md {selected ? 'bg-primary' : 'bg-[#788eaa]'}"
            style:height="{(day.total / peak) * 100}%"
          ></span>
        </span>
      {/if}
      {weekly || day.invalid || logged ? duration : '–'}
      {#if !weekly}
        <span aria-hidden="true" class="h-1 w-4/5 max-w-14 rounded-full bg-stone-100">
          <span
            class="block h-full rounded-full {selected ? 'bg-primary' : 'bg-[#788eaa] dark:bg-[#94b3db]'}"
            style:width="{(day.total / peak) * 100}%"
          ></span>
        </span>
      {/if}
    </button>
  {/each}
</div>
