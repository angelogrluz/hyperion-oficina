"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { groupSearchHits, searchWorkshop, type SearchCatalog, type SearchHit } from "@/lib/global-search";

const CatalogContext = createContext<SearchCatalog | null>(null);

export function GlobalSearchProvider({ catalog, children }: { catalog: SearchCatalog | null; children: ReactNode }) {
  return <CatalogContext.Provider value={catalog}>{children}</CatalogContext.Provider>;
}

export function GlobalSearchBar() {
  const catalog = useContext(CatalogContext);
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => (catalog ? searchWorkshop(catalog, query) : []), [catalog, query]);
  const groups = useMemo(() => groupSearchHits(hits), [hits]);
  const typed = query.trim();
  const showList = open && typed.length > 0;

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, []);

  function go(hit: SearchHit) {
    setQuery("");
    setOpen(false);
    setHighlight(0);
    router.push(hit.href);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && hits.length) {
      event.preventDefault();
      setOpen(true);
      setHighlight((current) => (current + 1) % hits.length);
    } else if (event.key === "ArrowUp" && hits.length) {
      event.preventDefault();
      setHighlight((current) => (current - 1 + hits.length) % hits.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!typed) return;
      const chosen = hits[highlight] ?? hits[0];
      if (chosen) go(chosen);
    } else if (event.key === "Escape") {
      if (query) setQuery("");
      setOpen(false);
    }
  }

  let index = -1;

  return (
    <div ref={rootRef} className="relative ml-auto min-w-0 flex-1 md:max-w-sm">
      <div className="relative w-full">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-[var(--muted-text)]" />
        <Input
          value={query}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); setHighlight(0); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Pesquisar fatura, obra, cliente ou matrícula"
          aria-label="Pesquisar"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          data-testid="pesquisa-global"
          className="h-9 border-[var(--line)] bg-[var(--paper)] pl-8 text-[17px]"
        />
      </div>
      {showList ? (
        <div
          id={listId}
          role="listbox"
          data-testid="pesquisa-resultados"
          className="absolute top-[calc(100%+4px)] right-0 left-0 z-50 max-h-[min(24rem,70vh)] overflow-y-auto rounded-lg border border-[var(--line)] bg-white py-1 shadow-lg"
        >
          {groups.length === 0 ? (
            <p className="px-3 py-2 text-[16px] text-[var(--muted-text)]">Sem resultados para «{typed}».</p>
          ) : groups.map((group) => (
            <div key={group.group} data-testid={`pesquisa-grupo-${group.group}`}>
              <p className="px-3 pt-2 pb-1 text-[13px] font-semibold tracking-wide text-[var(--muted-text)] uppercase">{group.label}</p>
              {group.hits.map((hit) => {
                index += 1;
                const current = index;
                return (
                  <button
                    key={hit.id}
                    type="button"
                    role="option"
                    aria-selected={highlight === current}
                    data-testid="pesquisa-resultado"
                    onMouseEnter={() => setHighlight(current)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => go(hit)}
                    className={`grid w-full px-3 py-1.5 text-left ${highlight === current ? "bg-[var(--mist)]" : ""}`}
                  >
                    <span className="text-[16px] font-semibold">{hit.title}</span>
                    {hit.detail ? <span className="text-[14px] text-[var(--muted-text)]">{hit.detail}</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
