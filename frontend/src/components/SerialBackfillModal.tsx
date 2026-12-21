import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import api, { getApiErrorMessage } from '../api/client';
import { useEscapeClose } from '../hooks/useEscapeClose';
import ModalCloseButton from './ModalCloseButton';
import ConfirmDialog from './ConfirmDialog';
import SerialChips from '../pages/invoices/components/SerialChips';
import { fetchAllInStockSerials, fetchAvailableSerials } from '../features/serials/api';
import {
  KEEP_SAVE_FAILED,
  asksForPick,
  canSaveKeep,
  confirmButton,
  confirmCodes,
  confirmIntro,
  confirmOutro,
  confirmTitle,
  counterState,
  dropStaleTicks,
  filterSerials,
  keepHint,
  keepIntro,
  keepSuccessToast,
  keepTitle,
  needsKeepPicker,
  noMatchText,
  parseOwedCount,
  scannerPick,
  showSearch,
  showingText,
  tickAllLabel,
  toggleShown,
  unticked,
  writeOffCount,
  writeOffLine,
} from '../features/serials/keepPicker';
import type { ProductCreate } from '../types/api';

type SerialBackfillModalProps = {
  productId: number;
  productName: string;
  /** Stock is fetched by SKU — the products list carries no quantity. */
  productSku: string;
  /**
   * The rest of the product edit, saved together with the flag and the serials:
   * one PUT means a product can never end up tracked with fewer units than it
   * has in stock.
   */
  payload: ProductCreate;
  /** The message for the page's success toast. */
  onSaved: (message: string) => void;
  onCancel: () => void;
};

function splitPasted(raw: string) {
  return raw.split(/[\s,;]+/).map((entry) => entry.trim()).filter(Boolean);
}

export default function SerialBackfillModal({
  productId,
  productName,
  productSku,
  payload,
  onSaved,
  onCancel,
}: SerialBackfillModalProps) {
  const [serials, setSerials] = useState<string[]>([]);
  const [pasted, setPasted] = useState('');
  const [required, setRequired] = useState<number | null>(null);
  const [onHand, setOnHand] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingSerials, setLoadingSerials] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  /* "Keep" branch (#972): more in-stock serials than units on the shelf. */
  const [available, setAvailable] = useState<string[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  /* Set before the first await so a double tap sends one request. */
  const savingRef = useRef(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const loadId = useRef(0);

  useEscapeClose(() => {
    if (confirmOpen || saving) return;
    onCancel();
  });

  const load = useCallback(async () => {
    const id = loadId.current + 1;
    loadId.current = id;
    try {
      setLoading(true);
      setLoadingSerials(false);
      setError('');
      const [stockRes, covered] = await Promise.all([
        api.get<{ items: Array<{ id: number; current_stock: number }> }>('/products/with-inventory', {
          params: { search: productSku, page_size: 200 },
        }),
        /* Tracking can be switched off and back on, so some units on the
           shelf may already carry a serial from the first time round. Only
           the uncovered ones are owed. */
        fetchAvailableSerials({ productId, pageSize: 1 }),
      ]);
      if (id !== loadId.current) return;

      const row = stockRes.data.items.find((item) => item.id === productId);
      const stock = Math.max(Math.trunc(row?.current_stock ?? 0), 0);
      setOnHand(stock);

      if (needsKeepPicker(stock, covered.total)) {
        /* Units sold while tracking was off left their serials behind: the
           owner says which ones are still on the shelf. */
        setLoadingSerials(true);
        const all = await fetchAllInStockSerials(productId);
        if (id !== loadId.current) return;
        const codes = all.map((unit) => unit.serial_number);
        setAvailable(codes);
        setTicked((prev) => dropStaleTicks(prev, codes));
        setRequired(null);
      } else {
        setAvailable(null);
        setRequired(Math.max(stock - covered.total, 0));
      }
    } catch (err) {
      if (id !== loadId.current) return;
      setError(getApiErrorMessage(err, 'Unable to read the current stock for this product.'));
    } finally {
      if (id === loadId.current) {
        setLoading(false);
        setLoadingSerials(false);
      }
    }
  }, [productId, productSku]);

  useEffect(() => {
    void load();
    return () => { loadId.current += 1; };
  }, [load]);

  function addPasted() {
    if (required === null) return;

    const candidates = splitPasted(pasted);
    if (candidates.length === 0) return;

    const seen = new Set(serials.map((entry) => entry.toUpperCase()));
    const fresh: string[] = [];
    for (const candidate of candidates) {
      const key = candidate.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      fresh.push(candidate);
    }

    if (fresh.length === 0) {
      setError('Every serial in that list is already on the sheet.');
      return;
    }
    if (serials.length + fresh.length > required) {
      setError(`That is ${serials.length + fresh.length} serials for ${required} units — trim the list and paste again.`);
      return;
    }

    /* Pasted codes skip the per-serial check the chips input runs: a hundred
       lookups for one paste is not worth it, and the save names any code that
       is already registered elsewhere. */
    setSerials([...serials, ...fresh]);
    setPasted('');
    setError('');
  }

  async function handleSave() {
    try {
      setSaving(true);
      setError('');
      const body: ProductCreate = { ...payload, track_serials: true, serial_numbers: serials };
      await api.put(`/products/${productId}`, body);
      onSaved('Serial tracking enabled.');
    } catch (err) {
      const message = getApiErrorMessage(err, 'Unable to turn on serial tracking.');
      if (asksForPick(message)) {
        /* Stock changed under us (another tab sold a unit): this is the keep
           case now, so read the shelf again and show the picker. */
        await load();
        setError(message);
        return;
      }
      /* The backend owns the count — a product whose tracking was switched off
         and on again already covers some of its units. If it says a different
         number, its answer wins and the counter retargets. */
      const owed = parseOwedCount(message);
      if (owed !== null) {
        setRequired(owed);
      }
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  const keepMode = available !== null;
  const keep = onHand;
  const picked = ticked.size;
  const total = available?.length ?? 0;
  const writeOff = writeOffCount(total, keep);
  const searchOn = keepMode && showSearch(total);
  const visible = available ? filterSerials(available, query) : [];
  const state = counterState(picked, keep);
  const hint = keepHint(picked, keep);
  const exact = state === 'complete';
  const tickedInOrder = available ? available.filter((code) => ticked.has(code)) : [];
  const dropped = available ? unticked(available, ticked) : [];

  function toggle(code: string) {
    if (saving) return;
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code); else next.add(code);
      return next;
    });
    setError('');
  }

  /* The list keeps its scroll position when the rows change, which hid the
     first matches above the fold. Every change of the search text goes here. */
  function changeQuery(next: string) {
    setQuery(next);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  /* Tick all / Untick all act on the rows shown, so with a search on, the rows
     not shown keep their ticks. */
  function toggleAll() {
    if (!available || saving) return;
    setTicked(toggleShown(ticked, visible));
    setError('');
  }

  function onSearchKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    /* A scanner types the code and presses Enter: never submit anything. */
    event.preventDefault();
    if (!available) return;
    const code = scannerPick(available, query);
    if (code) {
      setTicked((prev) => new Set(prev).add(code));
      changeQuery('');
      setError('');
    }
  }

  async function confirmKeep() {
    if (savingRef.current) return;
    savingRef.current = true;
    setConfirmOpen(false);
    setSaving(true);
    setError('');
    try {
      const body: ProductCreate = { ...payload, track_serials: true, serial_numbers: tickedInOrder };
      await api.put(`/products/${productId}`, body);
      /* The guard stays set: the dialog closes on success. */
      onSaved(keepSuccessToast(keep, writeOff));
    } catch (err) {
      savingRef.current = false;
      if (axios.isAxiosError(err) && err.response?.status === 400) {
        const message = getApiErrorMessage(err, KEEP_SAVE_FAILED);
        /* Someone may have sold a unit in another tab: read the list again and
           drop ticks that are gone. */
        await load();
        setError(message);
      } else {
        setError(KEEP_SAVE_FAILED);
      }
      setSaving(false);
    }
  }

  const complete = required !== null && serials.length === required;

  function renderKeep() {
    const intro = keepIntro(productName, keep, total);
    const noMatch = searchOn && query.trim() !== '' && visible.length === 0;
    return (
      <>
        <p className="serial-backfill__intro serial-keep__intro">
          <strong>{intro.product}</strong> has <strong>{intro.units}</strong> on the shelf, but we have{' '}
          <strong>{intro.serials}</strong> in stock. Some units were sold while tracking was off.
          Tick the {keep} you still have. The other {intro.writeOff} will be written off.
        </p>

        <div className="serial-keep__counter-row">
          <p
            className={`serial-backfill__counter${exact ? ' serial-backfill__counter--complete' : ''}${state === 'over' ? ' serial-backfill__counter--over' : ''}`}
            aria-live="polite"
          >
            {picked}
            <span className="serial-backfill__counter-total">of {keep} ticked</span>
          </p>
          {searchOn && visible.length > 0 ? (
            <button type="button" className="link-button serial-keep__tick-all" onClick={toggleAll} disabled={saving}>
              {tickAllLabel(visible, ticked, query)}
            </button>
          ) : null}
        </div>

        {hint ? (
          <p
            className={`serial-keep__hint${hint.alert ? ' serial-keep__hint--alert' : ''}`}
            role={hint.alert ? 'alert' : undefined}
          >
            {hint.text}
          </p>
        ) : null}

        {searchOn ? (
          <div className="serial-keep__search">
            <label className="serial-chips__label serial-keep__label" htmlFor="serial-keep-search">Find a serial number</label>
            <input
              id="serial-keep-search"
              className="input serial-keep__search-input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder="Type or scan the last digits"
              value={query}
              disabled={saving}
              onChange={(event) => changeQuery(event.target.value)}
              onKeyDown={onSearchKey}
            />
            {query.trim() !== '' ? <p className="serial-keep__showing">{showingText(visible.length, total)}</p> : null}
          </div>
        ) : null}

        {noMatch ? (
          <p className="serial-keep__no-match">{noMatchText(query.trim())}</p>
        ) : (
          <div className="serial-keep__list" ref={listRef} role="group" aria-label="Serial numbers in stock">
            {visible.map((code) => {
              const isTicked = ticked.has(code);
              return (
                <label key={code} className={`serial-keep__row${isTicked ? ' is-ticked' : ''}`}>
                  <input
                    type="checkbox"
                    className="serial-keep__box"
                    checked={isTicked}
                    disabled={saving}
                    onChange={() => toggle(code)}
                    aria-label={code}
                  />
                  <span className="serial-keep__code">{code}</span>
                  {exact && !isTicked ? <span className="status-chip status-chip--paused">Written off</span> : null}
                </label>
              );
            })}
          </div>
        )}

        <div className="serial-keep__footer">
          {writeOffLine(picked, keep, total) ? (
            <p className="serial-keep__writeoff">{writeOffLine(picked, keep, total)}</p>
          ) : null}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <div className="button-row">
            <button
              type="button"
              className="button button--ghost"
              onClick={onCancel}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className={`button button--primary${saving ? ' is-busy' : ''}`}
              onClick={() => setConfirmOpen(true)}
              disabled={!canSaveKeep(picked, keep, { loading, saving })}
              aria-busy={saving}
            >
              {saving ? 'Saving…' : 'Turn on serial tracking'}
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="serial-backfill-title">
      <div className="modal-panel">
        <div className="panel__header">
          <div>
            <p className="eyebrow">Serial tracking</p>
            <h2 id="serial-backfill-title" className="nav-panel__title">
              {keepMode ? keepTitle(keep) : 'Enter the serials already in stock'}
            </h2>
          </div>
          <ModalCloseButton onClick={onCancel} label="Close serial entry" />
        </div>

        <div className="serial-backfill">
          {loading ? (
            <p className="serial-backfill__intro">
              {loadingSerials ? 'Loading the serial numbers…' : 'Checking how many units are on the shelf…'}
            </p>
          ) : null}

          {!loading && keepMode ? renderKeep() : null}

          {!loading && required !== null ? (
            <p className="serial-backfill__intro">
              {required === 0
                ? `${productName} has ${onHand} unit${onHand === 1 ? '' : 's'} in stock and every one of them already has a serial. Nothing to enter.`
                : onHand > required
                  ? `${productName} has ${onHand} units in stock and ${onHand - required} already carry a serial. Enter the IMEI for the remaining ${required} so nothing goes untracked.`
                  : `${productName} has ${onHand} unit${onHand === 1 ? '' : 's'} in stock. Enter the IMEI for each one so nothing goes untracked.`}
            </p>
          ) : null}

          {!loading && required !== null && required > 0 ? (
            <>
              <p
                className={`serial-backfill__counter${complete ? ' serial-backfill__counter--complete' : ''}`}
                aria-live="polite"
              >
                {serials.length}
                <span className="serial-backfill__counter-total">/ {required} entered</span>
              </p>

              <SerialChips
                value={serials}
                onChange={(next) => { setSerials(next); setError(''); }}
                productId={productId}
                mode="purchase"
                disabled={saving}
                idPrefix="serial-backfill"
              />

              <div className="serial-backfill__paste">
                <label className="serial-chips__label" htmlFor="serial-backfill-paste">Or paste a list</label>
                <textarea
                  id="serial-backfill-paste"
                  className="textarea"
                  rows={3}
                  spellCheck={false}
                  value={pasted}
                  disabled={saving}
                  onChange={(event) => { setPasted(event.target.value); setError(''); }}
                  placeholder="One per line, or separated by commas"
                />
                <div className="button-row">
                  <button
                    type="button"
                    className="button button--ghost button--small"
                    disabled={saving || !pasted.trim()}
                    onClick={addPasted}
                    title="Add pasted serials"
                    aria-label="Add pasted serials"
                  >
                    Add pasted serials
                  </button>
                </div>
              </div>
            </>
          ) : null}

          {!keepMode && error ? <p className="serial-backfill__error" role="alert">{error}</p> : null}

          {!keepMode ? (
          <div className="button-row">
            <button
              type="button"
              className="button button--ghost"
              onClick={onCancel}
              disabled={saving}
              title="Cancel serial tracking"
              aria-label="Cancel serial tracking"
            >
              Cancel
            </button>
            <button
              type="button"
              className="button button--primary"
              onClick={() => void handleSave()}
              disabled={loading || saving || !complete}
              title="Turn on serial tracking"
              aria-label="Turn on serial tracking"
            >
              {saving ? 'Saving…' : 'Turn on serial tracking'}
            </button>
          </div>
          ) : null}
        </div>
      </div>
    </div>
      {confirmOpen && available ? (
        <ConfirmDialog
          danger
          title={confirmTitle(writeOff)}
          message={(
            <>
              {confirmIntro()}
              <span className="serial-keep__confirm-codes">
                {confirmCodes(dropped).shown.map((code) => <span key={code}>{code}</span>)}
                {confirmCodes(dropped).more ? <span className="serial-keep__confirm-more">{confirmCodes(dropped).more}</span> : null}
              </span>
              {confirmOutro(keep)}
            </>
          )}
          confirmText={confirmButton(writeOff)}
          cancelText="Go back"
          onConfirm={() => void confirmKeep()}
          onCancel={() => setConfirmOpen(false)}
        />
      ) : null}
    </>
  );
}
