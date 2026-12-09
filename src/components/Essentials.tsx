// "Trip essentials" on the Overview, below the trip pass: arrival card, Bali tourist levy, cash and ATMs.
// Static guidance only, the same for members and the read-only share page. No bookings, names, references,
// QR codes or payment details here. The arrival-card upload is members only and private to each person.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { shrinkImage } from '../lib/images';
import type { ArrivalCard } from '../lib/types';
import { Icon, useTrip } from '../ui';

/** Shown for Bali trips (the guidance is Bali-specific). */
export function isBaliTrip(t: { name?: string | null; destination?: string | null }): boolean {
  return /\bbali\b/i.test(`${t.destination ?? ''} ${t.name ?? ''}`);
}

const ARRIVAL_URL = 'https://allindonesia.imigrasi.go.id/';
const LEVY_URL = 'https://lovebali.baliprov.go.id/';

function Row({ icon, title, summary, children }: { icon: string; title: string; summary: string; children: ReactNode }) {
  return (
    <details className="ess-row">
      <summary>
        <span className="ess-icon"><Icon name={icon} size={18} /></span>
        <span className="ess-main"><span className="ess-title">{title}</span><span className="ess-sum">{summary}</span></span>
        <span className="ess-chev"><Icon name="down" size={16} /></span>
      </summary>
      <div className="ess-body">{children}</div>
    </details>
  );
}

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="ess-link" href={href} target="_blank" rel="noreferrer"><Icon name="external" size={14} />{children}</a>
);

/** `arrival` is the member-only upload area; the share page leaves it out. */
export function TripEssentials({ arrival }: { arrival?: ReactNode }) {
  return (
    <section className="card essentials" aria-labelledby="ess-h">
      <h2 className="ess-h" id="ess-h">Trip essentials</h2>
      <Row icon="flight" title="Arrival card" summary="All Indonesia Arrival Card, within 72 hours before you fly">
        <p>Each traveller completes the All Indonesia Arrival Card online in the 72 hours before their flight, then keeps the confirmation to show on arrival.</p>
        <Out href={ARRIVAL_URL}>allindonesia.imigrasi.go.id</Out>
        {arrival}
      </Row>
      <Row icon="event" title="Bali tourist levy" summary="Rp150,000 per eligible foreign visitor">
        <p>Bali charges a tourist levy of Rp150,000 per eligible foreign visitor. Pay through the official Love Bali site and keep the receipt it gives you.</p>
        <Out href={LEVY_URL}>lovebali.baliprov.go.id</Out>
      </Row>
      <Row icon="expenses" title="Cash and ATMs" summary="Bank ATMs, check the fee, choose IDR">
        <ul className="ess-list">
          <li>Use ATMs run by a bank, ideally inside or attached to a branch. Danamon, BCA or BNI are good ones to try.</li>
          <li>Check the fee the ATM shows before you confirm. Fees vary by bank and card and change over time, so cancel and try another bank if it looks high.</li>
          <li>When asked, choose to be charged in IDR (rupiah) and decline the ATM’s currency conversion.</li>
        </ul>
      </Row>
    </section>
  );
}

const MAX_BYTES = 3_000_000;
const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
  r.onerror = () => reject(new Error('Could not read that file'));
  r.readAsDataURL(blob);
});

/** Members only: keep your own copy of your arrival card. Nobody else can see it. */
export function ArrivalUpload() {
  const { data, backend, toast, offline } = useTrip();
  const tripId = data.trip.id;
  const [cards, setCards] = useState<ArrivalCard[] | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const refresh = () => backend.listArrivalCards(tripId).then(setCards).catch(() => setCards(null));
  useEffect(() => { void refresh(); }, [tripId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (cards === undefined || cards === null) return null; // loading, or not set up yet
  const add = async (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      let mime = isPdf ? 'application/pdf' : file.type;
      let b64: string;
      if (isPdf) {
        if (file.size > MAX_BYTES) throw new Error('That PDF is over 3 MB. Try a screenshot instead.');
        b64 = await toBase64(file);
      } else if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= MAX_BYTES) {
        b64 = await toBase64(file);
      } else {
        const small = await shrinkImage(file); // big or unusual image (e.g. HEIC): a clear JPEG copy
        mime = small.mime;
        b64 = small.data;
      }
      await backend.addArrivalCard({ trip_id: tripId, name: file.name.slice(0, 120) || 'Arrival card', mime, data: b64 });
      toast('Arrival card saved. Only you can see it');
      await refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save that file');
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = '';
    }
  };
  const open = async (c: ArrivalCard) => {
    const w = window.open('', '_blank'); // opened straight away so the browser doesn't block it
    try {
      const full = await backend.getArrivalCard(c.id);
      if (!full?.data) throw new Error('Could not open that file');
      const bytes = Uint8Array.from(atob(full.data), (ch) => ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: full.mime }));
      if (w) w.location.href = url; else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      w?.close();
      toast(e instanceof Error ? e.message : 'Could not open that file');
    }
  };
  const remove = async (c: ArrivalCard) => {
    if (!confirm(`Remove “${c.name}”?`)) return;
    try { await backend.removeArrivalCard(c.id); await refresh(); } catch (e) { toast(e instanceof Error ? e.message : 'Could not remove it'); }
  };

  return (
    <div className="ess-upload">
      <p className="ess-private"><Icon name="lock" size={14} />Your copy, as a backup. Only you can see it, not the group or the share link.</p>
      {cards.map((c) => (
        <div key={c.id} className="ess-file">
          <button type="button" className="link-btn" onClick={() => void open(c)}>{c.name}</button>
          {!offline && <button type="button" className="icon-btn sm" aria-label={`Remove ${c.name}`} onClick={() => void remove(c)}><Icon name="x" size={14} /></button>}
        </div>
      ))}
      {!offline && cards.length < 4 && (
        <>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => picker.current?.click()}>
            <Icon name="plus" size={16} />{busy ? 'Saving…' : cards.length ? 'Add another file' : 'Upload your arrival card'}
          </button>
          <input ref={picker} type="file" accept="image/*,application/pdf" hidden onChange={(e) => void add(e.target.files)} />
        </>
      )}
    </div>
  );
}
