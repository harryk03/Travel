import { describe, expect, it } from 'vitest';
import { assetRefs, baselineRecIds, expandTemplate, glyphUrls, latToY, lngToX, newRecsSince, spriteUrls, tilePlan, type Manifest } from './offline';
import type { SharedRecs } from './types';

describe('offline download helpers', () => {
  it('turns a place into the right map tile', () => {
    // Canggu at zoom 14, checked against the standard slippy-map formula.
    expect(lngToX(115.1369, 14)).toBe(13432);
    expect(latToY(-8.6478, 14)).toBe(8587);
  });

  it('plans the island zoomed out and the recs area close up', () => {
    const tiles = tilePlan([{ lat: -8.8482935, lng: 115.0849069 }, { lat: -8.6230143, lng: 115.2175429 }]);
    expect(tiles.some(([z]) => z === 0)).toBe(true);
    expect(tiles.some(([z]) => z === 14)).toBe(true);
    expect(tiles.filter(([z]) => z === 14).length).toBeLessThan(400);
    expect(tiles.length).toBeLessThan(600);
    expect(new Set(tiles.map((t) => t.join('/'))).size).toBe(tiles.length);
  });

  it('keeps to the streets around each place when places are far apart', () => {
    const tiles = tilePlan([{ lat: -8.65, lng: 115.13 }, { lat: -6.2, lng: 106.8 }]);
    expect(tiles.filter(([z]) => z === 14).length).toBe(18);
  });

  it('finds build files in pages, scripts and styles', () => {
    const html = '<script type="module" src="/assets/index-AbC1.js"></script><link href="/assets/index-x9.css">';
    expect(assetRefs(html)).toEqual(['/assets/index-AbC1.js', '/assets/index-x9.css']);
    expect(assetRefs('__vitePreload(()=>import("./PlacesMap-Q1.js"),["assets/PlacesMap-Q1.js","assets/PlacesMap-Z.css"])'))
      .toEqual(['/assets/PlacesMap-Q1.js', '/assets/PlacesMap-Z.css']);
    expect(assetRefs('url(/assets/instrument-sans-latin-400-normal-a1.woff2) format("woff2")')).toEqual(['/assets/instrument-sans-latin-400-normal-a1.woff2']);
  });

  it('lists map fonts, icon sheets and tiles', () => {
    const style = {
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sprite: 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm',
      layers: [{ layout: { 'text-font': ['Noto Sans Regular'] } }, { layout: { 'text-font': ['literal', ['Noto Sans Bold']] } }, { layout: {} }],
    };
    expect(glyphUrls(style)).toContain('https://tiles.openfreemap.org/fonts/Noto Sans Regular/0-255.pbf');
    expect(glyphUrls(style)).toContain('https://tiles.openfreemap.org/fonts/Noto Sans Bold/256-511.pbf');
    expect(spriteUrls(style)).toEqual(['https://tiles.openfreemap.org/sprites/ofm_f384/ofm.json', 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm.png',
      'https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.json', 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.png']);
    expect(expandTemplate('https://t/planet/v1/{z}/{x}/{y}.pbf', [14, 13432, 8587])).toBe('https://t/planet/v1/14/13432/8587.pbf');
  });

  it('spots recommendations added since the copy was saved', () => {
    const place = (id: string, recommended: boolean) => ({ id, name: id, recommended }) as SharedRecs['places'][number];
    const live = { trip: { destination: 'Bali', is_example: false }, places: [place('a', true), place('b', true), place('c', false)] } as SharedRecs;
    const before = { trip: live.trip, places: [place('a', true), place('b', false), place('c', false)] } as SharedRecs;
    const m = { recIds: ['a'] } as Manifest;
    // The saved copy's own list comes first; older copies fall back to what the phone saw before.
    expect(newRecsSince(baselineRecIds(m, null), live).map((p) => p.id)).toEqual(['b']);
    expect(newRecsSince(baselineRecIds({ ...m, recIds: undefined }, { savedAt: '', data: live, baseRecIds: ['a'] }), live).map((p) => p.id)).toEqual(['b']);
    expect(newRecsSince(baselineRecIds({ ...m, recIds: undefined }, { savedAt: '', data: before }), live).map((p) => p.id)).toEqual(['b']);
    // Nothing to compare with: no pop-up.
    expect(newRecsSince(baselineRecIds(null, null), live)).toEqual([]);
    expect(newRecsSince(['a', 'b'], live)).toEqual([]);
  });
});
