export function attachTileFailover(targetMap, sourceId, fallbackTiles, timeoutMs = 3500) {
  let tileLoaded = false;
  let failedOver = false;
  let watchdog = null;

  const cleanup = () => {
    clearTimeout(watchdog);
    watchdog = null;
    targetMap.off('sourcedata', onSourceData);
    targetMap.off('error', onError);
    targetMap.off('remove', cleanup);
  };

  const triggerFailover = () => {
    if (failedOver || tileLoaded) {
      cleanup();
      return;
    }
    failedOver = true;
    cleanup();
    const src = targetMap.getSource(sourceId);
    if (src && typeof src.setTiles === 'function') {
      src.setTiles(fallbackTiles);
    }
  };

  const onSourceData = (e) => {
    if (e.sourceId !== sourceId || e.sourceDataType === 'metadata') return;
    if (e.tile?.state === 'loaded') {
      tileLoaded = true;
      cleanup();
    }
  };

  const onError = (e) => {
    if (e.sourceId === sourceId) {
      triggerFailover();
    }
  };

  targetMap.on('sourcedata', onSourceData);
  targetMap.on('error', onError);
  targetMap.once('remove', cleanup);

  return {
    arm() {
      if (failedOver || tileLoaded || watchdog) return;
      watchdog = setTimeout(triggerFailover, timeoutMs);
    },
    disarm() {
      clearTimeout(watchdog);
      watchdog = null;
    },
    cleanup
  };
}

export async function startSentinelMap(options, onReady, onUnavailable, onCreate) {
  let map;
  let timer;
  let failed = false;
  function fallback() {
    if (failed) return;
    failed = true;
    clearTimeout(timer);
    onUnavailable();
    map?.remove();
  }

  try {
    const [{ default: maplibre }] = await Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl.css')
    ]);
    map = new maplibre.Map(options());
    map.on('styleimagemissing', (e) => {
      if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    onCreate?.(map, maplibre);
    map.addControl(new maplibre.NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new maplibre.ScaleControl({ unit: 'metric' }), 'bottom-right');
    map.getCanvas().addEventListener('webglcontextlost', fallback, { once: true });
    timer = setTimeout(fallback, 15_000);
    map.once('load', () => {
      if (failed) return;
      clearTimeout(timer);
      try {
        onReady(map, maplibre);
      } catch (error) {
        console.error('Lapisan peta tidak tersedia:', error);
        fallback();
      }
    });
  } catch (error) {
    console.warn('Peta tidak tersedia:', error);
    fallback();
  }
}
