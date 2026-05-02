<script lang="ts">
  import { afterUpdate, beforeUpdate, createEventDispatcher } from 'svelte';

  export let html: string;

  const dispatch = createEventDispatcher<{
    load: void;
  }>();

  beforeUpdate(() => {
    performance.mark('hibiki:svelte-render-start');
  });

  afterUpdate(() => {
    performance.mark('hibiki:svelte-render-end');
    performance.measure(
      'hibiki:svelte-render',
      'hibiki:svelte-render-start',
      'hibiki:svelte-render-end'
    );
    console.log(
      '[hibiki-perf] Svelte {@html} render: ' +
        performance.getEntriesByName('hibiki:svelte-render')[0]?.duration.toFixed(0) +
        'ms'
    );
    dispatch('load');
  });
</script>

{@html html}
