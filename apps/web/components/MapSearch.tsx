'use client';

import { useId, useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  searchResources,
  type MapResource,
  type PlaceCategory,
} from '../lib/resources';

const KIND_LABEL: Record<string, string> = {
  hospital: 'Animal hospital',
  clinic: 'Animal clinic',
  ngo: 'Animal NGO',
  adoption: 'Adoption centre',
  ambulance: 'Animal ambulance',
  other: 'Animal help',
};

const PILL_GLYPH: Record<string, string> = { hospital: 'H', clinic: 'C', ngo: 'N', adoption: 'R', ambulance: 'A' };

/** Search box over the places directory plus a row of category pills. Pure UI: the map owns the data and the actions. */
export default function MapSearch({
  resources,
  category,
  onCategory,
  onPick,
}: {
  resources: MapResource[];
  category: PlaceCategory;
  onCategory: (c: PlaceCategory) => void;
  onPick: (r: MapResource, input: HTMLElement) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = useMemo(() => searchResources(resources, query), [resources, query]);
  const showList = open && query.trim() !== '';

  const pick = (r: MapResource) => {
    setOpen(false);
    setQuery(r.name);
    if (inputRef.current) onPick(r, inputRef.current);
  };
  const clear = () => {
    setQuery('');
    setActive(-1);
    setOpen(false);
    inputRef.current?.focus();
  };

  const emptyMessage = CATEGORIES.find((c) => c.key === category)?.empty ?? '';
  const categoryHasPlaces = category === 'all' || resources.some((r) => r.type === category);

  return (
    <div className="map-search">
      <div className="search-box">
        <svg className="search-icon" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M13 13l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label="Search hospitals, clinics and NGOs"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          placeholder="Search hospitals, clinics, NGOs…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && results.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActive((a) => (a + 1) % results.length);
            } else if (e.key === 'ArrowUp' && results.length > 0) {
              e.preventDefault();
              setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const r = results[active >= 0 ? active : 0];
              if (r) pick(r);
            } else if (e.key === 'Escape' && query !== '') {
              e.preventDefault();
              e.stopPropagation();
              clear();
            }
          }}
        />
        {query !== '' && (
          <button type="button" className="search-clear" aria-label="Clear search" onClick={clear}>
            <span aria-hidden="true">×</span>
          </button>
        )}
        <ul id={listId} role="listbox" className="search-results" hidden={!showList} aria-label="Matching places">
          {results.map((r, i) => (
            <li
              key={r.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(r)}
            >
              <span className="result-name">{r.name}</span>
              <span className="result-meta">{[KIND_LABEL[r.type] ?? KIND_LABEL.other, r.address].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
          {results.length === 0 && (
            <li role="presentation" className="search-none">
              No places match “{query.trim()}”.
            </li>
          )}
        </ul>
      </div>

      <div className="pill-row" role="group" aria-label="Show places">
        {CATEGORIES.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className="pill"
            aria-pressed={category === key}
            onClick={() => onCategory(category === key && key !== 'all' ? 'all' : key)}
          >
            {key !== 'all' && (
              <span className="pill-badge" data-type={key} aria-hidden="true">
                {PILL_GLYPH[key] ?? ''}
              </span>
            )}
            {label}
          </button>
        ))}
      </div>
      <p role="status" className="pill-note">
        {category !== 'all' && !categoryHasPlaces ? emptyMessage : ''}
      </p>
    </div>
  );
}
