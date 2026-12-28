"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";
import { convertQuote, issueInvoice, issueQuote, markOrderInvoicedExternal, markOrderPaid, restoreAfterFailedInvoice, saveOrder, saveQuote } from "@/app/actions/documents";
import { isAdmin } from "@/lib/user-settings";
import { consumerLimitError } from "@/lib/consumidor";
import { lookupPlate } from "@/app/actions/plates";
import { commitStockEntry, removeStockEntry } from "@/app/actions/purchases";
import { ensureConsumidorFinal, saveClient, saveSupplier, saveVehicle } from "@/app/actions/records";
import { moveSymptoms, readStockLinks, startNewSheetRequirements, writeStockLink, type CachedClient } from "@/lib/browser-cache";
import { DRAFT_SYMPTOMS_ID } from "@/lib/symptom-drafts";
import { moveDraftDeliveryPromise, startNewSheetDeliveryPromise } from "@/lib/delivery-promises";
import { clearDraftInvoiceObservations, promoteDraftInvoiceObservations } from "@/lib/invoice-observations";
import { consumableGroupUnitCost, isConsumableGroupEntry, isPurchaseStockLink, toConsumableGroupEntry, type ConsumableGroup, type LineStockMeta } from "@/lib/consumable-groups";
import { controlClass, Field, Select } from "@/components/field";
import { FolhaView } from "@/components/folha-view";
import { ClientPicker } from "@/components/client-picker";
import { NewClientDialog, type ClientForm } from "@/components/sheet-dialogs";
import type { ClientSeed } from "@/lib/client-search";
import { LineGrid } from "@/components/line-grid";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { isConsumidorFinal, vehicleClientForSheet } from "@/lib/consumidor";
import { isCreditPayment, paymentsForClient, receiptCanBePrinted } from "@/lib/moloni/service";
import { CREDIT_CLIENTS_KEY, creditClientsSnapshot, creditOfferedFor, subscribeCreditClients } from "@/lib/client-credit";
import { clearSheetDraft, discardNewSheetDraft, readSheetDraft, writeSheetDraft, type SheetDraft } from "@/lib/sheet-draft";
import { markUnsaved, registerSaveFlush } from "@/lib/unsaved";
import { reconcileEcolubLines } from "@/lib/ecolub-lines";
import { ECOLUB_REF, defaultMargin, ecolubLitres, includesSearch, isOilArticle, isServiceArticle, lineAmounts, normalizeArticleDescription, normalizeNif, normalizePlate, parseDecimal, platesMatch, salePrice, sumTotals } from "@/lib/domain";
import { ecolubDefaults } from "@/src/config";
import { labourUnitPrice, readPriceSettings } from "@/lib/price-settings";
import { readCompanySettings } from "@/lib/company-settings";
import { readEcolubRate, subscribeEcolubRate } from "@/lib/ecolub-settings";
import type { StockLink } from "@/lib/stock-entry";
import { formatEUR, formatQty, lisbonParts } from "@/lib/format";
import { APPROVAL_LABEL, normalizeApproval, type Approval } from "@/lib/approval";
import { FUELS, ORDER_STATUSES, QUOTE_STATUSES, orderStatusLabel } from "@/lib/labels";
import { workshopPath } from "@/lib/workshop-slug";
import { officialDocumentPdf, pdfTab } from "@/browser/src/moloni";
import { readCloudUser } from "@/browser/src/cloud";
import { guessLineKind } from "@/lib/line-kinds";
import { billingSummary, refreshBillingState, useBillingState } from "@/browser/src/billing-status";
import { rememberOfficialDocument, restoreOrderStockOnCancel } from "@/browser/src/store";
import { CLOSE_REASONS, CLOSE_REASON_LABEL, canCancelOrder, orderClosesSnapshot, readOrderClose, setOrderClose, subscribeOrderCloses, type CloseReason } from "@/lib/order-close";

export type EditorArticle = {
  id: string;
  ref: string;
  description: string;
  costPrice: number;
  marginPercent: number;
  vatRate: number;
  stockQty: number;
  family?: string;
  isOil?: boolean;
};

export type EditorClient = {
  id: string;
  name: string;
  nif: string;
  phone?: string;
  email?: string;
  address?: string;
  postalCode?: string;
  city?: string;
  notes?: string;
};
export type EditorVehicle = {
  id: string;
  clientId: string | null;
  plate: string;
  brand: string;
  model: string;
  version: string;
  year: number | null;
  vin: string;
  engine: string;
  engineCode?: string;
  oil?: string;
  nextInspection?: string;
  nextService?: string;
  km: number;
  fuel: string;
};

type Line = {
  key: string;
  kind: "mao_de_obra" | "peca" | "servico" | "servico_externo";
  description: string;
  quantity: string;
  unitPrice: string;
  unitCost: string;
  discount: string;
  vatRate: string;
  note: string;
  articleId: string | null;
  ref: string;
  stockEntry?: LineStockMeta;
};

function num(value: number) {
  return String(value).replace(".", ",");
}

function sameNumber(a: unknown, b: unknown) {
  const x = parseDecimal(String(a ?? "")) ?? 0;
  const y = parseDecimal(String(b ?? "")) ?? 0;
  return Math.abs(x - y) < 1e-9;
}

function draftMatchesSaved(
  draft: Record<string, any>,
  initial: { clientId: string; vehicleId: string; km: string; kmOut?: string; problem: string; notes: string; status: string; approval?: string; dateIn: string; lines: Line[] },
  vehicle: Record<string, any> | undefined,
) {
  const text = (value: unknown) => String(value ?? "").trim();
  if (text(draft.clientId) !== text(initial.clientId) || text(draft.vehicleId) !== text(initial.vehicleId)) return false;
  if (!sameNumber(draft.km, initial.km) || text(draft.kmOut) !== text(initial.kmOut)) return false;
  if (text(draft.problem) !== text(initial.problem) || text(draft.notes) !== text(initial.notes)) return false;
  if (text(draft.status) !== text(initial.status) || text(draft.approval || "aguarda") !== text(initial.approval || "aguarda")) return false;
  if (text(draft.dateIn) !== text(initial.dateIn)) return false;
  for (const field of ["plate", "brand", "model", "version", "vin", "engine", "engineCode", "oil", "nextInspection", "nextService", "fuel"]) {
    if (draft[field] != null && text(draft[field]) !== text(vehicle?.[field])) return false;
  }
  const lines = Array.isArray(draft.lines) ? (draft.lines as Line[]) : [];
  if (lines.length !== initial.lines.length) return false;
    return lines.every((line, index) => {
    const saved = initial.lines[index];
    return line.kind === saved.kind && text(line.description) === text(saved.description) && text(line.ref) === text(saved.ref)
      && text(line.note) === text(saved.note) && sameNumber(line.quantity, saved.quantity) && sameNumber(line.unitPrice, saved.unitPrice)
      && sameNumber(line.unitCost, saved.unitCost) && sameNumber(line.discount, saved.discount) && sameNumber(line.vatRate, saved.vatRate)
      && text(isPurchaseStockLink(line.stockEntry) ? line.stockEntry.purchaseLineId : isConsumableGroupEntry(line.stockEntry) ? line.stockEntry.groupId : "") === text(isPurchaseStockLink(saved.stockEntry) ? saved.stockEntry.purchaseLineId : isConsumableGroupEntry(saved.stockEntry) ? saved.stockEntry.groupId : "");
  });
}

function reorderSheetLines(lines: Line[], dragKey: string, beforeKey: string | null) {
  const index = lines.findIndex((line) => line.key === dragKey);
  if (index < 0) return lines;
  const line = lines[index];
  const next = lines[index + 1];
  const previous = lines[index - 1];
  const block = line.ref.toUpperCase() === ECOLUB_REF && previous && line.note === `eco:${previous.key}`
    ? [previous.key, line.key]
    : next && next.ref.toUpperCase() === ECOLUB_REF && next.note === `eco:${line.key}`
      ? [line.key, next.key]
      : [line.key];
  let target = beforeKey;
  const targetLine = lines.find((item) => item.key === beforeKey);
  if (targetLine && targetLine.ref.toUpperCase() === ECOLUB_REF && targetLine.note.startsWith("eco:")) {
    target = targetLine.note.slice(4);
  }
  if (target && block.includes(target)) return lines;
  const moving = block.map((key) => lines.find((item) => item.key === key)).filter((item): item is Line => Boolean(item));
  const rest = lines.filter((item) => !block.includes(item.key));
  const at = target ? rest.findIndex((item) => item.key === target) : rest.length;
  if (at < 0) return lines;
  rest.splice(at, 0, ...moving);
  const unchanged = rest.length === lines.length && rest.every((item, position) => item.key === lines[position]?.key);
  return unchanged ? lines : rest;
}

/**
 * The «Faturar» dialog lives outside the editor instance. Every save gives the order a new
 * updatedAt, and the order screen remounts the editor on that key; component state would lose the
 * open dialog, the chosen payment and any error. Keyed by order id so a remount keeps it open.
 */
type InvoiceDialogState = { payment: string; error: string | null; busy: boolean };
const invoiceDialogs = new Map<string, InvoiceDialogState>();
const invoiceDialogListeners = new Set<() => void>();
const invoiceDialogMounts = new Map<string, number>();

function writeInvoiceDialog(key: string, next: InvoiceDialogState | null) {
  if (next) {
    for (const other of [...invoiceDialogs.keys()]) if (other !== key) invoiceDialogs.delete(other);
    invoiceDialogs.set(key, next);
  } else if (invoiceDialogs.has(key)) {
    invoiceDialogs.delete(key);
  } else {
    return;
  }
  for (const listener of invoiceDialogListeners) listener();
}

function subscribeInvoiceDialog(listener: () => void) {
  invoiceDialogListeners.add(listener);
  return () => {
    invoiceDialogListeners.delete(listener);
  };
}

function useInvoiceDialog(key: string) {
  const state = useSyncExternalStore(subscribeInvoiceDialog, () => invoiceDialogs.get(key) ?? null, () => null);
  useEffect(() => {
    invoiceDialogMounts.set(key, (invoiceDialogMounts.get(key) ?? 0) + 1);
    return () => {
      invoiceDialogMounts.set(key, (invoiceDialogMounts.get(key) ?? 1) - 1);
      // A remount mounts the new editor right away; only forget the dialog when the order is really closed.
      window.setTimeout(() => {
        if (!invoiceDialogMounts.get(key)) writeInvoiceDialog(key, null);
      }, 0);
    };
  }, [key]);
  return state;
}

export function DocumentEditor({
  mode,
  documentId,
  number,
  savedStatus,
  locked,
  canReissue = false,
  labourRate,
  clients,
  vehicles,
  articles: initialArticles,
  suppliers = [],
  initial,
  invoice,
  quoteNumber,
  quoteUrl,
  invoiceUrl,
  documentLookup = null,
  creditNoteHref,
  creditNotes = [],
  paid = false,
  paymentMethod = null,
  invoiceProvider = null,
  orderHref,
  userName = "Admin",
  printHref,
}: {
  mode: "order" | "quote";
  documentId?: string;
  number?: string;
  savedStatus: string;
  locked: boolean;
  /** True only when the active invoice already has a credit note, allowing edits and issuing a replacement invoice. */
  canReissue?: boolean;
  labourRate: number;
  clients: EditorClient[];
  vehicles: EditorVehicle[];
  articles: EditorArticle[];
  suppliers?: { id: string; name: string }[];
  invoice?: { number: string; provider: string } | null;
  quoteNumber?: string | null;
  quoteUrl?: string | null;
  invoiceUrl?: string | null;
  documentLookup?: { mode: "importado" | "certificado"; companyId: string; number: string; documentId?: string | null; httpsUrl?: string | null } | null;
  /** «Nota de crédito» page for an issued invoice, and the credit notes already issued for it. */
  creditNoteHref?: string;
  creditNotes?: Array<{ id: string; number: string; total: number; href: string }>;
  paid?: boolean;
  paymentMethod?: string | null;
  invoiceProvider?: string | null;
  orderHref?: string | null;
  userName?: string;
  printHref?: string;
  initial: {
    clientId: string;
    vehicleId: string;
    dateIn: string;
    dateOut: string;
    validUntil: string;
    km: string;
    kmOut?: string;
    problem: string;
    notes: string;
    status: string;
    approval?: string;
    approvalAt?: string | null;
    lines: Line[];
  };
}) {
  const router = useRouter();
  const keepSaved = locked || (invoice?.provider ?? "").toLowerCase() === "importado";
  // A leftover local draft identical to what is saved is not «unsaved»: ignore (and drop) it.
  // A new obra («Nova ordem») always starts empty: leftover «nova» drafts are dropped, never restored
  // (otherwise a just-saved obra would reappear and its stock could be taken twice).
  // The same for the client requirements typed on an earlier sheet that was never created: a new obra starts with none.
  // Once, when the sheet opens (the initializer below runs on every render, this one does not).
  useState(() => {
    if (!documentId) startNewSheetRequirements();
    if (!documentId) startNewSheetDeliveryPromise();
    return true;
  });
  const draft = useRef((() => {
    if (!documentId) {
      discardNewSheetDraft();
      return null;
    }
    const stored = keepSaved ? null : readSheetDraft(documentId);
    if (!stored) return null;
    const base = vehicles.find((vehicle) => vehicle.id === (stored.vehicleId || initial.vehicleId));
    if (draftMatchesSaved(stored, initial, base)) {
      clearSheetDraft(documentId);
      return null;
    }
    return stored;
  })()).current;
  const [clientList, setClientList] = useState(clients);
  const [articleList, setArticleList] = useState(initialArticles);
  const [supplierList, setSupplierList] = useState(suppliers);
  const [vehicleList, setVehicleList] = useState(vehicles);
  const [clientId, setClientId] = useState(draft?.clientId ?? initial.clientId);
  const [consumidorFinal, setConsumidorFinal] = useState(() => isConsumidorFinal(clients.find((client) => client.id === (draft?.clientId ?? initial.clientId))));
  const [previousClientId, setPreviousClientId] = useState("");
  const [vehicleId, setVehicleId] = useState(draft?.vehicleId ?? initial.vehicleId);
  const startingVehicle = vehicles.find((vehicle) => vehicle.id === (draft?.vehicleId || initial.vehicleId));
  const [plate, setPlate] = useState(draft?.plate ?? startingVehicle?.plate ?? "");
  const [brand, setBrand] = useState(draft?.brand ?? startingVehicle?.brand ?? "");
  const [model, setModel] = useState(draft?.model ?? startingVehicle?.model ?? "");
  const [version, setVersion] = useState(draft?.version ?? startingVehicle?.version ?? "");
  const [year, setYear] = useState(yearText(draft?.year ?? startingVehicle?.year));
  const [vin, setVin] = useState(draft?.vin ?? startingVehicle?.vin ?? "");
  const [engine, setEngine] = useState(draft?.engine ?? startingVehicle?.engine ?? "");
  const [engineCode, setEngineCode] = useState(draft?.engineCode ?? startingVehicle?.engineCode ?? "");
  const [oil, setOil] = useState(draft?.oil ?? startingVehicle?.oil ?? "");
  const [nextInspection, setNextInspection] = useState(draft?.nextInspection ?? startingVehicle?.nextInspection ?? "");
  const [nextService, setNextService] = useState(draft?.nextService ?? startingVehicle?.nextService ?? "");
  const [fuel, setFuel] = useState(draft?.fuel ?? (startingVehicle?.fuel || ""));
  const [plateNote, setPlateNote] = useState<string | null>(null);
  const [dateIn, setDateIn] = useState(draft?.dateIn ?? initial.dateIn);
  const [dateOut, setDateOut] = useState(initial.dateOut);
  const [validUntil, setValidUntil] = useState(initial.validUntil);
  const [km, setKm] = useState(draft?.km ?? (initial.km === "0" ? "" : initial.km));
  const [kmOut, setKmOut] = useState(draft?.kmOut ?? initial.kmOut ?? "");
  const [problem, setProblem] = useState(draft?.problem ?? initial.problem);
  const [notes, setNotes] = useState(draft?.notes ?? initial.notes);
  const [status, setStatus] = useState(draft?.status ?? initial.status);
  const [externalOpen, setExternalOpen] = useState(false);
  const [externalNumber, setExternalNumber] = useState("");
  const [externalDate, setExternalDate] = useState("");
  const [externalError, setExternalError] = useState<string | null>(null);
  const [externalPending, setExternalPending] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeReason, setCloseReason] = useState<CloseReason>("finalizada");
  const [closeNote, setCloseNote] = useState("");
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closePending, setClosePending] = useState(false);
  const closesRaw = useSyncExternalStore(subscribeOrderCloses, orderClosesSnapshot, () => "{}");
  const closeRecord = useMemo(() => (mode === "order" && documentId ? readOrderClose(documentId) : null), [mode, documentId, closesRaw]);
  const isCancelledClose = Boolean(closeRecord?.reason === "cancelada" && status === "concluida");
  const [approval, setApproval] = useState<Approval>(normalizeApproval(draft?.approval ?? initial.approval, draft?.status ?? initial.status));
  const [approvalAt, setApprovalAt] = useState<string | null>(draft?.approvalAt ?? initial.approvalAt ?? null);
  const ecolubRate = useSyncExternalStore(subscribeEcolubRate, readEcolubRate, () => ecolubDefaults.rate);
  // «Crédito autorizado» per customer (client record); re-read when it changes here or on another device.
  const creditClients = useSyncExternalStore(subscribeCreditClients, creditClientsSnapshot, () => "{}");
  const [lines, setLines] = useState<Line[]>(() => {
    const saved = new Map(initial.lines.map((line) => [line.key, line]));
    const remembered = readStockLinks();
    return ((draft?.lines as Line[] | undefined) ?? initial.lines).map((line) => {
      const fresh = saved.get(line.key);
      const withRef = line.ref?.trim() || !fresh?.ref ? line : { ...line, ref: fresh.ref, articleId: line.articleId ?? fresh.articleId };
      if (withRef.stockEntry) return withRef;
      const link = remembered[withRef.key];
      return link ? { ...withRef, stockEntry: link } : withRef;
    });
  });
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const [partQuery, setPartQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(Boolean(draft && documentId));
  const [revision, setRevision] = useState(0);
  const unsavedRef = useRef(Boolean(draft && documentId));
  const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty" | "error">(draft && documentId ? "dirty" : "saved");
  const revisionRef = useRef(0);
  const [pending, startTransition] = useTransition();
  const [clientOpen, setClientOpen] = useState(false);
  const [clientSeed, setClientSeed] = useState<ClientSeed | null>(null);
  const [vehicleOpen, setVehicleOpen] = useState(false);
  const invoiceKey = documentId ?? "nova";
  const invoiceDialog = useInvoiceDialog(invoiceKey);
  const invoiceOpen = Boolean(invoiceDialog);
  const payment = invoiceDialog?.payment ?? "";
  const invoiceBusy = Boolean(invoiceDialog?.busy);
  function setInvoiceOpen(open: boolean) {
    if (!open && invoiceDialogs.get(invoiceKey)?.busy) return;
    writeInvoiceDialog(invoiceKey, open ? { payment: invoiceDialogs.get(invoiceKey)?.payment ?? "", error: null, busy: false } : null);
  }
  function setPayment(method: string) {
    const current = invoiceDialogs.get(invoiceKey);
    if (current) writeInvoiceDialog(invoiceKey, { ...current, payment: method, error: null });
  }
  const [issued, setIssued] = useState<string | null>(invoice?.number ?? null);

  // Known before the dialog opens (loaded with the sheet), refreshed in the background when it opens.
  const billing = useBillingState();
  const billingMode = billing.loaded ? billing.mode : null;
  useEffect(() => {
    if (invoiceOpen) void refreshBillingState(true);
  }, [invoiceOpen]);

  const ownedVehicles = vehicleList.filter((vehicle) => vehicle.clientId === clientId);
  const matches = useMemo(() => {
    const query = partQuery.trim();
    return articleList
      .filter((article) => !query || includesSearch(`${article.ref} ${article.description}`, query))
      .slice(0, 8);
  }, [articleList, partQuery]);

  const totals = sumTotals(
    lines.map((line) => ({
      quantity: parseDecimal(line.quantity) ?? 0,
      unitPrice: parseDecimal(line.unitPrice) ?? 0,
      unitCost: parseDecimal(line.unitCost) ?? 0,
      discountPercent: parseDecimal(line.discount) ?? 0,
      vatRate: parseDecimal(line.vatRate) ?? 0,
    })),
  );

  function touch() {
    if (locked) return;
    unsavedRef.current = true;
    revisionRef.current += 1;
    setRevision(revisionRef.current);
    setDirty(true);
    setSaveState("dirty");
    markUnsaved(documentId ?? "folha-nova", true);
  }

  useEffect(() => {
    const id = documentId ?? "folha-nova";
    markUnsaved(id, dirty);
    return () => markUnsaved(id, false);
  }, [dirty, documentId]);

  function updateLine(key: string, patch: Partial<Line>) {
    touch();
    const next = linesRef.current.map((line) => (line.key === key ? { ...line, ...patch } : line));
    linesRef.current = next;
    setLines(next);
  }

  function addLabour() {
    touch();
    setLines((current) => [
      ...current,
      {
        key: crypto.randomUUID(),
        kind: "mao_de_obra",
        description: "",
        quantity: "1",
        unitPrice: readPriceSettings().hourly == null ? "" : num(readPriceSettings().hourly ?? 0),
        unitCost: "0",
        discount: "0",
        vatRate: num(readCompanySettings().defaultVat),
        note: "",
        articleId: null,
        ref: "",
      },
    ]);
  }

  function addPart(article: EditorArticle) {
    touch();
    const next = [
      ...linesRef.current,
      {
        key: crypto.randomUUID(),
        kind: (isServiceArticle(article) ? "servico" : "peca") as Line["kind"],
        description: article.description,
        quantity: "1",
        unitPrice: num(salePrice(article.costPrice, article.marginPercent)),
        unitCost: num(article.costPrice),
        discount: "0",
        vatRate: num(article.vatRate),
        note: "",
        articleId: article.id,
        ref: article.ref,
      },
    ];
    linesRef.current = next;
    setLines(next);
    setPartQuery("");
  }

  function payloadLines() {
    return linesRef.current.map((line) => {
      const quantity = parseDecimal(line.quantity);
      const unitPrice = parseDecimal(line.unitPrice);
      const unitCost = parseDecimal(line.unitCost);
      const discountPercent = parseDecimal(line.discount) ?? 0;
      const vatRate = parseDecimal(line.vatRate);
      if (!line.description.trim() || quantity === null || unitPrice === null || unitCost === null || vatRate === null || discountPercent < 0 || discountPercent > 100) {
        return null;
      }
      return {
        id: line.key,
        kind: line.kind,
        description: line.description.trim(),
        quantity,
        unitPrice,
        unitCost,
        discountPercent,
        vatRate,
        internalNote: line.note ?? "",
        articleId: line.articleId,
        ref: line.ref.trim(),
        stockEntry: line.kind === "peca" ? line.stockEntry ?? null : null,
      };
    });
  }

  function fillVehicle(vehicle: EditorVehicle | undefined) {
    if (!vehicle) {
      setPlate("");
      setBrand("");
      setModel("");
      setVersion("");
      setYear("");
      setVin("");
      setEngine("");
      setEngineCode("");
      setOil("");
      setNextInspection("");
      setNextService("");
      setFuel("");
      return;
    }
    setPlate(vehicle.plate);
    setBrand(vehicle.brand);
    setModel(vehicle.model);
    setVersion(vehicle.version);
    setYear(yearText(vehicle.year));
    setVin(vehicle.vin);
    setEngine(vehicle.engine);
    setEngineCode(vehicle.engineCode ?? "");
    setOil(vehicle.oil ?? "");
    setNextInspection(vehicle.nextInspection ?? "");
    setNextService(vehicle.nextService ?? "");
    setFuel(vehicle.fuel || "");
    // Prefill km from the vehicle only when none was typed yet (never overwrite, never «0»).
    setKm((current) => (current.trim() && current.trim() !== "0" ? current : vehicle.km ? String(vehicle.km) : ""));
  }

  type SaveOptions = { statusOverride?: string; silent?: boolean; navigate?: boolean; approval?: Approval; approvalAt?: string | null };

  function sheetDraft(id: string): SheetDraft {
    return {
      id,
      clientId,
      vehicleId,
      plate,
      brand,
      model,
      version,
      year,
      vin,
      engine,
      engineCode,
      oil,
      fuel,
      km,
      kmOut,
      nextInspection,
      nextService,
      dateIn,
      problem,
      notes,
      status,
      approval,
      approvalAt,
      lines: linesRef.current,
    };
  }

  const draftWriter = useRef(sheetDraft);
  draftWriter.current = sheetDraft;

  async function persist(options?: SaveOptions): Promise<{ ok: true; id: string } | { ok: false }> {
    const kmValue = km.trim() === "" ? 0 : Number(km.replace(/\s/g, ""));
    if (!Number.isInteger(kmValue) || kmValue < 0) {
      setError("Indique os quilómetros em número inteiro.");
      setSaveState("error");
      return { ok: false };
    }
    const kmOutValue = kmOut.trim() === "" ? null : Number(kmOut.replace(/\s/g, ""));
    if (kmOutValue !== null && (!Number.isInteger(kmOutValue) || kmOutValue < 0)) {
      setError("Os kms de saída têm de ser um número inteiro.");
      setSaveState("error");
      return { ok: false };
    }
    const parsedLines = payloadLines();
    if (parsedLines.some((line) => line === null)) {
      setError("Há linhas com quantidade ou preço inválido.");
      setSaveState("error");
      return { ok: false };
    }
    const nextStatus = options?.statusOverride ?? status;
    const nextApproval = options?.approval ?? approval;
    const nextApprovalAt = options && "approval" in options ? options.approvalAt ?? null : approvalAt;
    if (options?.statusOverride) setStatus(options.statusOverride);
    if (options?.approval) {
      setApproval(options.approval);
      setApprovalAt(nextApprovalAt);
    }
    const seen = revisionRef.current;
    setSaveState("saving");
    let nextVehicleId = vehicleId;
    const normalizedPlate = normalizePlate(plate);
    const knownVehicle = nextVehicleId
      ? vehicleList.find((item) => item.id === nextVehicleId)
      : vehicleList.find((item) => platesMatch(item.plate, normalizedPlate));
    // Only save the vehicle when something about it changed (each save is a full round trip).
    const sheetClient = clientList.find((item) => item.id === clientId) ?? null;
    const vehicleOwnerId = vehicleClientForSheet(knownVehicle?.clientId, sheetClient);
    const vehicleUnchanged = Boolean(knownVehicle)
      && knownVehicle!.plate === (normalizedPlate || knownVehicle!.plate)
      && (knownVehicle!.clientId === (vehicleOwnerId || knownVehicle!.clientId))
      && knownVehicle!.brand === brand && knownVehicle!.model === model && (knownVehicle!.version ?? "") === version
      && yearText(knownVehicle!.year) === yearText(year) && (knownVehicle!.vin ?? "") === vin && (knownVehicle!.engine ?? "") === engine
      && (knownVehicle!.engineCode ?? "") === engineCode && (knownVehicle!.oil ?? "") === oil
      && (knownVehicle!.nextInspection ?? "") === nextInspection && (knownVehicle!.nextService ?? "") === nextService
      && (knownVehicle!.fuel ?? "") === fuel && kmValue <= Number(knownVehicle!.km ?? 0);
    if (vehicleUnchanged) nextVehicleId = knownVehicle!.id;
    else if (normalizedPlate || knownVehicle) {
      const formData = new FormData();
      formData.set("clientId", vehicleOwnerId || knownVehicle?.clientId || "");
      formData.set("plate", normalizedPlate || knownVehicle?.plate || "");
      formData.set("brand", brand);
      formData.set("model", model);
      formData.set("version", version);
      formData.set("year", yearText(year));
      formData.set("vin", vin);
      formData.set("engine", engine);
      formData.set("engineCode", engineCode);
      formData.set("oil", oil);
      formData.set("nextInspection", nextInspection);
      formData.set("nextService", nextService);
      formData.set("km", String(kmValue));
      formData.set("fuel", fuel);
      const savedVehicle = await saveVehicle(knownVehicle?.id ?? null, formData);
      if (!savedVehicle.ok) {
        setError(savedVehicle.error);
        setSaveState("error");
        return { ok: false };
      }
      nextVehicleId = savedVehicle.id;
      setVehicleId(savedVehicle.id);
      setVehicleList((current) => {
        const next = {
          id: savedVehicle.id,
          clientId: savedVehicle.clientId,
          plate: savedVehicle.plate,
          brand: savedVehicle.brand,
          model: savedVehicle.model,
          version,
          year: yearText(year) ? Number(yearText(year)) : null,
          vin,
          engine,
          engineCode,
          oil,
          nextInspection,
          nextService,
          km: savedVehicle.km,
          fuel,
        };
        return current.some((item) => item.id === next.id)
          ? current.map((item) => (item.id === next.id ? next : item))
          : [...current, next];
      });
    }
    const body = {
      clientId,
      vehicleId: nextVehicleId,
      km: kmValue,
      kmOut: kmOutValue,
      problem,
      notes,
      status: nextStatus,
      approval: nextApproval,
      approvalAt: nextApprovalAt,
      lines: parsedLines,
    };
    const result =
      mode === "order"
        ? await saveOrder(documentId ?? null, { ...body, dateIn, dateOut })
        : await saveQuote(documentId ?? null, { ...body, date: dateIn, validUntil });
    if (!result.ok) {
      setError(result.error);
      setSaveState("error");
      return { ok: false };
    }
    setError(null);
    const savedId = result.id;
    if (revisionRef.current === seen) {
      unsavedRef.current = false;
      setDirty(false);
      setSaveState("saved");
      clearSheetDraft(documentId ?? "nova");
      clearSheetDraft(savedId);
    } else {
      setSaveState("dirty");
    }
    if ("stock" in result && result.stock) {
      const stock = result.stock as Record<string, number>;
      setArticleList((current) => current.map((article) => (stock[article.id] == null ? article : { ...article, stockQty: stock[article.id] })));
    }
    if (!options?.silent) {
      toast.success(options?.approval ? APPROVAL_LABEL[options.approval] : mode === "order" ? "Ordem guardada." : "Orçamento guardado.");
    }
    // The obra was just created: the requirements typed on its sheet now belong to it, whatever comes next
    // (before, this only happened when the page changed, so a save that stayed on the sheet left them in the draft).
    if (!documentId && mode === "order") moveSymptoms(DRAFT_SYMPTOMS_ID, savedId);
    if (!documentId && mode === "order") moveDraftDeliveryPromise(savedId);
    if (!documentId && mode === "order") promoteDraftInvoiceObservations(savedId);
    if (!documentId && options?.navigate !== false) {
      clearSheetDraft("nova");
      router.push(mode === "order" ? `/ordens/${savedId}` : `/orcamentos/${savedId}`);
    }
    return { ok: true, id: savedId };
  }

  const queue = useRef(Promise.resolve());
  const persistRef = useRef(persist);
  persistRef.current = persist;
  // A background save that has not started yet is reused: it reads the latest state when it runs,
  // so typing/adding lines never piles up one round trip per change.
  const waiting = useRef<Promise<{ ok: true; id: string } | { ok: false }> | null>(null);
  function flush(options?: SaveOptions) {
    const background = options?.silent && options?.navigate === false && !options.statusOverride && !options.approval;
    if (background && waiting.current) return waiting.current;
    let mine: Promise<{ ok: true; id: string } | { ok: false }> | null = null;
    const start = () => {
      if (waiting.current === mine) waiting.current = null;
      return persistRef.current(options);
    };
    const run = queue.current.then(start, start);
    mine = run;
    if (background) waiting.current = run;
    queue.current = run.then(() => undefined, () => undefined);
    return run;
  }
  const flushRef = useRef(flush);
  flushRef.current = flush;

  function save(statusOverride?: string) {
    void flush({ statusOverride, silent: false });
  }

  function chooseApproval(next: Approval) {
    const at = next === "aguarda" ? null : new Date().toISOString();
    setApproval(next);
    setApprovalAt(at);
    touch();
    void flush({ silent: false, navigate: false, approval: next, approvalAt: at });
  }

  useEffect(() => {
    if (locked && documentId) clearSheetDraft(documentId);
  }, [locked, documentId]);

  useEffect(() => {
    if (mode !== "order" || locked || !documentId) return;
    if (revision === 0) return;
    writeSheetDraft(draftWriter.current(documentId));
  }, [revision, documentId, mode, locked]);

  useEffect(() => {
    if (mode !== "order" || !documentId || locked) return;
    if (revision === 0) return;
    const timer = window.setTimeout(() => {
      void flushRef.current({ silent: true, navigate: false });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [revision, documentId, locked, mode]);

  useEffect(() => {
    if (draft && documentId && !locked) {
      revisionRef.current = 1;
      setRevision(1);
    }
    // Restore an unsaved draft once, then the debounce writes it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  useEffect(() => {
    if (mode !== "order") return;
    return registerSaveFlush(async () => {
      if (documentId && unsavedRef.current) writeSheetDraft(draftWriter.current(documentId));
      if (!documentId || locked) return true;
      if (!dirty && revisionRef.current === 0) return true;
      const result = await flushRef.current({ silent: true, navigate: false });
      return result.ok;
    });
  }, [documentId, dirty, locked, mode]);

  useEffect(() => {
    if (mode !== "order") return;
    const flushNow = () => {
      if (documentId && unsavedRef.current) writeSheetDraft(draftWriter.current(documentId));
      if (documentId && !locked && (dirty || revisionRef.current > 0)) {
        void flushRef.current({ silent: true, navigate: false });
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (locked) return;
        if (documentId) flushNow();
        else void flushRef.current({ silent: false });
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", flushNow);
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      flushNow();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", flushNow);
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [documentId, dirty, locked, mode]);

  function lineIsOil(line: Line) {
    if (line.ref.toUpperCase() === ECOLUB_REF) return false;
    const article = articleList.find((item) => item.id === line.articleId) ?? articleList.find((item) => item.ref === line.ref);
    return isOilArticle({
      family: article?.family,
      ref: line.ref || article?.ref,
      description: line.description || article?.description,
      isOil: article?.isOil,
    });
  }

  useEffect(() => {
    if (locked) return;
    setLines((current) => {
      const known = articleList.find((item) => item.ref === ECOLUB_REF);
      const next = reconcileEcolubLines(current, {
        rate: Number(ecolubRate) || 0,
        description: known?.description ?? ecolubDefaults.description,
        articleId: known?.id ?? null,
        isOil: (line) => lineIsOil(line) && ecolubLitres({ description: line.description, ref: line.ref, quantity: parseDecimal(line.quantity) ?? 0 }) > 0,
        quantityFor: (line) => String(ecolubLitres({
          description: line.description,
          ref: line.ref,
          quantity: parseDecimal(line.quantity) ?? 0,
        })).replace(".", ","),
      });
      if (next !== current) linesRef.current = next;
      return next;
    });
  }, [lines, ecolubRate, articleList, locked]);

  function addDraft(draft: {
    description: string;
    ref: string;
    quantity: string;
    unitPrice: string;
    unitCost?: string;
    vatRate?: string;
    articleId?: string | null;
    kind?: "mao_de_obra" | "peca" | "servico" | "servico_externo" | "";
  }) {
    touch();
    const article = draft.articleId
      ? articleList.find((item) => item.id === draft.articleId)
      : articleList.find((item) => item.ref.toLowerCase() === draft.ref.trim().toLowerCase());
    const next = [
      ...linesRef.current,
      article
        ? {
            key: crypto.randomUUID(),
            kind: (isServiceArticle(article) ? "servico" : "peca") as Line["kind"],
            description: normalizeArticleDescription(draft.description || article.description),
            quantity: draft.quantity || "1",
            unitPrice: draft.unitPrice || num(salePrice(article.costPrice, defaultMargin({ family: article.family, ref: article.ref, description: article.description }))),
            unitCost: draft.unitCost || num(article.costPrice),
            discount: "0",
            vatRate: draft.vatRate || num(article.vatRate),
            note: "",
            articleId: article.id,
            ref: article.ref,
          }
        : {
            key: crypto.randomUUID(),
            kind: draft.kind || guessLineKind({ ref: draft.ref, description: draft.description, hasArticle: false }),
            description: draft.description,
            quantity: draft.quantity || "1",
            unitPrice: draft.unitPrice.trim() ? draft.unitPrice : draft.ref.trim() ? num(labourRate) : (labourUnitPrice(draft.description) == null ? "" : num(labourUnitPrice(draft.description) ?? 0)),
            unitCost: draft.unitCost || "0",
            discount: "0",
            vatRate: draft.vatRate?.trim() ? draft.vatRate : num(readCompanySettings().defaultVat),
            note: "",
            articleId: null,
            ref: draft.ref,
          },
    ];
    linesRef.current = next;
    setLines(next);
  }

  async function createClientRecord(data: ClientForm): Promise<{ ok: true } | { ok: false; error: string }> {
    const formData = new FormData();
    formData.set("name", data.name);
    formData.set("nif", data.nif);
    formData.set("phone", data.phone);
    formData.set("email", data.email);
    formData.set("address", data.address);
    formData.set("postalCode", data.postalCode);
    formData.set("city", data.city);
    formData.set("notes", "");
    const result = await saveClient(null, formData);
    if (!result.ok) return result;
    const created = {
      id: result.id,
      name: data.name.trim(),
      nif: normalizeNif(data.nif),
      phone: data.phone.trim(),
      email: data.email.trim().toLowerCase(),
      address: data.address.trim(),
      postalCode: data.postalCode.trim(),
      city: data.city.trim(),
      notes: "",
    };
    setClientList((current) => [...current.filter((item) => item.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name, "pt")));
    setConsumidorFinal(false);
    if (mode !== "order" && created.id !== clientId) setVehicleId("");
    setClientId(created.id);
    setError(null);
    touch();
    return { ok: true };
  }

  function chooseClient(id: string) {
    touch();
    setConsumidorFinal(isConsumidorFinal(clientList.find((item) => item.id === id)));
    setClientId(id);
  }

  const selectedClient = clientList.find((item) => item.id === clientId);
  // «Crédito» appears in «Faturar» only for an identified customer with «Crédito autorizado».
  const creditAllowed = creditOfferedFor({ [CREDIT_CLIENTS_KEY]: JSON.parse(creditClients) }, selectedClient ?? null);
  const invoicePayments = paymentsForClient(creditAllowed);

  // Invoices and receipts are always the official PDF from the invoicing account; never an internal copy.
  async function openOfficial(kind: "fatura" | "recibo") {
    const failed = kind === "recibo"
      ? "Não foi possível abrir o recibo oficial. O programa de faturação pode estar indisponível. Tenta outra vez daqui a pouco."
      : "Não foi possível abrir a fatura oficial. O programa de faturação pode estar indisponível. Tenta outra vez daqui a pouco.";
    const retry = { action: { label: "Tentar outra vez", onClick: () => { void openOfficial(kind); } }, duration: 15000 };
    if (!documentLookup?.number) {
      toast.error(kind === "recibo" ? "Este recibo não tem documento oficial." : "Esta fatura foi simulada sem programa de faturação ligado e não tem documento oficial.");
      return;
    }
    if (kind === "fatura" && documentLookup.httpsUrl) {
      window.open(documentLookup.httpsUrl, "_blank", "noopener");
      return;
    }
    if (!documentLookup.companyId) {
      toast.error(failed, retry);
      return;
    }
    const tab = pdfTab();
    const loading = toast.loading(kind === "recibo" ? "A obter o recibo oficial…" : "A obter a fatura oficial…");
    const result = await officialDocumentPdf({
      companyId: documentLookup.companyId,
      number: documentLookup.number,
      kind,
      documentId: kind === "fatura" ? documentLookup.documentId : null,
      invoiceDocumentId: kind === "recibo" ? documentLookup.documentId : null,
      issueReceipt: kind === "recibo",
      paymentMethod: kind === "recibo" ? paymentMethod : null,
    }).catch(() => ({ found: false as const, url: undefined, documentId: undefined, documentType: undefined }))
      .finally(() => toast.dismiss(loading));
    if (result.found && result.url) {
      if (result.documentId && documentId) void rememberOfficialDocument(documentId, result.documentId, result.documentType ?? "", documentLookup.number);
      tab.show(result.url);
      return;
    }
    tab.close();
    toast.error(failed, retry);
  }

  const sheet = mode === "order";
  if (sheet) {
    return (
      <>
        <FolhaView
          documentId={documentId}
          number={number}
          statusLabel={orderStatusLabel(status)}
          imported={(invoice?.provider ?? "").toLowerCase() === "importado"}
          userName={userName}
          printHref={printHref}
          locked={locked}
          pending={pending}
          client={selectedClient}
          clients={clientList}
          clientId={clientId}
          consumidorFinal={consumidorFinal}
          onConsumidorFinal={(next) => {
            startTransition(async () => {
              if (!next) {
                setConsumidorFinal(false);
                setClientId(previousClientId);
                touch();
                return;
              }
              const result = await ensureConsumidorFinal();
              if (!result.ok) {
                setError(result.error);
                return;
              }
              setClientList((current) => (
                current.some((item) => item.id === result.id)
                  ? current.map((item) => (item.id === result.id ? { ...item, name: result.name, nif: result.nif, address: "" } : item))
                  : [...current, { id: result.id, name: result.name, nif: result.nif, phone: "", email: "", address: "", notes: "" }]
              ));
              setPreviousClientId(isConsumidorFinal(clientList.find((item) => item.id === clientId)) ? previousClientId : clientId);
              setClientId(result.id);
              setConsumidorFinal(true);
              setError(null);
              touch();
            });
          }}
          onClient={chooseClient}
          error={error}
          problem={problem}
          notes={notes}
          dateIn={dateIn}
          lines={lines}
          articles={articleList}
          suppliers={supplierList}
          onCreateClient={createClientRecord}
          vehicles={vehicleList}
          onClearVehicle={() => {
            touch();
            setVehicleId("");
            fillVehicle(undefined);
            setKm("");
            setKmOut("");
            setPlateNote(null);
          }}
          onSaveClient={async (data) => {
            if (!clientId) return { ok: false, error: "Escolha o cliente." };
            const formData = new FormData();
            formData.set("name", data.name);
            formData.set("nif", data.nif);
            formData.set("phone", data.phone);
            formData.set("email", data.email);
            formData.set("address", data.address);
            formData.set("postalCode", data.postalCode);
            formData.set("city", data.city);
            formData.set("notes", data.notes);
            const result = await saveClient(clientId, formData);
            if (!result.ok) return result;
            const saved: CachedClient = {
              name: data.name.trim(),
              nif: normalizeNif(data.nif),
              phone: data.phone.trim(),
              email: data.email.trim().toLowerCase(),
              address: data.address.trim(),
              postalCode: data.postalCode.trim(),
              city: data.city.trim(),
              notes: data.notes.trim(),
            };
            setClientList((current) => current.map((item) => (item.id === clientId ? { ...item, ...saved } : item)));
            return { ok: true };
          }}
          onCreateSupplier={async (name) => {
            const formData = new FormData();
            formData.set("name", name);
            formData.set("nif", "");
            formData.set("phone", "");
            formData.set("email", "");
            formData.set("address", "");
            formData.set("notes", "");
            const result = await saveSupplier(null, formData);
            if (!result.ok) return result;
            setSupplierList((current) => [...current, { id: result.id, name: result.name }].sort((a, b) => a.name.localeCompare(b.name, "pt")));
            return { ok: true, id: result.id, name: result.name };
          }}
          onCommitStock={async (input) => {
            const result = await commitStockEntry({ ...input, lineId: input.lineKey });
            if (!result.ok) return result;
            setArticleList((current) => {
              const next = result.article;
              return current.some((item) => item.id === next.id)
                ? current.map((item) => (item.id === next.id ? { ...item, ...next } : item))
                : [...current, next];
            });
            updateLine(input.lineKey, { stockEntry: result.link, articleId: result.article.id, ref: input.ref });
            writeStockLink(input.lineKey, result.link);
            if (documentId) writeSheetDraft(draftWriter.current(documentId));
            if (documentId && !locked) {
              const saved = await flushRef.current({ silent: true, navigate: false });
              if (!saved.ok) return { ok: false, error: "A entrada de stock foi registada, mas a folha não gravou a ligação. Guarda a obra outra vez." };
            }
            return { ok: true };
          }}
          onRemoveStock={async (lineKey, purchaseLineId) => {
            const result = await removeStockEntry(purchaseLineId);
            if (!result.ok) return result;
            if (result.article) {
              const next = result.article;
              setArticleList((current) => current.map((item) => (item.id === next.id ? { ...item, ...next } : item)));
            }
            updateLine(lineKey, { stockEntry: null });
            writeStockLink(lineKey, null);
            return { ok: true };
          }}
          plate={plate}
          brand={brand}
          model={model}
          version={version}
          year={year}
          vin={vin}
          engine={engine}
          engineCode={engineCode}
          oil={oil}
          fuel={fuel}
          km={km}
          kmOut={kmOut}
          nextInspection={nextInspection}
          nextService={nextService}
          onProblem={(value) => { touch(); setProblem(value); }}
          onNotes={(value) => { touch(); setNotes(value); }}
          onDateIn={(value) => { touch(); setDateIn(value); }}
          onLine={(key, patch) => {
            if (patch.ref === undefined) {
              updateLine(key, patch);
              return;
            }
            const typed = patch.ref.trim();
            const article = articleList.find((item) => item.ref.toLocaleLowerCase("pt-PT") === typed.toLocaleLowerCase("pt-PT"));
            updateLine(key, article
              ? { ...patch, ref: article.ref, articleId: article.id, kind: isServiceArticle(article) ? "servico" : "peca" }
              : { ...patch, ...(typed ? {} : { articleId: null }) });
          }}
          onRemove={(key) => { touch(); setLines((current) => current.filter((item) => item.key !== key && item.note !== `eco:${key}`)); }}
          onReorder={(dragKey, beforeKey) => {
            touch();
            setLines((current) => reorderSheetLines(current, dragKey, beforeKey));
          }}
          onAdd={addDraft}
          onAddConsumableGroup={(group: ConsumableGroup) => {
            const cost = consumableGroupUnitCost(group, articleList);
            setLines((current) => [
              ...current,
              {
                key: crypto.randomUUID(),
                kind: "peca",
                description: group.name,
                quantity: "1",
                unitPrice: num(group.fixedPrice),
                unitCost: num(cost),
                discount: "0",
                vatRate: num(group.vatRate),
                note: "",
                articleId: null,
                ref: group.ref || "CONS",
                stockEntry: toConsumableGroupEntry(group),
              },
            ]);
            setDirty(true);
          }}
          onPlate={(value) => { touch(); setPlate(value); }}
          onBrand={(value) => { touch(); setBrand(value); }}
          onModel={(value) => { touch(); setModel(value); }}
          onVersion={(value) => { touch(); setVersion(value); }}
          onYear={(value) => { touch(); setYear(value); }}
          onVin={(value) => { touch(); setVin(value); }}
          onEngine={(value) => { touch(); setEngine(value); }}
          onEngineCode={(value) => { touch(); setEngineCode(value); }}
          onOil={(value) => { touch(); setOil(value); }}
          onFuel={(value) => { touch(); setFuel(value); }}
          onKm={(value) => { touch(); setKm(value); }}
          onKmOut={(value) => { touch(); setKmOut(value); }}
          onNextInspection={(value) => { touch(); setNextInspection(value); }}
          onNextService={(value) => { touch(); setNextService(value); }}
          onLookup={() => {
            // 1) the workshop's own vehicles; 2) the external lookup, if there is one.
            const own = plate.trim() ? vehicleList.find((item) => platesMatch(item.plate, normalizePlate(plate))) : undefined;
            if (own) {
              touch();
              setError(null);
              setVehicleId(own.id);
              fillVehicle(own);
              if (!clientId && own.clientId) chooseClient(own.clientId);
              else if (clientId && own.clientId && own.clientId !== clientId) {
                const owner = clientList.find((item) => item.id === own.clientId);
                toast.message(`Esta viatura está registada em nome de ${owner?.name ?? "outro cliente"}.`);
              }
              return;
            }
            startTransition(async () => {
              const result = await lookupPlate(plate);
              if (!result.found || !("vehicle" in result) || !result.vehicle) {
                setError(result.message);
                return;
              }
              const found = result.vehicle;
              touch();
              setError(null);
              setPlate(found.plate);
              setBrand(found.brand);
              setModel(found.model);
              setVersion(found.version);
              setYear(yearText(found.year));
              setFuel(found.fuel);
              setEngine(found.engine);
              setVin(found.vin ?? "");
              const known = vehicleList.find((item) => item.plate === normalizePlate(found.plate));
              if (known) setVehicleId(known.id);
            });
          }}
          onSave={save}
          closeRecord={closeRecord}
          onCloseProcess={() => {
            setCloseReason(closeRecord?.reason ?? "finalizada");
            setCloseNote(closeRecord?.note ?? "");
            setCloseError(null);
            setCloseOpen(true);
          }}
          approval={approval}
          approvalAt={approvalAt}
          onApproval={chooseApproval}
          onFlush={() => {
            // Only save on blur when something changed: every save remounts the editor.
            if (documentId && dirty) void flush({ silent: true, navigate: false });
          }}
          isNew={!documentId}
          saveState={saveState}
          onInvoice={() => setInvoiceOpen(true)}
          onQuote={() => {
            startTransition(async () => {
              const saved = await flush({ silent: true, navigate: false });
              if (!saved.ok) return;
              const result = await issueQuote(saved.id);
              if (!result.ok) {
                setError(result.error);
                return;
              }
              toast.success(`Orçamento ${result.documentNumber}`);
              if (!documentId) router.push(`/ordens/${saved.id}`);
            });
          }}
          canInvoice={Boolean(documentId) && !locked && !isCancelledClose && !invoice?.number && status !== "faturada" && savedStatus !== "faturada"}
          canReissue={Boolean(documentId) && canReissue}
          invoiceHint={!documentId ? "Cria a obra para poder faturar." : lines.length === 0 ? "Adiciona linhas para poder faturar." : null}
          hasLines={lines.length > 0}
          billingNote={billingSummary(billing)}
          clientVehicles={clientId ? ownedVehicles.map((item) => ({ id: item.id, plate: item.plate, label: `${item.plate} · ${item.brand} ${item.model}`.trim() })) : []}
          onPickVehicle={(id) => {
            const picked = vehicleList.find((item) => item.id === id);
            if (!picked) return;
            touch();
            setError(null);
            setVehicleId(id);
            fillVehicle(picked);
          }}
          quoteNumber={quoteNumber}
          quoteHref={documentId ? (quoteUrl || `/ordens/${documentId}/orcamento`) : undefined}
          invoiceNumber={invoice?.number ?? null}
          invoiceHref={documentId ? (/^https?:\/\//i.test(invoiceUrl ?? "") && ["importado", "keymaster"].includes((invoice?.provider ?? "").toLowerCase()) ? invoiceUrl ?? undefined : workshopPath(`/ordens/${documentId}/fatura`)) : undefined}
          // «Abrir fatura» opens the in-app official-PDF screen (same as credit notes), via invoiceHref.
          creditNoteHref={invoice && creditNoteHref ? workshopPath(creditNoteHref) : undefined}
          creditNotes={creditNotes.map((note) => ({ ...note, href: workshopPath(note.href) }))}
          onOpenReceipt={invoice && receiptCanBePrinted({ paidAt: paid ? "paid" : null, paymentMethod, invoiceProvider: invoiceProvider ?? invoice.provider }) ? () => { void openOfficial("recibo"); } : undefined}
          paid={paid || (Boolean(invoice) && !["importado", "keymaster"].includes(String(invoiceProvider ?? invoice?.provider ?? "").toLowerCase()) && receiptCanBePrinted({ paidAt: null, paymentMethod, invoiceProvider: null }))}
          onExternalInvoice={documentId && savedStatus === "concluida" && !invoice?.number && isAdmin() ? () => {
            if (dirty) { toast.error("Guarda a obra antes de a marcar como faturada."); return; }
            setExternalNumber("");
            setExternalDate(lisbonParts().iso.slice(0, 10));
            setExternalError(null);
            setExternalOpen(true);
          } : undefined}
          onMarkPaid={() => {
            if (!documentId) return;
            void markOrderPaid(documentId).then((result) => {
              if (!result.ok) { toast.error(result.error); return; }
              toast.success("Pagamento registado.");
              router.refresh();
            });
          }}
        />
        <Dialog open={externalOpen} onOpenChange={(open) => { if (!externalPending) setExternalOpen(open); }}>
          <DialogContent className="sm:max-w-md" data-testid="dialogo-faturada-externa">
            <DialogHeader>
              <DialogTitle>Marcar como faturada (externa)</DialogTitle>
              <DialogDescription>
                Usa só quando esta obra já foi faturada fora da aplicação. Não é emitido nenhum documento nem é contactado o programa de faturação: a obra passa a faturada com o número e a data que indicares e sai de «por faturar».
              </DialogDescription>
            </DialogHeader>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!documentId || externalPending) return;
                setExternalPending(true);
                setExternalError(null);
                void markOrderInvoicedExternal(documentId, { invoiceNumber: externalNumber, issuedOn: externalDate }).then((result) => {
                  setExternalPending(false);
                  if (!result.ok) { setExternalError(result.error); return; }
                  setExternalOpen(false);
                  // The saved state is pushed to the open screens (the sheet remounts as invoiced): no page reload.
                  toast.success(`Obra marcada como faturada (${externalNumber.trim()}).`);
                });
              }}
            >
              <label className="grid gap-1 text-sm font-medium">Número da fatura
                <Input data-testid="externa-numero" value={externalNumber} autoFocus placeholder="FT2026/123" onChange={(event) => setExternalNumber(event.target.value)} />
              </label>
              <label className="grid gap-1 text-sm font-medium">Data da fatura
                <Input data-testid="externa-data" type="date" value={externalDate} onChange={(event) => setExternalDate(event.target.value)} />
              </label>
              {externalError ? <p data-testid="externa-erro" className="text-sm text-[#b42318]">{externalError}</p> : null}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={externalPending} onClick={() => setExternalOpen(false)}>Cancelar</Button>
                <Button type="submit" data-testid="externa-confirmar" disabled={externalPending || !externalNumber.trim() || !externalDate}>Marcar como faturada</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <Dialog open={invoiceOpen} onOpenChange={(open) => setInvoiceOpen(open)}>
          <DialogContent className="sm:max-w-lg" data-testid="dialogo-faturar">
            <DialogHeader>
              <DialogTitle>{canReissue ? "Emitir nova fatura" : "Faturar"}</DialogTitle>
              <DialogDescription>
                {billingMode === null
                  ? "A confirmar a ligação ao programa de faturação…"
                  : billingMode === "real" && billing.demoAccount
                    ? "A fatura é emitida na empresa de teste do programa de faturação. Não tem validade fiscal. Escolhe o modo de pagamento."
                    : billingMode === "real"
                      ? "A fatura é emitida no programa de faturação ligado e comunicada à AT. Confirma o total e escolhe o modo de pagamento."
                      : billingMode === "teste"
                        ? "Modo de teste ligado: a fatura fica como rascunho no programa de faturação, sem validade fiscal. Escolhe o modo de pagamento."
                        : "Sem programa de faturação ligado, a fatura fica em simulação. Escolhe o modo de pagamento. O documento não tem validade fiscal."}
              </DialogDescription>
            </DialogHeader>
            {billingMode && billingMode !== "simulacao" ? (
              <p data-testid="faturar-empresa" className="text-sm">
                Empresa: <strong>{billing.companyName || "não escolhida"}</strong>{billing.demoAccount ? " (conta de teste)" : ""}
              </p>
            ) : null}
            {selectedClient ? (
              <p data-testid="faturar-cliente" className="text-sm">
                Cliente: <strong>{selectedClient.name}</strong>
                {(() => {
                  const nif = normalizeNif(selectedClient.nif ?? "");
                  return nif && nif !== "999999990" ? ` · NIF ${nif}` : " — sem NIF (Consumidor final)";
                })()}
              </p>
            ) : null}
            {!canReissue && status !== "concluida" ? <p className="text-sm text-[var(--muted-text)]">Ao emitir, o processo desta obra fica fechado.</p> : null}
            <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
              Total a comunicar: {formatEUR(totals.total)} ({formatEUR(totals.base)} + IVA).
            </div>
            <fieldset data-testid="faturar-modos" className="grid gap-2" disabled={invoiceBusy}>
              <legend className="mb-1 text-[16px] font-medium">Modo de pagamento</legend>
              {invoicePayments.map((method) => (
                <label key={method} className="flex items-center gap-2 text-[17px]">
                  <input
                    type="radio"
                    name="pagamento"
                    value={method}
                    checked={payment === method}
                    onChange={() => setPayment(method)}
                  />
                  {method}
                </label>
              ))}
            </fieldset>
            {isCreditPayment(payment) && creditAllowed ? (
              <p data-testid="faturar-credito-aviso" className="rounded-lg bg-[#eef4fa] px-3 py-2 text-[16px] text-[var(--glow-deep)]">A fatura é emitida mas fica por pagar: o valor fica na conta corrente do cliente. Para registar o pagamento mais tarde, usa «Registar pagamento» na obra.</p>
            ) : null}
            {payment && !isCreditPayment(payment) && billingMode && billingMode !== "simulacao" && !billing.payments[payment] ? (
              <p className="text-sm text-amber-800">«{payment}» ainda não está associado a um método de pagamento em Definições › Integrações.</p>
            ) : null}
            {invoiceDialog?.error ? <p data-testid="faturar-erro" role="alert" className="text-sm text-red-700">{invoiceDialog.error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={invoiceBusy} onClick={() => setInvoiceOpen(false)}>Cancelar</Button>
              <Button
                type="button"
                className="bg-[var(--glow)] hover:bg-[var(--glow-deep)]"
                data-testid="emitir-fatura"
                disabled={invoiceBusy || pending || !documentId || !payment || billingMode === null}
                onClick={() => {
                  if (!documentId || !payment || invoiceDialogs.get(invoiceKey)?.busy) return;
                  const key = invoiceKey;
                  const method = payment;
                  // Invoicing closes the process: save (and close) first when needed.
                  const needsClose = !canReissue && status !== "concluida";
                  const needsSave = dirty || needsClose;
                  const fail = (message: string) => writeInvoiceDialog(key, { payment: method, error: message, busy: false });
                  // Checks that can fail run BEFORE the obra is closed, so a refused invoice never leaves it closed.
                  if (isCreditPayment(method) && !creditAllowed) {
                    fail("Este cliente não tem crédito autorizado. Ativa «Crédito autorizado» na ficha do cliente ou escolhe outro modo de pagamento.");
                    return;
                  }
                  if (billingMode && billingMode !== "simulacao" && !isCreditPayment(method) && !billing.payments[method]) {
                    fail(`«${method}» ainda não está associado a um método de pagamento em Definições › Integrações.`);
                    return;
                  }
                  const checkLines = payloadLines().filter((line): line is NonNullable<typeof line> => line !== null);
                  if (!checkLines.length) {
                    fail("Adiciona pelo menos uma linha válida antes de faturar.");
                    return;
                  }
                  const limit = consumerLimitError(selectedClient ?? null, checkLines);
                  if (limit) {
                    fail(limit);
                    return;
                  }
                  const orderId: string = documentId;
                  const previous = { status, dateOut: dateOut ? dateOut : (initial.dateOut || null) };
                  writeInvoiceDialog(key, { payment: method, error: null, busy: true });
                  void (async () => {
                    let issuedHere = false;
                    // The obra was closed only to be invoiced: put it back when no invoice was issued.
                    const reopen = async () => {
                      if (!needsClose) return;
                      await restoreAfterFailedInvoice(orderId, { status: previous.status, dateOut: previous.dateOut ? new Date(previous.dateOut).toISOString() : null }).catch(() => undefined);
                      setStatus(previous.status);
                    };
                    try {
                      const saved = needsSave ? await flush({ silent: true, navigate: false, ...(needsClose ? { statusOverride: "concluida" } : {}) }) : { ok: true as const, id: documentId };
                      if (!saved.ok) {
                        await reopen();
                        fail("Não foi possível gravar a folha antes de faturar. Revê os erros e tenta outra vez.");
                        return;
                      }
                      const toastId = `fatura-${saved.id}`;
                      const shown = (value: string) => value.replace(/^teste\s+/i, "");
                      let announced = false;
                      const onIssued = (event: Event) => {
                        const detail = (event as CustomEvent<{ orderId: string; number: string }>).detail;
                        if (!detail || detail.orderId !== saved.id) return;
                        announced = true;
                        issuedHere = true;
                        writeInvoiceDialog(key, null);
                        toast.loading(`Fatura ${shown(detail.number)} emitida. A gravar na obra…`, { id: toastId });
                      };
                      window.addEventListener("oficinaplan:invoice-issued", onIssued);
                      let result: Awaited<ReturnType<typeof issueInvoice>>;
                      try {
                        result = await issueInvoice(saved.id, method);
                      } finally {
                        window.removeEventListener("oficinaplan:invoice-issued", onIssued);
                      }
                      if (!result.ok) {
                        if (!announced) await reopen();
                        if (announced) toast.error(`${result.error} A fatura já existe: volta a carregar em Faturar para a associar sem emitir outra.`, { id: toastId, duration: 20000 });
                        else fail(result.error);
                        return;
                      }
                      writeInvoiceDialog(key, null);
                      toast.success(`Fatura ${shown(result.documentNumber)}`, { id: toastId });
                      const warning = "warning" in result ? (result as { warning?: string | null }).warning : null;
                      if (warning) toast.warning(warning, { duration: 15000 });
                    } catch (failure) {
                      if (!issuedHere) await reopen();
                      fail(failure instanceof Error && failure.message ? failure.message : "Não foi possível emitir a fatura.");
                    }
                  })();
                }}
              >
                {invoiceBusy ? "A emitir…" : canReissue ? "Emitir nova fatura" : "Emitir fatura"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={closeOpen} onOpenChange={(open) => { if (!closePending) setCloseOpen(open); }}>
          <DialogContent className="sm:max-w-lg" data-testid="fechar-processo-modal">
            <DialogHeader>
              <DialogTitle className="text-[20px]">Fechar processo</DialogTitle>
              <DialogDescription className="text-[15px]">
                Escolhe o motivo do encerramento desta obra.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2.5 py-2">
              {CLOSE_REASONS.map((opt) => {
                const invoiced = Boolean(invoice?.number) || status === "faturada" || savedStatus === "faturada";
                const disabled = opt.value === "cancelada" && !canCancelOrder({ invoiced });
                const selected = closeReason === opt.value;
                return (
                  <label
                    key={opt.value}
                    data-testid={`fecho-motivo-${opt.value}`}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3 text-[15px] transition ${disabled ? "cursor-not-allowed border-[#e5e7eb] bg-[#f9fafb] opacity-60" : selected ? "border-[var(--glow)] bg-[#f0f7ff]" : "border-[#e1e2e5] bg-white hover:bg-[var(--paper)]"}`}
                  >
                    <input
                      type="radio"
                      name="close-reason"
                      value={opt.value}
                      checked={selected}
                      disabled={disabled || closePending}
                      onChange={() => setCloseReason(opt.value)}
                      className="mt-1 size-4 accent-[var(--glow)]"
                    />
                    <div className="grid gap-0.5">
                      <span className="text-[16px] font-semibold text-[var(--ink)]">{opt.label}</span>
                      <span className="text-[14px] text-[var(--muted-text)]">
                        {disabled ? "Obras já faturadas não podem ser canceladas diretamente — emite uma nota de crédito." : opt.description}
                      </span>
                    </div>
                  </label>
                );
              })}
              <label className="mt-1 grid gap-1 text-[15px] font-medium text-[var(--charcoal)]">
                Observação (opcional)
                <Input
                  data-testid="fecho-nota"
                  value={closeNote}
                  disabled={closePending}
                  onChange={(e) => setCloseNote(e.target.value)}
                  placeholder="Ex.: Obra duplicada da 2026/392 ou garantia de peça"
                  className="h-10 text-[16px]"
                />
              </label>
              {closeError ? <p className="text-[15px] font-medium text-red-700" role="alert">{closeError}</p> : null}
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" className="h-10 text-[16px]" disabled={closePending} onClick={() => setCloseOpen(false)}>
                Voltar
              </Button>
              <Button
                type="button"
                data-testid="confirmar-fechar-processo"
                className="h-10 bg-[var(--glow)] text-[16px] hover:bg-[var(--glow-deep)]"
                disabled={closePending}
                onClick={() => {
                  const invoiced = Boolean(invoice?.number) || status === "faturada" || savedStatus === "faturada";
                  if (closeReason === "cancelada" && !canCancelOrder({ invoiced })) {
                    setCloseError("Uma obra já faturada não pode ser cancelada diretamente; emite uma nota de crédito.");
                    return;
                  }
                  setCloseError(null);
                  setClosePending(true);
                  void (async () => {
                    try {
                      const saved = await flush({ statusOverride: "concluida", silent: true, navigate: false });
                      if (!saved.ok) {
                        setCloseError("Não foi possível fechar o processo. Verifica os campos da obra.");
                        return;
                      }
                      let stockRestored = Boolean(closeRecord?.stockRestored);
                      let restoredArticles = 0;
                      if (closeReason === "cancelada" && !invoiced && !stockRestored) {
                        const restored = await restoreOrderStockOnCancel(saved.id);
                        if (!restored.ok) {
                          setCloseError(restored.error);
                          return;
                        }
                        stockRestored = true;
                        restoredArticles = restored.restoredArticles;
                        if (restoredArticles > 0) {
                          setArticleList((current) =>
                            current.map((article) =>
                              restored.stock[article.id] == null ? article : { ...article, stockQty: restored.stock[article.id] },
                            ),
                          );
                        }
                      }
                      setOrderClose(saved.id, {
                        reason: closeReason,
                        note: closeNote.trim() || undefined,
                        closedAt: new Date().toISOString(),
                        stockRestored,
                      });
                      setCloseOpen(false);
                      toast.success(
                        restoredArticles > 0
                          ? `Processo fechado — ${CLOSE_REASON_LABEL[closeReason]} (stock reposto em ${restoredArticles} ${restoredArticles === 1 ? "artigo" : "artigos"}).`: `Processo fechado — ${CLOSE_REASON_LABEL[closeReason]}.`,
                      );
                    } finally {
                      setClosePending(false);
                    }
                  })();
                }}
              >
                {closePending ? "A fechar…" : "Confirmar fecho"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  const statuses = mode === "order" ? ORDER_STATUSES : QUOTE_STATUSES.filter((item) => item.value !== "convertido" || status === "convertido");

  const gridLines = lines.map((line) => ({
    key: line.key,
    ref: line.ref,
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discount: line.discount,
    vatRate: line.vatRate,
    total: lineAmounts({
      quantity: parseDecimal(line.quantity) ?? 0,
      unitPrice: parseDecimal(line.unitPrice) ?? 0,
      unitCost: parseDecimal(line.unitCost) ?? 0,
      discountPercent: parseDecimal(line.discount) ?? 0,
      vatRate: parseDecimal(line.vatRate) ?? 0,
    }).total,
  }));

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="grid min-w-0 gap-4">
        {locked ? (
          <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
            Orçamento convertido numa ordem de reparação.
            {orderHref ? (
              <>
                {" "}
                <a className="font-medium underline" href={orderHref.startsWith("/") ? workshopPath(orderHref) : orderHref}>
                  Abrir a ordem
                </a>
              </>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10 md:grid-cols-2">
          <Field label="Cliente" className="md:col-span-2">
            <ClientPicker
              clients={clientList}
              vehicles={vehicleList}
              value={clientId}
              disabled={locked}
              onChange={(id) => {
                chooseClient(id);
                setVehicleId("");
                fillVehicle(undefined);
              }}
              onCreate={(seed) => { setClientSeed(seed); setClientOpen(true); }}
            />
          </Field>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <Button type="button" variant="outline" className="h-9" disabled={locked} onClick={() => { setClientSeed(null); setClientOpen(true); }}>
              Novo cliente
            </Button>
            <Button type="button" variant="outline" className="h-9" disabled={locked || !clientId} onClick={() => setVehicleOpen(true)}>
              Nova viatura
            </Button>
          </div>
          <Field label="Data">
            <Input type="date" className="h-10 bg-card" value={dateIn} disabled={locked} onChange={(event) => { touch(); setDateIn(event.target.value); }} />
          </Field>
          <Field label="Válido até">
            <Input type="date" className="h-10 bg-card" value={validUntil} disabled={locked} onChange={(event) => { touch(); setValidUntil(event.target.value); }} />
          </Field>
          <Field label="Estado">
            <Select value={status} disabled={locked} onChange={(event) => { touch(); setStatus(event.target.value); }}>
              {statuses.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Trabalho a orçamentar" className="md:col-span-2">
            <Textarea value={problem} disabled={locked} onChange={(event) => { touch(); setProblem(event.target.value); }} />
          </Field>
          <Field label="Notas internas" className="md:col-span-2">
            <Textarea value={notes} disabled={locked} onChange={(event) => { touch(); setNotes(event.target.value); }} />
          </Field>
        </div>

        <div className="rounded-xl bg-card ring-1 ring-foreground/10">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <h2 className="font-medium">Linhas</h2>
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="h-9" disabled={locked} onClick={addLabour}>
                Mão de obra
              </Button>
            </div>
          </div>
          <LineGrid
            lines={gridLines}
            locked={locked}
            onRemove={(key) => {
              touch();
              setLines((current) => current.filter((item) => item.key !== key));
            }}
            onChange={(key, patch) => {
              if (patch.ref !== undefined) {
                const article = articleList.find((item) => item.ref.toLowerCase() === patch.ref!.trim().toLowerCase());
                if (article) {
                  updateLine(key, {
                    ref: article.ref,
                    description: article.description,
                    unitPrice: num(salePrice(article.costPrice, article.marginPercent)),
                    unitCost: num(article.costPrice),
                    vatRate: num(article.vatRate),
                    articleId: article.id,
                    kind: "peca",
                  });
                  return;
                }
                updateLine(key, { ref: patch.ref, articleId: null, kind: patch.ref.trim() ? "peca" : "mao_de_obra" });
              }
              const rest = { ...patch };
              delete rest.ref;
              if (Object.keys(rest).length > 0) updateLine(key, rest);
            }}
          />
          <div className="border-t px-4 py-3">
            <Field label="Adicionar peça do stock">
              <Input
                value={partQuery}
                disabled={locked}
                placeholder="Referência ou descrição"
                className="h-10 bg-background"
                onChange={(event) => setPartQuery(event.target.value)}
              />
            </Field>
            {partQuery && !locked ? (
              <ul className="mt-2 divide-y rounded-lg border">
                {matches.length === 0 ? <li className="px-3 py-2 text-sm text-muted-foreground">Sem artigos.</li> : null}
                {matches.map((article) => (
                  <li key={article.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted"
                      onClick={() => addPart(article)}
                    >
                      <span>
                        <span className="font-mono">{article.ref}</span> {article.description}
                      </span>
                      <span className="text-muted-foreground">
                        stock {formatQty(article.stockQty)} · {formatEUR(salePrice(article.costPrice, article.marginPercent))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="mt-2 text-xs text-muted-foreground">O stock só é atualizado nas compras a fornecedores.</p>
          </div>
        </div>
      </div>

      <aside className="grid gap-3 xl:sticky xl:top-16">
        <section className="rounded-xl border border-[var(--line)] bg-white p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--glow)]">Viatura</h2>
            <Button type="button" variant="outline" className="h-7 px-2 text-xs" disabled={locked || !clientId} onClick={() => setVehicleOpen(true)}>Nova</Button>
          </div>
          <Field label="Viatura do cliente">
            <Select
              value={vehicleId}
              disabled={locked || !clientId}
              onChange={(event) => {
                touch();
                const next = event.target.value;
                setVehicleId(next);
                fillVehicle(vehicleList.find((item) => item.id === next));
                setPlateNote(null);
              }}
            >
              <option value="">{clientId ? "Escolher…" : "Escolha primeiro o cliente"}</option>
              {ownedVehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>{vehicle.plate} · {vehicle.brand} {vehicle.model}</option>
              ))}
            </Select>
          </Field>
          <div className="mt-2 flex items-end gap-2">
            <Field label="Matrícula" className="flex-1">
              <Input value={plate} disabled={locked} onChange={(event) => { touch(); setPlate(event.target.value.toUpperCase()); }} className="h-8 font-mono uppercase" />
            </Field>
            <Button
              type="button"
              variant="secondary"
              className="h-8"
              disabled={locked || pending}
              onClick={() => {
                const own = plate.trim() ? vehicleList.find((item) => platesMatch(item.plate, normalizePlate(plate))) : undefined;
                if (own) {
                  touch();
                  setVehicleId(own.id);
                  fillVehicle(own);
                  if (!clientId && own.clientId) chooseClient(own.clientId);
                  setPlateNote("Viatura encontrada nas viaturas da oficina.");
                  return;
                }
                startTransition(async () => {
                  const result = await lookupPlate(plate);
                  if (!result.found || !("vehicle" in result) || !result.vehicle) {
                    setPlateNote(result.message);
                    return;
                  }
                  const found = result.vehicle;
                  touch();
                  setPlate(found.plate);
                  setBrand(found.brand);
                  setModel(found.model);
                  setVersion(found.version);
                  setYear(yearText(found.year));
                  setFuel(found.fuel);
                  setEngine(found.engine);
                  setVin(found.vin ?? "");
                  setPlateNote(result.message);
                });
              }}
            >
              Procurar
            </Button>
          </div>
          {plateNote ? <p className="mt-1 text-xs text-[var(--ink)]">{plateNote}</p> : <p className="mt-1 text-xs text-[var(--muted-text)]">Consulta simulada.</p>}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="Marca"><Input value={brand} disabled={locked} onChange={(event) => { touch(); setBrand(event.target.value); }} className="h-8" /></Field>
            <Field label="Modelo"><Input value={model} disabled={locked} onChange={(event) => { touch(); setModel(event.target.value); }} className="h-8" /></Field>
            <Field label="Versão" className="col-span-2"><Input value={version} disabled={locked} onChange={(event) => { touch(); setVersion(event.target.value); }} className="h-8" /></Field>
            <Field label="Ano"><Input value={year} disabled={locked} inputMode="numeric" onChange={(event) => { touch(); setYear(event.target.value); }} className="h-8" /></Field>
            <Field label="Combustível">
              <Select value={fuel} disabled={locked} onChange={(event) => { touch(); setFuel(event.target.value); }}>
                <option value="">—</option>
                {FUELS.map((item) => <option key={item}>{item}</option>)}
              </Select>
            </Field>
            <Field label="Motor" className="col-span-2"><Input value={engine} disabled={locked} onChange={(event) => { touch(); setEngine(event.target.value); }} className="h-8" /></Field>
            <Field label="N.º de chassi / VIN" className="col-span-2"><Input value={vin} disabled={locked} onChange={(event) => { touch(); setVin(event.target.value.toUpperCase()); }} className="h-8 font-mono uppercase" /></Field>
            <Field label="Quilómetros" className="col-span-2"><Input value={km} disabled={locked} inputMode="numeric" onChange={(event) => { touch(); setKm(event.target.value); }} className="h-8" /></Field>
          </div>
        </section>
        <div className="rounded-xl border border-[var(--line)] bg-white p-3">
        <p className="text-sm text-muted-foreground">{number ?? "Novo orçamento"}</p>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between"><dt>Base s/ IVA</dt><dd className="tabular-nums">{formatEUR(totals.base)}</dd></div>
          <div className="flex justify-between"><dt>IVA</dt><dd className="tabular-nums">{formatEUR(totals.vat)}</dd></div>
          <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatEUR(totals.total)}</dd></div>
          <div className="flex justify-between text-muted-foreground"><dt>Margem bruta</dt><dd className="tabular-nums">{formatEUR(totals.margin)}</dd></div>
        </dl>
        {error ? <p className="mt-3 text-sm text-destructive" role="alert">{error}</p> : null}
        <div className="mt-4 grid gap-2">
          {locked ? null : (
            <Button type="button" variant="secondary" className="h-10" disabled={pending} onClick={() => save()}>
              {pending ? "A guardar…" : "Guardar"}
            </Button>
          )}
          {documentId && !locked && savedStatus !== "recusado" ? (
            <Button
              type="button"
              variant="secondary"
              className="h-10"
              disabled={pending || dirty}
              onClick={() => {
                startTransition(async () => {
                  const result = await convertQuote(documentId);
                  if (!result.ok) {
                    setError(result.error);
                    return;
                  }
                  toast.success("Orçamento convertido.");
                  router.push(`/ordens/${result.orderId}`);
                });
              }}
            >
              Converter em OR
            </Button>
          ) : null}
        </div>
        </div>
      </aside>

      {clientOpen ? (
        <NewClientDialog
          description="Fica escolhido neste orçamento."
          initial={clientSeed ?? undefined}
          clients={clientList}
          onUseExisting={(id) => {
            chooseClient(id);
            setVehicleId("");
            fillVehicle(undefined);
          }}
          onClose={() => { setClientOpen(false); setClientSeed(null); }}
          onSave={createClientRecord}
        />
      ) : null}
      <QuickVehicle
        open={vehicleOpen}
        clientId={clientId}
        onOpenChange={setVehicleOpen}
        onCreated={(vehicle) => {
          setVehicleList((current) => [...current, vehicle]);
          setVehicleId(vehicle.id);
          fillVehicle(vehicle);
          touch();
        }}
      />
      <Dialog open={invoiceOpen} onOpenChange={(open) => setInvoiceOpen(open)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Emitir fatura simulada</DialogTitle>
            <DialogDescription>
              Sem programa de faturação ligado, o documento fica numerado em simulação e não tem validade fiscal
              nem é enviado à Autoridade Tributária.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
            Total a comunicar: {formatEUR(totals.total)} ({formatEUR(totals.base)} + IVA).
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setInvoiceOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={pending || !documentId}
              onClick={() => {
                if (!documentId) return;
                startTransition(async () => {
                  const result = await issueInvoice(documentId);
                  if (!result.ok) {
                    setError(result.error);
                    setInvoiceOpen(false);
                    return;
                  }
                  setIssued(result.documentNumber);
                  toast.success(`Documento simulado ${result.documentNumber}`);
                  setInvoiceOpen(false);
                  router.refresh();
                });
              }}
            >
              {pending ? "A emitir…" : "Emitir simulação"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function QuickVehicle({
  open,
  clientId,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  clientId: string;
  onOpenChange: (open: boolean) => void;
  onCreated: (vehicle: EditorVehicle) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [plate, setPlate] = useState("");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [version, setVersion] = useState("");
  const [year, setYear] = useState("");
  const [vin, setVin] = useState("");
  const [engine, setEngine] = useState("");
  const [fuel, setFuel] = useState("");
  const [note, setNote] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nova viatura</DialogTitle>
          <DialogDescription>A matrícula fica no formato AA-00-AA. A procura está em simulação.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const formData = new FormData(event.currentTarget);
            formData.set("clientId", clientId);
            startTransition(async () => {
              const result = await saveVehicle(null, formData);
              if (!result.ok) {
                setError(result.error);
                return;
              }
              onCreated({
                id: result.id,
                clientId,
                plate: result.plate,
                brand: result.brand,
                model: result.model,
                version,
                year: yearText(year) ? Number(yearText(year)) : null,
                vin,
                engine,
                km: result.km,
                fuel,
              });
              setError(null);
              onOpenChange(false);
            });
          }}
        >
          <div className="sm:col-span-2">
            <div className="flex gap-2">
              <Field label="Matrícula" className="flex-1">
                <Input name="plate" required value={plate} onChange={(event) => setPlate(event.target.value.toUpperCase())} className="h-10 font-mono uppercase" />
              </Field>
              <Button
                type="button"
                variant="secondary"
                className="mt-6 h-10"
                disabled={pending}
                onClick={() => {
                  startTransition(async () => {
                    const result = await lookupPlate(plate);
                    if (!result.found || !("vehicle" in result) || !result.vehicle) {
                      setNote(result.message);
                      return;
                    }
                    const found = result.vehicle;
                    setPlate(found.plate);
                    setBrand(found.brand);
                    setModel(found.model);
                    setVersion(found.version);
                    setYear(yearText(found.year));
                    setFuel(found.fuel);
                    setEngine(found.engine);
                    setVin(found.vin ?? "");
                    setNote(result.message);
                  });
                }}
              >
                Procurar
              </Button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Consulta simulada, sem API paga.</p>
            {note ? <p className="mt-1 text-xs text-[var(--ink)]">{note}</p> : null}
          </div>
          <Field label="Marca"><Input name="brand" required value={brand} onChange={(event) => setBrand(event.target.value)} className="h-10" /></Field>
          <Field label="Modelo"><Input name="model" required value={model} onChange={(event) => setModel(event.target.value)} className="h-10" /></Field>
          <Field label="Versão"><Input name="version" value={version} onChange={(event) => setVersion(event.target.value)} className="h-10" /></Field>
          <Field label="Ano"><Input name="year" value={year} onChange={(event) => setYear(event.target.value)} inputMode="numeric" className="h-10" /></Field>
          <Field label="Motor"><Input name="engine" value={engine} onChange={(event) => setEngine(event.target.value)} className="h-10" /></Field>
          <Field label="VIN"><Input name="vin" value={vin} onChange={(event) => setVin(event.target.value.toUpperCase())} className="h-10 font-mono uppercase" /></Field>
          <Field label="Km"><Input name="km" defaultValue="0" inputMode="numeric" className="h-10" /></Field>
          <Field label="Combustível">
            <select name="fuel" className={controlClass} value={fuel} onChange={(event) => setFuel(event.target.value)}>
              <option value="">—</option>
              {FUELS.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </Field>
          {error ? <p className="text-sm text-destructive sm:col-span-2">{error}</p> : null}
          <Button type="submit" disabled={pending} className="h-10 sm:col-span-2">{pending ? "A guardar…" : "Criar viatura"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** «2016» for a real year; empty for null, NaN, "null" or anything that is not a 4-digit year. */
function yearText(value: unknown) {
  const text = String(value ?? "").trim();
  return /^\d{4}$/.test(text) ? text : "";
}
