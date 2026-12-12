// Center the complete scene, including the receiving lane and lorry, within
// the visible map area. The lorry extends to x-16; the far wall is at x1600.
export function fitWarehouse(viewport: { w: number; h: number }) {
  const w = Math.max(1, viewport.w), h = Math.max(1, viewport.h);
  const scale = Math.min(w / 1616, h / 1200);
  return { scale, centerX: 792, centerY: 600 };
}

export function warehouseCamera(viewport: { w: number; h: number }, zoom = 1, pan = { x: 0, y: 0 }) {
  const fit = fitWarehouse(viewport);
  const scale = fit.scale * zoom;
  const worldW = Math.max(1, viewport.w) / scale, worldH = Math.max(1, viewport.h) / scale;
  return { ...fit, scale, worldW, worldH, x: fit.centerX - worldW / 2 + pan.x, y: fit.centerY - worldH / 2 + pan.y };
}

export function panForZoom(viewport: { w: number; h: number }, zoom: number, pan: { x: number; y: number }, nextZoom: number, pointer: { x: number; y: number }) {
  const previous = warehouseCamera(viewport, zoom, pan), next = warehouseCamera(viewport, nextZoom);
  return { x: previous.x + pointer.x / previous.scale - pointer.x / next.scale - next.x,
    y: previous.y + pointer.y / previous.scale - pointer.y / next.scale - next.y };
}
