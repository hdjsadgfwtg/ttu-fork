<script lang="ts">
  import {
    cacheStorageData$,
    fileCountData$,
    readingGoalsMergeMode$,
    replicationSaveBehavior$,
    statisticsMergeMode$
  } from '$lib/data/store';
  import { getStorageHandler } from '$lib/data/storage/storage-handler-factory';
  import { StorageKey } from '$lib/data/storage/storage-types';
  import { importData } from '$lib/functions/replication/replicator';
  import { onMount } from 'svelte';

  async function doImport(files: File[]) {
    await importData(
      document,
      getStorageHandler(
        window,
        StorageKey.BROWSER,
        '',
        true,
        $cacheStorageData$,
        $replicationSaveBehavior$,
        $statisticsMergeMode$,
        $readingGoalsMergeMode$
      ),
      files,
      new AbortController().signal,
      $fileCountData$
    );
  }

  onMount(() => {
    (window as any).__hibikiImportFiles = (files: File[]) => doImport(files);
    return () => {
      delete (window as any).__hibikiImportFiles;
    };
  });
</script>
