<script lang="ts">
  import Sheet from './Sheet.svelte';
  import { Button } from './components/ui/button/index.js';

  let sheet: Sheet;
  let title = $state(''), detail = $state(''), action = $state('');
  let resolve: (value: boolean) => void;
  export function ask(heading: string, description: string, label: string) {
    title = heading;
    detail = description;
    action = label;
    sheet.show();
    return new Promise<boolean>((done) => (resolve = done));
  }
  export function discard() {
    return ask('Discard changes?', 'Your unsaved activity will be lost.', 'Discard');
  }
</script>

<Sheet bind:this={sheet} {title} onclose={() => resolve(false)}>
  <p class="wrap-anywhere text-muted-foreground">{detail}</p>
  <div class="grid grid-cols-2 gap-3 pt-2">
    <Button variant="outline" class="h-11" onclick={() => sheet.close()}>Cancel</Button>
    <Button class="h-11 bg-destructive hover:bg-destructive/90" onclick={() => {
      sheet.close();
      resolve(true);
    }}>{action}</Button>
  </div>
</Sheet>
