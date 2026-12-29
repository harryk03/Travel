import { describe, expect, it } from 'vitest';
import { tripPhase } from './dates';
import { currentAndUpcomingStays, itemsInRange, newPosition, personalRange, swapWithNeighbour, toRecs, toShared } from './itinerary';
import { directionsUrl, openInMapsUrl, parseMapsUrl, safeHttpUrl } from './maps';
import { balances, equalShares, settleUp, sharesTotal, stillOwed } from './money';
import { sampleTrip } from './sample';
import { placeCats, placeKeys, placeMeta } from './types';
import type { Expense, Item, Traveller, TripData } from './types';

describe('parseMapsUrl', () => {
  it('reads name and precise pin from a full place link', () => {
    const p = parseMapsUrl('https://www.google.com/maps/place/Potato+Head+Beach+Club/@-8.6795,115.1530,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d-8.6794587!4d115.1532404');
    expect(p?.name).toBe('Potato Head Beach Club');
    expect(p?.lat).toBeCloseTo(-8.6794587);
    expect(p?.lng).toBeCloseTo(115.1532404);
  });
  it('handles encoded names and the @ viewport fallback', () => {
    const p = parseMapsUrl('Check this https://www.google.com/maps/place/Caf%C3%A9+Organic/@-8.65,115.13,15z');
    expect(p?.name).toBe('Café Organic');
    expect(p?.lat).toBe(-8.65);
  });
  it('reads ?q= search and coordinate links', () => {
    expect(parseMapsUrl('https://maps.google.com/?q=Single+Fin+Bali')?.name).toBe('Single Fin Bali');
    const c = parseMapsUrl('https://www.google.com/maps?q=-8.7,115.2');
    expect(c?.name).toBeNull();
    expect(c?.lat).toBe(-8.7);
  });
  it('flags short links for server-side resolution', () => {
    const p = parseMapsUrl('https://maps.app.goo.gl/AbCdEf123');
    expect(p?.isShortLink).toBe(true);
    expect(p?.name).toBeNull();
  });
  it('returns null for text without a link', () => {
    expect(parseMapsUrl('just some text')).toBeNull();
    // A phone share link expands to a name and ftid only; the server adds the pin it found on the page.
    const shared = parseMapsUrl('https://maps.google.com/?q=House+of+Merchants,+Jl.+Pantai+Bingin&ftid=0x2dd:0x5c#!3d-8.8051!4d115.1132');
    expect([shared?.name, shared?.lat, shared?.lng]).toEqual(['House of Merchants', -8.8051, 115.1132]);
    expect(parseMapsUrl('https://maps.google.com/?q=House+of+Merchants&ftid=0x2dd:0x5c')?.lat).toBeNull();
  });
});

describe('link safety', () => {
  it('never produces javascript:/data: hrefs from stored links', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<script>x</script>', 'vbscript:x', 'not a url']) {
      expect(safeHttpUrl(bad)).toBeNull();
      const open = openInMapsUrl({ maps_url: bad, name: 'Cafe' });
      expect(open?.startsWith('https://www.google.com/maps/')).toBe(true);
    }
    expect(safeHttpUrl('https://maps.app.goo.gl/x')).toBe('https://maps.app.goo.gl/x');
    expect(directionsUrl({ name: '"><script>', address: null })).toContain(encodeURIComponent('"><script>'));
  });
});

describe('money', () => {
  it('splits AUD to the cent and always sums to the total', () => {
    const s = equalShares(100, 'AUD', ['a', 'b', 'c']);
    expect(s.map((x) => x.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(sharesTotal(s, 'AUD')).toBe(100);
  });
  it('splits IDR in whole rupiah', () => {
    const s = equalShares(1000000, 'IDR', ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(s.every((x) => Number.isInteger(x.amount))).toBe(true);
    expect(sharesTotal(s, 'IDR')).toBe(1000000);
  });
  it('keeps currencies separate, counts repayments, and settles up to zero', () => {
    const tr: Traveller[] = ['a', 'b', 'c'].map((id) => ({ id, trip_id: 't', name: id, user_id: null }));
    const base = { trip_id: 't', split_type: 'equal' as const, spent_on: '2026-12-01', description: '' };
    const ex: Expense[] = [
      { ...base, id: '1', kind: 'expense', amount: 90, currency: 'AUD', paid_by: 'a', shares: equalShares(90, 'AUD', ['a', 'b', 'c']) },
      { ...base, id: '2', kind: 'expense', amount: 300000, currency: 'IDR', paid_by: 'b', shares: equalShares(300000, 'IDR', ['a', 'b', 'c']) },
      { ...base, id: '3', kind: 'repayment', amount: 30, currency: 'AUD', paid_by: 'b', shares: [{ traveller_id: 'a', amount: 30 }] },
    ];
    const net = balances(ex, tr);
    expect(net.AUD).toEqual({ a: 30, b: 0, c: -30 });
    expect(net.IDR).toEqual({ a: -100000, b: 200000, c: -100000 });
    // c owes a 30; b owed a 30 but repaid it, so nothing left between them
    expect(settleUp(ex, 'AUD')).toEqual([{ from: 'c', to: 'a', amount: 30, currency: 'AUD' }]);
  });
});

describe('who pays who', () => {
  it('pays each payer back; only the two payers net against each other', () => {
    const ids = ['harry', 'adem', 'abel', 'rob', 'jas'];
    const base = { trip_id: 't', split_type: 'equal' as const, spent_on: '2026-12-01', kind: 'expense' as const, currency: 'AUD' as const };
    const ex: Expense[] = [
      { ...base, id: '1', description: 'Kenaya', amount: 1447.16, paid_by: 'harry', shares: equalShares(1447.16, 'AUD', ids) },
      { ...base, id: '2', description: 'Alex', amount: 3453.01, paid_by: 'rob', shares: equalShares(3453.01, 'AUD', ids) },
      { ...base, id: '3', description: 'Befam', amount: 1432.30, paid_by: 'harry', shares: equalShares(1432.30, 'AUD', ids) },
    ];
    const plan = settleUp(ex, 'AUD');
    const get = (f: string, t: string) => plan.find((p) => p.from === f && p.to === t)?.amount;
    for (const m of ['adem', 'abel', 'jas']) {
      expect(get(m, 'harry')).toBe(576);
      expect(get(m, 'rob')).toBe(691);
    }
    expect(get('harry', 'rob')).toBe(115);
    expect(get('rob', 'harry')).toBeUndefined();
    expect(plan).toHaveLength(7);
    // Abel pays the rounded-up A$576: the 11c overpayment must not create a new line back to Abel.
    const paid: Expense = { ...base, id: '4', kind: 'repayment', description: 'Repayment', amount: 576, paid_by: 'abel', split_type: 'custom', shares: [{ traveller_id: 'harry', amount: 576 }] };
    const after = settleUp([...ex, paid], 'AUD');
    expect(after.some((p) => (p.from === 'abel' && p.to === 'harry') || (p.from === 'harry' && p.to === 'abel'))).toBe(false);
    expect(after).toHaveLength(6);
    // A partial payment leaves the rest, rounded up.
    const part: Expense = { ...paid, id: '5', amount: 300, shares: [{ traveller_id: 'harry', amount: 300 }] };
    expect(settleUp([...ex, part], 'AUD').find((p) => p.from === 'abel' && p.to === 'harry')?.amount).toBe(276);
  });
  it('shared and private money between two people is one line, and any payment clears it', () => {
    const base = { trip_id: 't', split_type: 'equal' as const, spent_on: '2026-12-01', kind: 'expense' as const, currency: 'AUD' as const, description: '' };
    const villa: Expense = { ...base, id: 'v', amount: 1535.10, paid_by: 'harry', shares: equalShares(1535.10, 'AUD', ['harry', 'abel', 'adem']) };
    const flight: Expense = { ...base, id: 'f', amount: 800, paid_by: 'harry', shares: equalShares(800, 'AUD', ['harry', 'adem']), is_private: true };
    const line = settleUp([villa, flight], 'AUD').find((p) => p.from === 'adem' && p.to === 'harry')!;
    expect(line.amount).toBe(912); // 511.70 shared + 400 private, rounded up
    expect(line.hasPrivate).toBe(true);
    expect(settleUp([villa], 'AUD').find((p) => p.from === 'adem')?.hasPrivate).toBeUndefined();
    const pay = (id: string, amount: number, is_private: boolean): Expense => ({ ...base, id, kind: 'repayment', split_type: 'custom', amount, paid_by: 'adem', shares: [{ traveller_id: 'harry', amount }], is_private });
    // A private payment of the whole line clears it, shared part included.
    expect(settleUp([villa, flight, pay('p1', 912, true)], 'AUD').some((p) => p.from === 'adem' || p.to === 'adem')).toBe(false);
    // So does a shared one.
    expect(settleUp([villa, flight, pay('p2', 912, false)], 'AUD').some((p) => p.from === 'adem' || p.to === 'adem')).toBe(false);
    // A part payment leaves the rest on the same line.
    expect(settleUp([villa, flight, pay('p3', 500, false)], 'AUD').find((p) => p.from === 'adem' && p.to === 'harry')?.amount).toBe(412);
  });
});

describe('place categories', () => {
  const base = { category: 'other' as const, custom_emoji: null, custom_label: null };
  it('falls back to the single category before migration 018', () => {
    expect(placeKeys({ ...base, category: 'cafe' })).toEqual(['cafe']);
    expect(placeKeys({ category: 'custom', custom_emoji: '🎾', custom_label: 'Padel ' })).toEqual(['custom:padel']);
  });
  it('uses the list, main first, without repeats', () => {
    const p = { ...base, category: 'custom' as const, custom_emoji: '🎾', custom_label: 'Padel',
      categories: [{ id: 'custom' as const, emoji: '🎾', label: 'Padel' }, { id: 'gym' as const }, { id: 'wellness_club' as const }, { id: 'gym' as const }] };
    expect(placeKeys(p)).toEqual(['custom:padel', 'gym', 'wellness_club']);
    expect(placeMeta(p)).toMatchObject({ emoji: '🎾', label: 'Padel' });
    expect(placeCats(p).map((c) => c.label)).toEqual(['Padel', 'Gyms', 'Wellness clubs']);
  });
  it('filters with ANY of the picked categories, each place once; counts are memberships', () => {
    const places = [
      { ...base, id: 'analog', categories: [{ id: 'cafe' as const }, { id: 'restaurant' as const }] },
      { ...base, id: 'warung', categories: [{ id: 'restaurant' as const }] },
      { ...base, id: 'gym', categories: [{ id: 'gym' as const }] },
    ];
    const any = (keys: string[]) => places.filter((p) => placeKeys(p).some((k) => keys.includes(k))).map((p) => p.id);
    expect(any(['cafe', 'restaurant'])).toEqual(['analog', 'warung']);
    expect(any(['gym', 'cafe'])).toEqual(['analog', 'gym']);
    const count = (k: string) => places.filter((p) => placeKeys(p).includes(k)).length;
    expect([count('cafe'), count('restaurant'), count('gym')]).toEqual([1, 2, 1]);
  });
});

describe('still owed', () => {
  it('pays off the oldest costs first and shows what is left', () => {
    const items = [
      { item: 'kenaya', v: 289.43, day: '2026-11-25' }, { item: 'industrial', v: 286.46, day: '2026-11-26' },
      { item: 'finns bday', v: 32.73, day: '2026-11-30' }, { item: 'uluwatu', v: 511.70, day: '2026-12-02' },
      { item: 'paid', v: -1174, day: '2026-12-08' }, { item: 'savaya', v: 52.79, day: '2026-12-08' },
      { item: 'finns nye', v: 267.38, day: '2026-12-09' },
    ];
    expect(stillOwed(items, 'AUD')).toEqual([{ item: 'finns nye', left: 266.49, full: 267.38 }]);
    expect(stillOwed(items.filter((x) => x.item !== 'paid'), 'AUD')).toHaveLength(6);
    expect(stillOwed([...items, { item: 'rest', v: -266.49, day: '2026-12-10' }], 'AUD')).toEqual([]);
  });
});

describe('itinerary', () => {
  it('share view drops private notes and booking references', () => {
    const s = sampleTrip('Me');
    const data: TripData = { ...s, members: [], trip: { ...s.trip, invite_code: 'code', share_token: 'tok', share_enabled: true } };
    const shared = JSON.stringify(toShared(data));
    expect(shared).not.toMatch(/private_notes|booking_ref|EXAMPLE-ABC123|Gate code|invite|tok"|expense|amount/);
    expect(shared).toContain('Surf lesson');
  });
  it('recs page lists recommended places first, then the rest, never stays, and none of the private fields', () => {
    const s = sampleTrip('Me');
    const base = { trip_id: s.trip.id, address: 'Jl. Test 1, Uluwatu', maps_url: 'https://maps.app.goo.gl/abc', lat: -8.8, lng: 115.1 };
    const places = [
      { ...base, id: 'a', name: 'Zed Cafe', category: 'cafe', notes: 'Gate code 1234', phone: '+62 811', recommended: true, rec_note: 'Great coffee' },
      { ...base, id: 'b', name: 'Alpha Pasta', category: 'restaurant', notes: null, recommended: true, rec_top: true, rec_order: 'Ravioli' },
      { ...base, id: 'c', name: 'Not Ticked', category: 'restaurant', notes: null, recommended: false, rec_note: 'draft only' },
      { ...base, id: 'd', name: 'Our Villa', category: 'stay', notes: null, recommended: true },
      { ...base, id: 'e', name: 'Villa Too', category: 'cafe', categories: [{ id: 'cafe' }, { id: 'stay' }], notes: null, recommended: true },
      { ...base, id: 'f', name: 'Some Spa', category: 'spa', notes: null, recommended: false },
      { ...base, id: 'g', name: 'Loved Spa', category: 'spa', notes: null, recommended: true },
      { ...base, id: 'h', name: 'A Shop', category: 'custom', custom_emoji: '🛍️', custom_label: 'Shopping', notes: null, recommended: false },
      { ...base, id: 'i', name: 'Hidden Cafe', category: 'cafe', notes: null, recommended: false, recs_hidden: true },
      { ...base, id: 'j', name: 'No Maps Cafe', category: 'cafe', maps_url: null, notes: null, recommended: false },
    ] as never[];
    const data: TripData = { ...s, places, members: [], trip: { ...s.trip, invite_code: 'code', share_token: 'tok', share_enabled: true, recs_token: 'rtok', recs_enabled: true } };
    const recs = toRecs(data);
    expect(recs.places.map((p) => p.name)).toEqual(['Alpha Pasta', 'Loved Spa', 'Zed Cafe', 'Not Ticked']);
    expect(recs.places.map((p) => p.recommended)).toEqual([true, true, true, false]);
    const json = JSON.stringify(recs);
    expect(json).not.toMatch(/Gate code|\+62|phone|notes"|invite|tok"|rtok|expense|start_date|draft only|Villa/);
    expect(json).toContain('Great coffee');
  });
  it('finds current and upcoming stays (check-out day is not a night)', () => {
    const s = sampleTrip();
    const stays = s.items.filter((i) => i.kind === 'stay');
    const { current, upcoming } = currentAndUpcomingStays(s.items, stays[0].day);
    expect(current.map((x) => x.id)).toEqual([stays[0].id]);
    expect(upcoming.map((x) => x.id)).toEqual([stays[1].id]);
    expect(currentAndUpcomingStays(s.items, stays[1].day).current.map((x) => x.id)).toEqual([stays[1].id]);
  });
  it('slots new timed items in time order', () => {
    const day = [{ position: 1, start_time: '08:00' }, { position: 2, start_time: '12:00' }] as never[];
    expect(newPosition(day, '10:00')).toBe(1.5);
    expect(newPosition(day, '07:00')).toBe(0);
    expect(newPosition(day, null)).toBe(3);
  });
  it('moves a plan within its own day only', () => {
    const mk = (id: string, day: string, position: number) => ({ id, day, position }) as never as Item;
    const all = [mk('villa', '2026-12-23', 1), mk('flight', '2026-12-23', 2), mk('next', '2026-12-24', 0)];
    const pair = swapWithNeighbour(all, all[1], -1)!;
    expect(pair.map((x) => [x.id, x.position])).toEqual([['flight', 1], ['villa', 2]]);
    expect(swapWithNeighbour(all, all[0], -1)).toBeNull();
    expect(swapWithNeighbour(all, all[1], 1)).toBeNull(); // the next day's plan is not a neighbour
    const tied = [mk('a', 'd', 1), mk('b', 'd', 1)];
    const [a, b] = swapWithNeighbour(tied, tied[0], 1)!;
    expect(a.position).not.toBe(b.position);
  });
  it('trip phase', () => {
    expect(tripPhase('2026-12-10', '2026-12-20', '2026-12-01')).toEqual({ phase: 'before', days: 9 });
    expect(tripPhase('2026-12-10', '2026-12-20', '2026-12-12')).toEqual({ phase: 'during', day: 3, total: 11 });
    expect(tripPhase('2026-12-10', '2026-12-20', '2026-12-21')).toEqual({ phase: 'after' });
  });
});

describe('personal dates', () => {
  const trip = { start_date: '2026-12-23', end_date: '2027-01-05' };
  const base = { trip_id: 't', end_time: null, start_time: null, status: 'confirmed' as const, location_name: null, address: null, maps_url: null, lat: null, lng: null, place_id: null, notes: null, private_notes: null, booking_ref: null, position: 1, end_day: null };
  const items = [
    { ...base, id: 'f1', day: '2026-12-23', kind: 'flight' as const, title: 'Flight in' },
    { ...base, id: 's1', day: '2026-12-23', end_day: '2026-12-26', kind: 'stay' as const, title: 'To book' },
    { ...base, id: 's2', day: '2026-12-26', end_day: '2026-12-30', kind: 'stay' as const, title: 'Kenaya' },
    { ...base, id: 'a1', day: '2026-12-31', kind: 'event' as const, title: 'NYE' },
    { ...base, id: 'f2', day: '2027-01-05', kind: 'flight' as const, title: 'Flight home' },
  ];
  it('falls back to the trip dates', () => {
    expect(personalRange(trip, { arrive_on: null, leave_on: null })).toEqual({ start: '2026-12-23', end: '2027-01-05', custom: false });
    expect(personalRange(trip, undefined).custom).toBe(false);
  });
  it('arriving on the 26th drops everything that finishes before then', () => {
    const jas = personalRange(trip, { arrive_on: '2026-12-26', leave_on: null });
    expect(jas).toEqual({ start: '2026-12-26', end: '2027-01-05', custom: true });
    expect(itemsInRange(items, jas.start, jas.end).map((i) => i.id)).toEqual(['s2', 'a1', 'f2']);
  });
  it('leaving early drops what starts after the last day', () => {
    expect(itemsInRange(items, '2026-12-23', '2026-12-31').map((i) => i.id)).toEqual(['f1', 's1', 's2', 'a1']);
  });
});

describe('opening hours', async () => {
  const { fmtHoursDay, fmtTime, openState } = await import('./hours');
  const week = (r: [string, string][]) => Array.from({ length: 7 }, () => r);
  // 2026-12-23 is a Wednesday. Bali is UTC+8.
  const bali = (iso: string) => new Date(`${iso}+08:00`);
  it('formats times and days', () => {
    expect(fmtTime('06:30')).toBe('6:30 AM');
    expect(fmtTime('12:00')).toBe('12 PM');
    expect(fmtTime('00:00', true)).toBe('midnight');
    expect(fmtHoursDay([['06:30', '23:00']])).toBe('6:30 AM – 11 PM');
    expect(fmtHoursDay([])).toBe('Closed');
    expect(fmtHoursDay([['00:00', '24:00']])).toBe('Open 24 hours');
    expect(fmtHoursDay([['09:00', '12:00'], ['13:00', '18:00']])).toBe('9 AM – 12 PM, 1 PM – 6 PM');
  });
  it('knows open now and closing time, in Bali time', () => {
    const h = { tz: 'Asia/Makassar', days: week([['06:30', '23:00']]) };
    expect(openState(h, bali('2026-12-23T18:23'))).toEqual({ open: true, text: 'Closes 11 PM' });
    expect(openState(h, bali('2026-12-23T23:30'))).toEqual({ open: false, text: 'Opens tomorrow 6:30 AM' });
    expect(openState(h, bali('2026-12-24T05:00'))).toEqual({ open: false, text: 'Opens 6:30 AM' });
  });
  it('handles places open past midnight and closed days', () => {
    // Closed Monday, otherwise 10 PM – 4 AM.
    const club = { tz: 'Asia/Makassar', days: [[], ...Array.from({ length: 6 }, () => [['22:00', '04:00']])] as [string, string][][] };
    expect(openState(club, bali('2026-12-24T02:00'))).toEqual({ open: true, text: 'Closes 4 AM' }); // Wed night into Thu
    expect(openState(club, bali('2026-12-28T02:00'))).toEqual({ open: true, text: 'Closes 4 AM' }); // Sun night into Mon
    expect(openState(club, bali('2026-12-28T12:00'))).toEqual({ open: false, text: 'Opens tomorrow 10 PM' });
    expect(openState({ status: 'temporarily_closed' }, bali('2026-12-23T12:00'))).toEqual({ open: false, text: 'Temporarily closed' });
    expect(openState({ tz: 'Asia/Makassar', days: week([['00:00', '24:00']]) }, bali('2026-12-23T03:00'))).toEqual({ open: true, text: 'Open 24 hours' });
    expect(openState(null, new Date())).toBeNull();
  });
  it('works out the day in the place time zone, not the device', () => {
    const h = { tz: 'Asia/Makassar', days: [[['09:00', '17:00']], [], [], [], [], [], []] as [string, string][][] };
    // Monday 10 AM in Bali is Monday 2 AM UTC.
    expect(openState(h, new Date('2026-12-28T02:00:00Z'))?.open).toBe(true);
  });
});
