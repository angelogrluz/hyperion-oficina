"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  consumableGroupUnitCost,
  deleteConsumableGroup,
  readConsumableGroups,
  saveConsumableGroup,
  subscribeConsumableGroups,
  type ConsumableGroup,
  type ConsumableGroupItem,
} from "@/lib/consumable-groups";
import { includesSearch, parseDecimal, priceWithVat } from "@/lib/domain";
import { formatEUR, formatQty } from "@/lib/format";

export type ConsumableArticleOption = {
  id: string;
  ref: string;
  description: string;
  costPrice: number;
  stockQty: number;
  family?: string;
};

type Draft = {
  id: string;
  name: string;
  ref: string;
  fixedPrice: string;
  vatRate: string;
  items: ConsumableGroupItem[];
};

function blankDraft(): Draft {
  return {
    id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `cg-${Date.now()}`,
    name: "",
    ref: "CONS",
    fixedPrice: "",
    vatRate: "23",
    items: [],
  };
}

function toDraft(group: ConsumableGroup): Draft {
  return {
    id: group.id,
    name: group.name,
    ref: group.ref || "CONS",
    fixedPrice: String(group.fixedPrice).replace(".", ","),
    vatRate: String(group.vatRate).replace(".", ","),
    items: group.items.map((item) => ({ ...item })),
  };
}

export function ConsumableGroupsDialog({
  open,
  onOpenChange,
  articles,
  onInsert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  articles: ConsumableArticleOption[];
  onInsert?: (group: ConsumableGroup) => void;
}) {
  const groups = useSyncExternalStore(subscribeConsumableGroups, readConsumableGroups, readConsumableGroups);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [articleQuery, setArticleQuery] = useState("");
  const [selectedArticleId, setSelectedArticleId] = useState("");
  const [itemQty, setItemQty] = useState("1");
  const [error, setError] = useState<string | null>(null);

  const filteredArticles = useMemo(() => {
    const q = articleQuery.trim();
    const list = q
      ? articles.filter((a) => includesSearch(a.ref, q) || includesSearch(a.description, q) || includesSearch(a.family ?? "", q))
      : articles;
    return list.slice(0, 12);
  }, [articles, articleQuery]);

  function startNew() {
    setEditing(blankDraft());
    setArticleQuery("");
    setSelectedArticleId("");
    setItemQty("1");
    setError(null);
  }

  function startEdit(group: ConsumableGroup) {
    setEditing(toDraft(group));
    setArticleQuery("");
    setSelectedArticleId("");
    setItemQty("1");
    setError(null);
  }

  function addItemToDraft() {
    if (!editing) return;
    const article = articles.find((a) => a.id === selectedArticleId) ?? (filteredArticles.length === 1 ? filteredArticles[0] : null);
    if (!article) {
      setError("Escolhe um artigo do stock para associar ao grupo.");
      return;
    }
    const qty = parseDecimal(itemQty);
    if (qty === null || qty <= 0) {
      setError("A quantidade do artigo tem de ser superior a zero.");
      return;
    }
    setEditing((current) => {
      if (!current) return current;
      const existing = current.items.find((i) => i.articleId === article.id);
      const items = existing
        ? current.items.map((i) => (i.articleId === article.id ? { ...i, quantity: Math.round((i.quantity + qty) * 100) / 100 } : i))
        : [...current.items, { articleId: article.id, ref: article.ref, description: article.description, quantity: qty }];
      return { ...current, items };
    });
    setArticleQuery("");
    setSelectedArticleId("");
    setItemQty("1");
    setError(null);
  }

  function removeItemFromDraft(articleId: string) {
    setEditing((current) => (current ? { ...current, items: current.items.filter((i) => i.articleId !== articleId) } : current));
  }

  function saveDraft() {
    if (!editing) return;
    const name = editing.name.trim();
    if (name.length < 2) {
      setError("Indica o nome do grupo de consumíveis.");
      return;
    }
    const fixedPrice = parseDecimal(editing.fixedPrice);
    const vatRate = parseDecimal(editing.vatRate);
    if (fixedPrice === null || fixedPrice < 0) {
      setError("Indica um preço fixo válido (s/ IVA).");
      return;
    }
    if (vatRate === null || vatRate < 0 || vatRate > 100) {
      setError("IVA inválido.");
      return;
    }
    if (editing.items.length === 0) {
      setError("Adiciona pelo menos um artigo de stock ao grupo.");
      return;
    }
    saveConsumableGroup({
      id: editing.id,
      name,
      ref: editing.ref.trim().toUpperCase() || "CONS",
      fixedPrice,
      vatRate,
      items: editing.items,
    });
    setEditing(null);
    setError(null);
  }

  const draftCost = editing ? consumableGroupUnitCost({ items: editing.items }, articles) : 0;
  const draftPriceNum = editing ? (parseDecimal(editing.fixedPrice) ?? 0) : 0;
  const draftVatNum = editing ? (parseDecimal(editing.vatRate) ?? 23) : 23;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) { setEditing(null); setError(null); } onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="dialogo-grupos-consumiveis">
        <DialogHeader>
          <DialogTitle className="text-[22px]">Grupos de consumíveis</DialogTitle>
          <DialogDescription className="text-[15px]">
            Cria grupos de artigos com preço fixo. Ao inserir o grupo numa obra, todos os artigos associados saem do stock, mas na fatura aparece só uma linha com o nome e o preço fixo do grupo.
          </DialogDescription>
        </DialogHeader>

        {editing ? (
          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-12">
              <label className="grid gap-1 text-[16px] font-medium sm:col-span-6">
                Nome do grupo (aparece na fatura)
                <Input
                  data-testid="grupo-nome"
                  value={editing.name}
                  placeholder="Ex.: Consumíveis de oficina"
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="h-10 text-[16px]"
                />
              </label>
              <label className="grid gap-1 text-[16px] font-medium sm:col-span-2">
                Ref.
                <Input
                  data-testid="grupo-ref"
                  value={editing.ref}
                  placeholder="CONS"
                  onChange={(e) => setEditing({ ...editing, ref: e.target.value.toUpperCase() })}
                  className="h-10 font-mono text-[16px] uppercase"
                />
              </label>
              <label className="grid gap-1 text-[16px] font-medium sm:col-span-2">
                Preço fixo s/IVA
                <Input
                  data-testid="grupo-preco"
                  value={editing.fixedPrice}
                  inputMode="decimal"
                  placeholder="12,00"
                  onChange={(e) => setEditing({ ...editing, fixedPrice: e.target.value })}
                  className="h-10 text-[16px]"
                />
              </label>
              <label className="grid gap-1 text-[16px] font-medium sm:col-span-2">
                IVA %
                <Input
                  data-testid="grupo-iva"
                  value={editing.vatRate}
                  inputMode="decimal"
                  onChange={(e) => setEditing({ ...editing, vatRate: e.target.value })}
                  className="h-10 text-[16px]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--mist)] px-3 py-2 text-[15px]">
              <span>PVP c/ IVA na fatura: <strong>{formatEUR(priceWithVat(draftPriceNum, draftVatNum))}</strong></span>
              <span>Custo total dos artigos: <strong>{formatEUR(draftCost)}</strong></span>
            </div>

            <div className="grid gap-2 rounded-lg border border-[var(--line)] p-3">
              <p className="text-[16px] font-semibold">Artigos de stock associados</p>
              <div className="grid gap-2 sm:grid-cols-12">
                <div className="relative sm:col-span-7">
                  <Input
                    data-testid="grupo-artigo-busca"
                    value={articleQuery}
                    placeholder="Procurar artigo por ref. ou descrição…"
                    onChange={(e) => { setArticleQuery(e.target.value); setSelectedArticleId(""); }}
                    className="h-10 text-[16px]"
                  />
                  {articleQuery.trim() && !selectedArticleId ? (
                    <div className="absolute z-40 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-[var(--line)] bg-white shadow-lg">
                      {filteredArticles.map((art) => (
                        <button
                          key={art.id}
                          type="button"
                          onClick={() => { setSelectedArticleId(art.id); setArticleQuery(`${art.ref} — ${art.description}`); }}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[15px] hover:bg-[var(--mist)]"
                        >
                          <span className="truncate"><strong className="font-mono">{art.ref}</strong> {art.description}</span>
                          <span className="shrink-0 text-[13px] text-[var(--steel)]">Stock {formatQty(art.stockQty)}</span>
                        </button>
                      ))}
                      {!filteredArticles.length ? <p className="px-3 py-2 text-[14px] text-[var(--steel)]">Sem artigos encontrados.</p> : null}
                    </div>
                  ) : null}
                </div>
                <Input
                  data-testid="grupo-artigo-qtd"
                  value={itemQty}
                  inputMode="decimal"
                  placeholder="Qtd"
                  onChange={(e) => setItemQty(e.target.value)}
                  className="h-10 text-[16px] sm:col-span-2"
                />
                <Button type="button" data-testid="grupo-adicionar-artigo" variant="outline" className="h-10 text-[15px] sm:col-span-3" onClick={addItemToDraft}>
                  <Plus className="mr-1 size-4" /> Adicionar
                </Button>
              </div>

              {editing.items.length > 0 ? (
                <ul className="mt-1 divide-y divide-[var(--line)] rounded border border-[var(--line)]">
                  {editing.items.map((item) => (
                    <li key={item.articleId} className="flex items-center justify-between gap-2 px-3 py-2 text-[15px]">
                      <div className="min-w-0">
                        <span className="font-mono font-semibold">{item.ref}</span>{" "}
                        <span>{item.description}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-semibold tabular-nums">× {formatQty(item.quantity)}</span>
                        <button
                          type="button"
                          aria-label={`Remover ${item.description}`}
                          onClick={() => removeItemFromDraft(item.articleId)}
                          className="rounded p-1 text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[14px] text-[var(--steel)]">Ainda sem artigos associados.</p>
              )}
            </div>

            {error ? <p className="text-[15px] font-medium text-red-700" role="alert">{error}</p> : null}

            <DialogFooter>
              <Button type="button" variant="outline" className="h-10 text-[16px]" onClick={() => { setEditing(null); setError(null); }}>Voltar</Button>
              <Button type="button" data-testid="guardar-grupo-consumivel" className="h-10 bg-[var(--glow)] text-[16px] hover:bg-[var(--glow-deep)]" onClick={saveDraft}>
                Guardar grupo
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="grid gap-3">
            <div className="flex justify-end">
              <Button type="button" data-testid="novo-grupo-consumivel" className="h-10 bg-[var(--glow)] text-[16px] hover:bg-[var(--glow-deep)]" onClick={startNew}>
                <Plus className="mr-1 size-4" /> Novo grupo de consumíveis
              </Button>
            </div>

            {groups.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[var(--line)] p-6 text-center text-[16px] text-[var(--steel)]">
                Ainda não tens grupos de consumíveis configurados. Clica em «Novo grupo de consumíveis» para criar o primeiro.
              </p>
            ) : (
              <ul className="grid gap-2">
                {groups.map((group) => {
                  const cost = consumableGroupUnitCost(group, articles);
                  return (
                    <li key={group.id} className="rounded-xl border border-[var(--line)] bg-white p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-[18px] font-semibold text-[var(--charcoal)]">
                            <span className="mr-2 rounded bg-[var(--mist)] px-1.5 py-0.5 font-mono text-[14px]">{group.ref}</span>
                            {group.name}
                          </p>
                          <p className="mt-0.5 text-[15px] text-[var(--steel)]">
                            Preço fixo: <strong className="text-[var(--charcoal)]">{formatEUR(group.fixedPrice)}</strong> s/IVA ({formatEUR(priceWithVat(group.fixedPrice, group.vatRate))} c/IVA {group.vatRate}%) · Custo stock: {formatEUR(cost)}
                          </p>
                          <p className="mt-1 text-[14px] text-[var(--steel)]">
                            Artigos ({group.items.length}): {group.items.map((i) => `${formatQty(i.quantity)}× ${i.description || i.ref}`).join(" · ")}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {onInsert ? (
                            <Button
                              type="button"
                              size="sm"
                              className="h-9 bg-[var(--glow)] text-[15px] hover:bg-[var(--glow-deep)]"
                              onClick={() => { onInsert(group); onOpenChange(false); }}
                            >
                              Inserir na obra
                            </Button>
                          ) : null}
                          <Button type="button" size="sm" variant="outline" className="h-9 text-[15px]" onClick={() => startEdit(group)}>
                            <Pencil className="mr-1 size-3.5" /> Editar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-9 text-red-700 hover:bg-red-50"
                            aria-label={`Apagar ${group.name}`}
                            onClick={() => deleteConsumableGroup(group.id)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" className="h-10 text-[16px]" onClick={() => onOpenChange(false)}>Fechar</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
