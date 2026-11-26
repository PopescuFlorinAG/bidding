// client/src/pages/LotFormPage.tsx (DS-004)
import { ArrowLeft, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { IncrementMode } from '../../../shared/bidding.ts';
import type { RoomPublic } from '../../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';

interface LotFormPageProps {
  lotId?: string;
  room: RoomPublic;
  onNavigate: (path: string) => void;
}

function toLocalDatetimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function LotFormPage({ lotId, room, onNavigate }: LotFormPageProps) {
  const isEdit = Boolean(lotId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startingPrice, setStartingPrice] = useState('10');
  const [incrementMode, setIncrementMode] = useState<IncrementMode>('fixed');
  const [fixedIncrement, setFixedIncrement] = useState('1');
  const [antiSnipingMinutes, setAntiSnipingMinutes] = useState(
    String(room.defaultAntiSnipingMinutes),
  );
  const [startsAt, setStartsAt] = useState(() => toLocalDatetimeValue(new Date()));
  const [endsAt, setEndsAt] = useState(() =>
    toLocalDatetimeValue(new Date(Date.now() + 24 * 3600_000)),
  );
  const [photoUrlsText, setPhotoUrlsText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!lotId) return;
    void api.getLot(lotId).then((res) => {
      const l = res.lot;
      setTitle(l.title);
      setDescription(l.description);
      setStartingPrice(String(l.startingPrice));
      setIncrementMode(l.incrementMode);
      setFixedIncrement(String(l.fixedIncrement));
      setAntiSnipingMinutes(String(l.antiSnipingMinutes));
      setStartsAt(toLocalDatetimeValue(new Date(l.startsAt)));
      setEndsAt(toLocalDatetimeValue(new Date(l.endsAt)));
      setLocked(l.status !== 'upcoming' || l.bidCount > 0);
    });
  }, [lotId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      let targetLotId = lotId;
      if (isEdit && lotId) {
        await api.updateLot(lotId, {
          title,
          description,
          ...(!locked
            ? {
                startingPrice: Number(startingPrice),
                incrementMode,
                fixedIncrement: Number(fixedIncrement),
                antiSnipingMinutes: Number(antiSnipingMinutes),
                startsAt: new Date(startsAt).toISOString(),
                endsAt: new Date(endsAt).toISOString(),
              }
            : {}),
        });
      } else {
        const urls = photoUrlsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        const created = await api.createLot({
          title,
          description,
          startingPrice: Number(startingPrice),
          incrementMode,
          fixedIncrement: Number(fixedIncrement),
          antiSnipingMinutes: Number(antiSnipingMinutes),
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          photoUrls: urls,
        });
        targetLotId = created.lot.id;
      }

      if (targetLotId && files.length > 0) {
        for (const f of files.slice(0, 5)) {
          await api.uploadLotPhoto(targetLotId, f);
        }
      }

      onNavigate(`/lots/${targetLotId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save Lot.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="container" style={{ maxWidth: '720px' }}>
      <button type="button" className="btn" style={{ marginBottom: '16px' }} onClick={() => onNavigate('/')}>
        <ArrowLeft size={16} /> Back
      </button>

      <section className="card">
        <h1 className="heading" style={{ marginBottom: '16px' }}>
          {isEdit ? 'Edit Lot' : 'Create & Publish Lot'}
        </h1>

        {locked && (
          <div className="alert alert-warning small" style={{ marginBottom: '16px' }}>
            Post-start lock active: Starting price, increment, and timing fields cannot be changed once bidding begins.
          </div>
        )}

        {error && (
          <div className="alert alert-error small" style={{ marginBottom: '16px' }}>
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: '14px' }}>
          <div>
            <label className="small muted" htmlFor="lot-title">Title</label>
            <input id="lot-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>

          <div>
            <label className="small muted" htmlFor="lot-desc">Description / Lore</label>
            <textarea id="lot-desc" className="input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <div>
              <label className="small muted" htmlFor="lot-price">Starting Price</label>
              <input id="lot-price" type="number" min={1} className="input mono" value={startingPrice} onChange={(e) => setStartingPrice(e.target.value)} disabled={locked} required />
            </div>
            <div>
              <label className="small muted" htmlFor="lot-inc-mode">Increment Mode</label>
              <select id="lot-inc-mode" className="input" value={incrementMode} onChange={(e) => setIncrementMode(e.target.value as IncrementMode)} disabled={locked}>
                <option value="fixed">Fixed</option>
                <option value="tiered">Tiered (1/5/10)</option>
              </select>
            </div>
            <div>
              <label className="small muted" htmlFor="lot-snipe">Anti-Sniping (min)</label>
              <input id="lot-snipe" type="number" min={0} className="input mono" value={antiSnipingMinutes} onChange={(e) => setAntiSnipingMinutes(e.target.value)} disabled={locked} />
            </div>
          </div>

          {incrementMode === 'fixed' && (
            <div>
              <label className="small muted" htmlFor="lot-fixed-inc">Fixed Increment (Tokens)</label>
              <input id="lot-fixed-inc" type="number" min={1} className="input mono" value={fixedIncrement} onChange={(e) => setFixedIncrement(e.target.value)} disabled={locked} />
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label className="small muted" htmlFor="lot-starts">Starts At</label>
              <input id="lot-starts" type="datetime-local" className="input" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} disabled={locked} required />
            </div>
            <div>
              <label className="small muted" htmlFor="lot-ends">Ends At</label>
              <input id="lot-ends" type="datetime-local" className="input" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} disabled={locked} required />
            </div>
          </div>

          <div>
            <label className="small muted" htmlFor="lot-files">
              <Upload size={14} style={{ verticalAlign: 'middle' }} /> Upload Photos (PNG/JPG/WebP, max 5 MB each, up to 5 total)
            </label>
            <input
              id="lot-files"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="input"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
          </div>

          {!isEdit && (
            <div>
              <label className="small muted" htmlFor="lot-urls">External Photo URLs (one per line, optional)</label>
              <textarea id="lot-urls" className="input" rows={2} value={photoUrlsText} onChange={(e) => setPhotoUrlsText(e.target.value)} placeholder="https://example.com/item.png" />
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving...' : isEdit ? 'Save Changes' : 'Publish Lot'}
          </button>
        </form>
      </section>
    </main>
  );
}
