<script lang="ts">
  import Icon from '@iconify/svelte';
  import reorder from '@iconify-icons/mdi/swap-vertical';
  import { ArrowDown, ArrowUp, Trash2, GripVertical, Check } from '@lucide/svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import Confirm from './Confirm.svelte';
  import { minutes, time, type Change, type Day, type Entry } from './journal';

  let {
    day,
    save,
    dirty = $bindable(false),
  }: { day: Day; save: (change: Change) => Promise<boolean>; dirty: boolean } = $props();
  let activity = $state(''),
    duration = $state(''),
    reordering = $state(false),
    error = $state('');
  let editing = $state<{ entry: Entry; revision: number }>();
  let input = $state<HTMLInputElement | null>(null);
  let confirmation: Confirm;
  const stale = $derived(editing && editing.revision !== day.revision);
  $effect(() => {
    dirty = !!(activity || duration);
  });

  function reset() {
    activity = duration = error = '';
    editing = undefined;
  }
  async function edit(entry: Entry) {
    if (editing?.entry.id === entry.id) {
      input?.focus();
      return;
    }
    const revision = day.revision;
    if (dirty && !(await confirmation.discard())) return;
    editing = { entry, revision };
    activity = entry.activity;
    duration = entry.duration;
    error = '';
    input?.focus();
  }
  async function submit(event: SubmitEvent | MouseEvent) {
    event.preventDefault();
    const value = duration.trim().replace(/h\s+(?=\d)/, 'h');
    if (!activity.trim() || !Number.isFinite(minutes(value))) {
      error = 'Enter an activity and a time like 1h 30m, 45m or 1.5.';
      return;
    }
    if (stale) return;
    const fields = { activity: activity.trim(), duration: value };
    const saved = await save(
      editing ? { op: 'edit', id: editing.entry.id, ...fields } : { op: 'add', ...fields },
    );
    if (saved) reset();
  }
  async function remove(entry: Entry) {
    const revision = day.revision;
    if (!(await confirmation.ask('Remove activity?', `Remove “${entry.activity}” (${time(entry.minutes)}) from this day?`, 'Remove'))) return;
    if (revision !== day.revision) {
      error = 'This day changed. Review the latest activities before removing one.';
      return;
    }
    save({ op: 'remove', id: entry.id });
  }

  let drag = $state<{ from: number; to: number; offset: number; height: number }>();
  let cancelDrag: (() => void) | undefined;

  // Only cancel for a different revision, not an unrelated calendar refresh.
  const revision = $derived(day.revision);
  $effect(() => {
    revision;
    return () => cancelDrag?.();
  });

  function startDrag(event: PointerEvent, from: number) {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    const handle = event.currentTarget as HTMLElement;
    const body = handle.closest('tbody')!;
    const rows = Array.from(body.rows, (row) => row.getBoundingClientRect());
    const original = day.revision;
    const start = event.pageY;
    const height = rows[from].height;
    let y = event.clientY;
    let frame = 0;
    handle.setPointerCapture(event.pointerId);
    drag = { from, to: from, offset: 0, height };

    function preview() {
      if (!drag) return;
      const offset = y + window.scrollY - start;
      const pointer = event.clientY + offset;
      drag.offset = offset;
      const target = rows.findIndex((row) => pointer < row.bottom);
      drag.to = target < 0 ? rows.length - 1 : target;
      const speed = y < 48 ? -10 : y > window.innerHeight - 48 ? 10 : 0;
      if (speed && Math.abs(offset) > 3) {
        window.scrollBy(0, speed);
        frame = requestAnimationFrame(preview);
      }
    }
    function finish(up?: PointerEvent) {
      cancelAnimationFrame(frame);
      handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = null;
      window.removeEventListener('keydown', escape);
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      const to = drag?.to;
      drag = undefined;
      cancelDrag = undefined;
      if (!up || to === undefined || from === to || original !== day.revision) return;
      const bounds = body.getBoundingClientRect();
      if (
        up.clientX >= bounds.left &&
        up.clientX <= bounds.right &&
        up.clientY >= bounds.top &&
        up.clientY <= bounds.bottom
      )
        save({ op: 'move', id: day.entries[from].id, to });
    }
    function escape(key: KeyboardEvent) {
      if (key.key === 'Escape') finish();
    }
    window.addEventListener('keydown', escape);
    cancelDrag = () => finish();
    handle.onlostpointercapture = cancelDrag;
    handle.onpointermove = (e) => {
      if (e.pointerId !== event.pointerId) return;
      y = e.clientY;
      cancelAnimationFrame(frame);
      preview();
    };
    handle.onpointerup = (e) => {
      if (e.pointerId !== event.pointerId) return;
      cancelAnimationFrame(frame);
      y = e.clientY;
      preview();
      finish(e);
    };
  }

  function shift(i: number) {
    if (!drag) return 0;
    if (i === drag.from) return drag.offset;
    if (i > drag.from && i <= drag.to) return -drag.height;
    if (i < drag.from && i >= drag.to) return drag.height;
    return 0;
  }
</script>

<Confirm bind:this={confirmation} />
{#if day.invalid}
  <p role="alert">Check line {day.invalid} on desktop and sync the corrected file.</p>
{/if}
{#if !reordering && (!day.invalid || dirty)}
  <form id="edit" onsubmit={submit} oninput={() => (error = '')} class="space-y-2.5">
    <div class="grid grid-cols-[minmax(0,1fr)_minmax(5.3rem,23%)_auto] items-end gap-2">
      <label>
        Activity<Input
          id="activity"
          bind:ref={input}
          bind:value={activity}
          required
          placeholder="What did you do?"
          class="h-11 bg-background"
        />
      </label>
      <label>
        Time<Input
          id="duration"
          bind:value={duration}
          required
          placeholder="Hours"
          class="h-11 bg-background"
          autocapitalize="off"
        />
      </label>
      <!-- Sandboxed MCP hosts can block form submission before the submit event fires. -->
      <Button type="submit" onclick={submit} id="save" disabled={!!stale || !!day.invalid} class="h-11 px-4">
        {editing ? 'Save' : 'Add'}
      </Button>
    </div>
    <div id="presets" class="flex flex-wrap gap-1.5">
      {#each ['15m', '30m', '1h', '2h'] as preset}
        <Button
          variant="outline"
          class="h-10 flex-1 bg-transparent sm:flex-none sm:px-5"
          onclick={() => {
            duration = preset;
            error = '';
          }}
        >
          {preset}
        </Button>
      {/each}
      {#if editing || dirty}<Button id="cancel" variant="ghost" class="ml-auto h-10" onclick={reset}>
          Cancel
        </Button>{/if}
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if stale}
      <p role="alert">
        Another device changed this day. Your draft is still above. Review the latest rows before
        choosing where to apply it.
      </p>
      <Button variant="outline" onclick={() => (editing = undefined)}>Keep as new activity</Button>
    {/if}
  </form>
{/if}
{#if !day.invalid}
  <div class="flex items-center justify-between">
    <h2>{day.entries.length} {day.entries.length === 1 ? 'activity' : 'activities'}</h2>
    {#if reordering || (day.entries.length > 1 && !editing)}
      <Button
        variant="outline"
        id="reorder"
        size="icon"
        class="size-11"
        aria-label={reordering ? 'Done' : 'Reorder'}
        title={reordering ? 'Done' : 'Reorder'}
        disabled={!!drag}
        onclick={() => (reordering = !reordering)}
      >
        {#if reordering}<Check class="size-5" />{:else}<Icon icon={reorder} class="size-5" />{/if}
      </Button>
    {/if}
  </div>
  <div class="panel overflow-hidden">
    {#if !day.entries.length}
      <p id="empty" class="py-10 text-center text-sm text-muted-foreground">
        No time logged for this day.
      </p>
    {:else}
      <table
        aria-label="Daily activities"
        class="w-full text-left text-[15px] leading-5 font-medium sm:text-base"
      >
        <thead class="bg-stone-50 text-sm text-muted-foreground [&_th]:font-medium">
          <tr>
            {#if reordering}<th class="w-11"><span class="sr-only">Drag</span></th>{/if}
            <th class="px-4 py-2.5 sm:px-5">Activity</th><th class="text-right">Time</th><th
              class={reordering || stale ? 'w-24' : 'w-14'}
            >
              <span class="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {#each day.entries as entry, i}
            <tr
              style:transform={drag ? `translateY(${shift(i)}px)` : undefined}
              class="relative border-t {drag?.from === i
                ? 'z-10 bg-blue-50 shadow-md'
                : editing?.entry.id === entry.id && !stale
                  ? 'bg-blue-50'
                  : 'has-[button.edit:hover]:bg-muted'}"
            >
              {#if reordering}
                <td>
                  <button
                    type="button"
                    class="grid size-11 touch-none place-items-center text-muted-foreground select-none enabled:cursor-grab hover:text-primary enabled:active:cursor-grabbing"
                    aria-label="Drag {entry.activity}"
                    tabindex="-1"
                    onpointerdown={(event) => startDrag(event, i)}
                  >
                    <GripVertical size={19} />
                  </button>
                </td>
              {/if}
              <td class="px-4 py-4 wrap-anywhere sm:px-5">
                {#if reordering || stale}
                  {entry.activity}
                {:else}
                  <button
                    class="edit text-left after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                    aria-label="Edit {entry.activity}"
                    onclick={() => edit(entry)}
                  >
                    {entry.activity}
                  </button>
                {/if}
              </td>
              <td class="text-right font-semibold whitespace-nowrap">{time(entry.minutes)}</td>
              <td>
                <div class="flex justify-end px-1 text-muted-foreground">
                  {#if reordering}
                    <Button
                      variant="ghost"
                      size="icon"
                      class="size-11"
                      aria-label="Move up {entry.activity}"
                      disabled={i === 0 || !!drag}
                      onclick={() => save({ op: 'move', id: entry.id, to: i - 1 })}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="size-11"
                      aria-label="Move down {entry.activity}"
                      disabled={i === day.entries.length - 1 || !!drag}
                      onclick={() => save({ op: 'move', id: entry.id, to: i + 1 })}
                    >
                      <ArrowDown />
                    </Button>
                  {:else if stale}
                    <Button
                      variant="outline"
                      onclick={() => {
                        editing = { entry, revision: day.revision };
                      }}
                    >
                      Edit this
                    </Button>
                  {:else}
                    <Button
                      variant="ghost"
                      size="icon"
                      class="relative z-10 size-11 hover:text-destructive"
                      aria-label="Remove {entry.activity}"
                      disabled={!!editing}
                      onclick={() => remove(entry)}
                    >
                      <Trash2 />
                    </Button>
                  {/if}
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
{/if}
