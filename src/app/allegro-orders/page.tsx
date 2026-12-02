"use client";

import { useState, useEffect } from "react";
import { ShoppingCart, FileText, Plus, Trash2, Printer, Edit2, RefreshCw } from "lucide-react";
import { shortenProductName } from "@/lib/productNames";

interface ProductLabel {
  id: string;
  productName: string;
  nazev: string;
  slozeni: string;
  nutricniHodnoty: string;
  skladovani?: string;
  vyrobce: string;
  verified?: boolean;
  hasFactoryLabel?: boolean;
}

interface OrderItem {
  id: string;
  productName: string;
  offerName: string;
  productCode?: string | null;
  quantity: number;
  unitPrice?: string;
  productUrl?: string;
  label?: ProductLabel | null;
}

interface Order {
  id: string;
  checkoutFormId: string;
  marketplace?: string | null;
  status: string;
  buyerLogin?: string | null;
  buyerName?: string | null;
  boughtAt: string;
  totalPrice?: string | null;
  deliveryMethod?: string | null;
  items: OrderItem[];
}

type Lang = "cs" | "pl" | "sk" | "hu";

const MARKETPLACES: Record<string, { flag: string; lang: Lang }> = {
  "allegro-pl": { flag: "🇵🇱", lang: "pl" },
  "allegro-cz": { flag: "🇨🇿", lang: "cs" },
  "allegro-sk": { flag: "🇸🇰", lang: "sk" },
  "allegro-hu": { flag: "🇭🇺", lang: "hu" },
};

const STATUS_BADGES: Record<string, { text: string; className: string }> = {
  BOUGHT: { text: "nezaplaceno", className: "bg-yellow-100 text-yellow-800" },
  FILLED_IN: { text: "čeká na platbu", className: "bg-yellow-100 text-yellow-800" },
  READY_FOR_PROCESSING: { text: "zaplaceno", className: "bg-green-100 text-green-800" },
  CANCELLED: { text: "zrušeno", className: "bg-red-100 text-red-700" },
};

export default function AllegroOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [filterMonth, setFilterMonth] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [availableMonths, setAvailableMonths] = useState<string[]>([]);
  const [selectedOrders, setSelectedOrders] = useState<string[]>([]);
  const [showCancelled, setShowCancelled] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [excludedItems, setExcludedItems] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [startPosition, setStartPosition] = useState(1);
  const [labelModal, setLabelModal] = useState<{
    open: boolean;
    productName: string;
    productUrl?: string;
    isEdit: boolean;
    language: "cs" | "pl" | "sk" | "hu";
  } | null>(null);
  const [labelForm, setLabelForm] = useState({
    nazev: "",
    slozeni: "",
    nutricniHodnoty: "",
    skladovani: "",
    vyrobce: "",
  });
  const [fetchingProductInfo, setFetchingProductInfo] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [labelLanguage, setLabelLanguage] = useState<"cs" | "pl" | "sk" | "hu">("cs");
  const [languageLabels, setLanguageLabels] = useState<Map<string, ProductLabel>>(new Map());

  const languageNames = {
    cs: "Čeština",
    pl: "Polski",
    sk: "Slovenčina",
    hu: "Magyar",
  };

  // Get label for product in selected language
  function normalizeProductName(name: string): string {
    return name
      .replace(/\s+/g, " ")
      .replace(/\s*-\s*Pomozte nepl[ýy]tvat\s*$/i, "")
      .replace(/\s*-\s*Pomoze nepl[ýy]tvat\s*$/i, "")
      .trim();
  }

  // Strip brand prefix + "bezlepkové" to get core product name for fuzzy matching
  function stripBrandPrefix(name: string): string {
    return name
      .replace(/\s+/g, " ")
      .replace(/\s*-\s*Pomozte nepl[ýy]tvat\s*$/i, "")
      .replace(/\s*-\s*Pomoze nepl[ýy]tvat\s*$/i, "")
      .replace(/^(Piaceri Mediterranei|Massimo Zero|Bauer|Glutiniente)\s*/i, "")
      .replace(/bezlepkov[áéý]\s*/i, "")
      .replace(/bezlepkové\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getLabelForProduct(item: OrderItem): ProductLabel | null {
    if (labelLanguage === "cs") {
      return item.label || null;
    }
    // Try multiple lookups in order of specificity:
    const namesToTry: string[] = [];
    if (item.label) {
      namesToTry.push(item.label.productName);
      namesToTry.push(normalizeProductName(item.label.productName));
      namesToTry.push(stripBrandPrefix(item.label.productName));
    }
    namesToTry.push(item.productName);
    namesToTry.push(normalizeProductName(item.productName));
    namesToTry.push(stripBrandPrefix(item.productName));

    for (const name of namesToTry) {
      const found = languageLabels.get(name);
      if (found) return found;
    }
    return null;
  }

  // Calculate total items to print (from selected orders, excluding unchecked items, factory labels, and items without labels)
  const itemsToPrint = orders
    .filter((o) => selectedOrders.includes(o.id))
    .flatMap((o) => o.items)
    .filter((item) => {
      if (excludedItems.includes(item.id)) return false;
      const label = getLabelForProduct(item);
      if (!label || label.hasFactoryLabel) return false;
      if (item.label?.hasFactoryLabel) return false;
      return true;
    })
    .reduce((sum, item) => sum + item.quantity, 0);

  useEffect(() => {
    fetchOrders();
    // Pick up orders synced in the background (e-mail trigger) without reloading
    const interval = setInterval(fetchOrders, 60000);
    return () => clearInterval(interval);
  }, [currentPage, perPage, filterMonth, searchQuery, showCancelled]);

  useEffect(() => {
    fetchAvailableMonths();
  }, []);

  // Fetch labels for selected language (non-Czech)
  useEffect(() => {
    if (labelLanguage !== "cs") {
      fetchLanguageLabels();
    } else {
      setLanguageLabels(new Map());
    }
  }, [labelLanguage]);

  async function fetchLanguageLabels() {
    const res = await fetch(`/api/labels?language=${labelLanguage}`);
    const data = await res.json();
    if (Array.isArray(data)) {
      const map = new Map<string, ProductLabel>();
      for (const label of data) {
        map.set(label.productName, label);
        const norm = normalizeProductName(label.productName);
        if (!map.has(norm)) {
          map.set(norm, label);
        }
        const stripped = stripBrandPrefix(label.productName);
        if (!map.has(stripped)) {
          map.set(stripped, label);
        }
      }
      setLanguageLabels(map);
    }
  }

  async function toggleVerified(label: ProductLabel) {
    try {
      const res = await fetch("/api/labels", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: label.id, verified: !label.verified }),
      });
      if (res.ok) {
        // Refresh data
        fetchOrders();
        if (labelLanguage !== "cs") {
          fetchLanguageLabels();
        }
      }
    } catch {
      setMessage({ type: "error", text: "Chyba při aktualizaci štítku" });
    }
  }

  async function markAsLabeled(productName: string) {
    try {
      const res = await fetch("/api/labels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productName,
          language: labelLanguage,
          nazev: "-",
          slozeni: "-",
          nutricniHodnoty: "-",
          vyrobce: "-",
          hasFactoryLabel: true,
        }),
      });
      if (res.ok) {
        fetchOrders();
        if (labelLanguage !== "cs") fetchLanguageLabels();
      }
    } catch {
      setMessage({ type: "error", text: "Chyba při označování štítku" });
    }
  }

  async function unmarkAsLabeled(label: ProductLabel) {
    try {
      const res = await fetch(`/api/labels?id=${label.id}`, { method: "DELETE" });
      if (res.ok) {
        fetchOrders();
        if (labelLanguage !== "cs") fetchLanguageLabels();
      }
    } catch {
      setMessage({ type: "error", text: "Chyba při odznačování štítku" });
    }
  }

  async function fetchOrders() {
    const params = new URLSearchParams({ page: String(currentPage), perPage: String(perPage) });
    if (filterMonth) params.set("month", filterMonth);
    if (searchQuery) params.set("search", searchQuery);
    if (showCancelled) params.set("showCancelled", "1");
    const res = await fetch(`/api/allegro/orders?${params}`);
    const data = await res.json();
    if (data.orders && Array.isArray(data.orders)) {
      setOrders(data.orders);
      setTotalOrders(data.total);
    }
  }

  async function fetchAvailableMonths() {
    const res = await fetch("/api/allegro/orders/months");
    const data = await res.json();
    if (Array.isArray(data)) {
      setAvailableMonths(data);
    }
  }

  async function deleteOrders() {
    if (selectedOrders.length === 0) return;
    if (!confirm(`Opravdu smazat ${selectedOrders.length} objednávek?`)) return;

    await fetch("/api/allegro/orders", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderIds: selectedOrders }),
    });
    setSelectedOrders([]);
    fetchOrders();
    fetchAvailableMonths();
  }

  async function syncNow() {
    setSyncing(true);
    try {
      const res = await fetch("/api/allegro/orders/sync", { method: "POST" });
      const data = await res.json();
      if (data.success) {
        setMessage({
          type: "success",
          text: `Synchronizováno: ${data.created} nových, ${data.updated} aktualizovaných objednávek`,
        });
        fetchOrders();
        fetchAvailableMonths();
      } else {
        setMessage({ type: "error", text: `Chyba synchronizace: ${data.error || "neznámá chyba"}` });
      }
    } catch {
      setMessage({ type: "error", text: "Chyba při synchronizaci s Allegrem" });
    }
    setSyncing(false);
  }

  async function generateLabels() {
    if (selectedOrders.length === 0) {
      setMessage({ type: "error", text: "Vyberte alespoň jednu objednávku" });
      return;
    }

    if (itemsToPrint === 0) {
      setMessage({ type: "error", text: "Žádné položky k tisku - všechny jsou odškrtnuté" });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/labels/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderIds: selectedOrders, startPosition, excludedItemIds: excludedItems, language: labelLanguage, source: "allegro" }),
      });

      if (!res.ok) {
        const data = await res.json();
        if (data.missingLabels) {
          setMessage({
            type: "error",
            text: `Chybí štítky pro: ${data.missingLabels.join(", ")}`,
          });
        } else {
          setMessage({ type: "error", text: data.error || "Chyba generování" });
        }
        setLoading(false);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `stitky-allegro-${Date.now()}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setMessage({ type: "error", text: "Chyba při generování PDF" });
    }
    setLoading(false);
  }

  async function saveLabel() {
    if (!labelModal) return;

    await fetch("/api/labels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productName: labelModal.productName,
        language: labelModal.language,
        ...labelForm,
      }),
    });

    setLabelModal(null);
    setLabelForm({
      nazev: "",
      slozeni: "",
      nutricniHodnoty: "",
      skladovani: "",
      vyrobce: "",
    });
    fetchOrders();
    if (labelLanguage !== "cs") {
      fetchLanguageLabels();
    }
  }

  function toggleOrder(orderId: string) {
    setSelectedOrders((prev) => {
      if (prev.includes(orderId)) {
        return prev.filter((id) => id !== orderId);
      } else {
        // When selecting order, ensure all its items are included (not excluded)
        const order = orders.find((o) => o.id === orderId);
        if (order) {
          const itemIds = order.items.map((i) => i.id);
          setExcludedItems((ex) => ex.filter((id) => !itemIds.includes(id)));
          // Label language follows the marketplace of the first selected order
          const mp = order.marketplace ? MARKETPLACES[order.marketplace] : undefined;
          if (prev.length === 0 && mp) setLabelLanguage(mp.lang);
        }
        return [...prev, orderId];
      }
    });
  }

  function toggleItem(itemId: string) {
    setExcludedItems((prev) =>
      prev.includes(itemId)
        ? prev.filter((id) => id !== itemId)
        : [...prev, itemId]
    );
  }

  function excludeAllItems(orderId: string) {
    const order = orders.find((o) => o.id === orderId);
    if (order) {
      const itemIds = order.items.map((i) => i.id);
      setExcludedItems((prev) => [...new Set([...prev, ...itemIds])]);
    }
  }

  function includeAllItems(orderId: string) {
    const order = orders.find((o) => o.id === orderId);
    if (order) {
      const itemIds = order.items.map((i) => i.id);
      setExcludedItems((prev) => prev.filter((id) => !itemIds.includes(id)));
    }
  }

  function selectAll() {
    if (selectedOrders.length === orders.length) {
      setSelectedOrders([]);
    } else {
      setSelectedOrders(orders.map((o) => o.id));
    }
  }

  function renderPagination(position: "top" | "bottom") {
    if (totalOrders <= 0) return null;
    const totalPages = Math.ceil(totalOrders / perPage);
    return (
      <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 px-3 sm:px-4 py-3 bg-gray-50 ${position === "top" ? "border-b" : "border-t"}`}>
        <div className="flex items-center gap-3 text-sm text-gray-600">
          <span>
            Zobrazeno {Math.min((currentPage - 1) * perPage + 1, totalOrders)}–{Math.min(currentPage * perPage, totalOrders)} z {totalOrders}
          </span>
          <select
            value={perPage}
            onChange={(e) => { setPerPage(Number(e.target.value)); setCurrentPage(1); }}
            className="border rounded px-1 py-0.5 text-sm"
          >
            <option value={10}>10</option>
            <option value={20}>20</option>
            <option value={50}>50</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            className="px-3 py-1 text-sm border rounded hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ← Předchozí
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2)
            .reduce<(number | string)[]>((acc, p, i, arr) => {
              if (i > 0 && p - (arr[i - 1] as number) > 1) acc.push("...");
              acc.push(p);
              return acc;
            }, [])
            .map((p, i) =>
              typeof p === "string" ? (
                <span key={`${position}-dots-${i}`} className="px-1 text-gray-400">…</span>
              ) : (
                <button
                  key={`${position}-${p}`}
                  onClick={() => setCurrentPage(p)}
                  className={`px-3 py-1 text-sm border rounded ${
                    p === currentPage ? "bg-blue-600 text-white" : "hover:bg-gray-100"
                  }`}
                >
                  {p}
                </button>
              )
            )}
          <button
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage >= totalPages}
            className="px-3 py-1 text-sm border rounded hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Další →
          </button>
        </div>
      </div>
    );
  }

  function openLabelModal(productName: string, existingLabel?: ProductLabel | null, productUrl?: string, language: "cs" | "pl" | "sk" | "hu" = "cs") {
    setLabelModal({ open: true, productName, productUrl, isEdit: !!existingLabel, language });
    if (existingLabel) {
      setLabelForm({
        nazev: existingLabel.nazev,
        slozeni: existingLabel.slozeni,
        nutricniHodnoty: existingLabel.nutricniHodnoty,
        skladovani: existingLabel.skladovani || "",
        vyrobce: existingLabel.vyrobce,
      });
    } else {
      setLabelForm({
        nazev: productName,
        slozeni: "",
        nutricniHodnoty: "",
        skladovani: "",
        vyrobce: "",
      });
    }
  }

  async function switchModalLanguage(newLang: "cs" | "pl" | "sk" | "hu") {
    if (!labelModal) return;
    
    // Fetch label for the new language
    try {
      const res = await fetch(`/api/labels?language=${newLang}`);
      const labels = await res.json();
      const label = Array.isArray(labels) 
        ? labels.find((l: ProductLabel) => l.productName === labelModal.productName)
        : null;
      
      setLabelModal({ ...labelModal, language: newLang, isEdit: !!label });
      
      if (label) {
        setLabelForm({
          nazev: label.nazev,
          slozeni: label.slozeni,
          nutricniHodnoty: label.nutricniHodnoty,
          skladovani: label.skladovani || "",
          vyrobce: label.vyrobce,
        });
      } else {
        // No label for this language yet - start with empty form
        setLabelForm({
          nazev: labelModal.productName,
          slozeni: "",
          nutricniHodnoty: "",
          skladovani: "",
          vyrobce: "",
        });
      }
    } catch {
      setMessage({ type: "error", text: "Chyba při načítání štítku" });
    }
  }

  async function fetchProductInfo() {
    if (!labelModal?.productUrl) return;
    
    setFetchingProductInfo(true);
    try {
      const res = await fetch("/api/labels/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productUrl: labelModal.productUrl }),
      });
      const data = await res.json();
      
      if (data.error) {
        setMessage({ type: "error", text: "Nepodařilo se načíst data z produktové stránky" });
      } else {
        setLabelForm((prev) => ({
          nazev: data.nazev || prev.nazev,
          slozeni: data.slozeni || prev.slozeni,
          nutricniHodnoty: data.nutricniHodnoty || prev.nutricniHodnoty,
          skladovani: data.skladovani || prev.skladovani,
          vyrobce: data.vyrobce || prev.vyrobce,
        }));
        setMessage({ type: "success", text: "Data načtena z produktové stránky" });
      }
    } catch {
      setMessage({ type: "error", text: "Chyba při načítání produktové stránky" });
    }
    setFetchingProductInfo(false);
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 flex items-center gap-2">
              <ShoppingCart className="w-7 h-7 text-orange-500" />
              Allegro objednávky
            </h1>
            <div className="flex items-center gap-1">
              {([["cs", "🇨🇿"], ["sk", "🇸🇰"], ["pl", "🇵🇱"], ["hu", "🇭🇺"]] as const).map(([lang, flag]) => (
                <button
                  key={lang}
                  onClick={() => setLabelLanguage(lang)}
                  className={`text-2xl px-2 py-1 rounded cursor-pointer transition-all ${
                    labelLanguage === lang
                      ? "bg-blue-100 ring-2 ring-blue-500 scale-110"
                      : "opacity-50 hover:opacity-80 hover:bg-gray-100"
                  }`}
                  title={lang.toUpperCase()}
                >
                  {flag}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Message */}
      {message && (
        <div
          className={`max-w-7xl mx-auto px-4 mt-4 p-3 rounded-lg ${
            message.type === "success"
              ? "bg-green-100 text-green-800"
              : "bg-red-100 text-red-800"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Controls */}
      <div className="max-w-7xl mx-auto px-3 sm:px-4 py-4">
        <div className="bg-white rounded-lg shadow p-4 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <label className="text-sm text-gray-600">Hledat:</label>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
              placeholder="Kupující / ID objednávky..."
              className="border rounded px-2 py-1 w-44"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="text-sm text-gray-600">Měsíc:</label>
            <select
              value={filterMonth}
              onChange={(e) => { setFilterMonth(e.target.value); setCurrentPage(1); setSelectedOrders([]); }}
              className="border rounded px-2 py-1"
            >
              <option value="">Všechny</option>
              {availableMonths.map((m) => {
                const [y, mon] = m.split("-");
                const monthNames = ["", "Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
                return <option key={m} value={m}>{monthNames[parseInt(mon)]} {y}</option>;
              })}
            </select>
          </div>

          {(searchQuery || filterMonth) && (
            <button
              onClick={() => { setSearchQuery(""); setFilterMonth(""); setCurrentPage(1); }}
              className="text-gray-400 hover:text-red-500 text-lg font-bold cursor-pointer"
              title="Zrušit filtry"
            >
              ✕
            </button>
          )}

          <label className="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={showCancelled}
              onChange={(e) => { setShowCancelled(e.target.checked); setCurrentPage(1); }}
              className="rounded w-4 h-4"
            />
            Zobrazit zrušené
          </label>

          <div className="flex items-center gap-2">
            <label className="text-sm text-gray-600">Počáteční pozice:</label>
            <input
              type="number"
              value={startPosition}
              onChange={(e) => setStartPosition(Number(e.target.value))}
              className="w-20 border rounded px-2 py-1"
              min={1}
              max={24}
            />
          </div>

          <button
            onClick={generateLabels}
            disabled={selectedOrders.length === 0 || itemsToPrint === 0 || loading}
            className="bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 disabled:opacity-50 flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            Generovat štítky ({itemsToPrint} ks)
          </button>

          <button
            onClick={syncNow}
            disabled={syncing}
            className="bg-orange-500 text-white px-4 py-2 rounded-lg hover:bg-orange-600 disabled:opacity-50 flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Synchronizuji..." : "Synchronizovat"}
          </button>

          {selectedOrders.length > 0 && (
            <button
              onClick={deleteOrders}
              className="bg-red-600 text-white px-4 py-2 rounded-lg hover:bg-red-700 flex items-center gap-2"
            >
              <Trash2 className="w-4 h-4" />
              Smazat
            </button>
          )}
        </div>
      </div>

      {/* Orders List */}
      <div className="max-w-7xl mx-auto px-3 sm:px-4 pb-8">
        <div className="bg-white rounded-lg shadow overflow-hidden">
          {renderPagination("top")}
          <div className="overflow-x-auto">
          <table className="w-full min-w-[600px]">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-4 py-3 text-left">
                  <input
                    type="checkbox"
                    checked={selectedOrders.length === orders.length && orders.length > 0}
                    onChange={selectAll}
                    className="rounded w-5 h-5 cursor-pointer"                  />
                </th>
                <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">
                  Kupující
                </th>
                <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">
                  Datum
                </th>
                <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">
                  Položky
                </th>
                <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">
                  Celkem
                </th>
                <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">
                  Doprava
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {orders.map((order) => (
                <tr
                  key={order.id}
                  className={`hover:bg-gray-50 ${
                    selectedOrders.includes(order.id) ? "bg-blue-50" : ""
                  }`}
                >
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selectedOrders.includes(order.id)}
                      onChange={() => toggleOrder(order.id)}
                      className="rounded w-5 h-5 cursor-pointer"
                    />
                  </td>
                  <td className="px-4 py-3 text-sm cursor-pointer select-none" onClick={() => toggleOrder(order.id)}>
                    <div className="flex items-center gap-1.5">
                      <span className="text-lg" title={order.marketplace || ""}>
                        {(order.marketplace && MARKETPLACES[order.marketplace]?.flag) || "🏳️"}
                      </span>
                      <span className="font-medium">{order.buyerLogin || "-"}</span>
                      {STATUS_BADGES[order.status] && (
                        <span className={`text-xs px-1.5 py-0.5 rounded ${STATUS_BADGES[order.status].className}`}>
                          {STATUS_BADGES[order.status].text}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-gray-500">
                      {order.buyerName && <span>{order.buyerName} · </span>}
                      <span className="font-mono" title={order.checkoutFormId}>{order.checkoutFormId.slice(0, 8)}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                    {new Date(order.boughtAt).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td className="px-4 py-3">
                    <div className="space-y-1">
                      {selectedOrders.includes(order.id) && order.items.length > 1 && (
                        <div className="flex gap-2 mb-1">
                          <button
                            onClick={() => includeAllItems(order.id)}
                            className="text-xs text-blue-600 hover:text-blue-800 cursor-pointer"
                          >
                            Vybrat vše
                          </button>
                          <span className="text-xs text-gray-300">|</span>
                          <button
                            onClick={() => excludeAllItems(order.id)}
                            className="text-xs text-blue-600 hover:text-blue-800 cursor-pointer"
                          >
                            Zrušit vše
                          </button>
                        </div>
                      )}
                      {selectedOrders.includes(order.id) && order.items.map((item) => (
                        <div
                          key={item.id}
                          className={`flex items-center gap-2 text-sm ${
                            excludedItems.includes(item.id) ? "opacity-50" : ""
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={!excludedItems.includes(item.id)}
                            onChange={() => toggleItem(item.id)}
                            className="rounded w-5 h-5 min-w-5 cursor-pointer"
                            title="Zahrnout do tisku"
                          />
                          <span className="font-medium whitespace-nowrap">{item.quantity}×</span>
                          <span
                            className="break-words cursor-pointer hover:text-blue-600"
                            title={item.offerName !== item.productName ? `${item.productName}\nAllegro: ${item.offerName}` : item.productName}
                            onClick={() => toggleItem(item.id)}
                          >
                            {shortenProductName(item.productName)}
                          </span>
                          {(() => {
                            const langLabel = getLabelForProduct(item);
                            const hasCzechLabel = !!item.label;
                            const currentLabel = labelLanguage === "cs" ? item.label : langLabel;
                            
                            // Check if CS label has factory label (applies to all languages)
                            if (item.label?.hasFactoryLabel) {
                              return (
                                <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded">
                                  Produkt má štítek z výroby
                                </span>
                              );
                            }

                            // Check if non-CS label is marked as "has label" (user-marked)
                            if (labelLanguage !== "cs" && currentLabel?.hasFactoryLabel) {
                              return (
                                <>
                                  <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded">
                                    Má štítek ✓
                                  </span>
                                  <button
                                    onClick={() => unmarkAsLabeled(currentLabel)}
                                    className="text-xs bg-gray-200 text-gray-600 px-2 py-0.5 rounded hover:bg-red-100 hover:text-red-700 cursor-pointer"
                                  >
                                    Zrušit
                                  </button>
                                </>
                              );
                            }
                            
                            if (labelLanguage === "cs") {
                              // Czech: show edit if has label, add if not
                              return hasCzechLabel ? (
                                <>
                                  <button
                                    onClick={() => openLabelModal(item.productName, item.label, item.productUrl, "cs")}
                                    className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded hover:bg-green-200 flex items-center gap-1 cursor-pointer"
                                  >
                                    <Edit2 className="w-3 h-3" />
                                    Štítek ✓
                                  </button>
                                  <button
                                    onClick={() => item.label && toggleVerified(item.label)}
                                    className={`text-xs px-2 py-1 rounded cursor-pointer ${
                                      item.label?.verified
                                        ? "bg-green-100 text-green-700 hover:bg-green-200"
                                        : "bg-gray-200 text-gray-600 hover:bg-gray-300"
                                    }`}
                                  >
                                    {item.label?.verified ? "ověřeno" : "neověřeno"}
                                  </button>
                                </>
                              ) : (
                                <button
                                  onClick={() => openLabelModal(item.productName, null, item.productUrl, "cs")}
                                  className="text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded hover:bg-yellow-200 flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  Přidat štítek
                                </button>
                              );
                            } else {
                              // Other language: show translation status
                              return langLabel ? (
                                <>
                                  <button
                                    onClick={() => openLabelModal(langLabel.productName, langLabel, item.productUrl, labelLanguage)}
                                    className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded hover:bg-green-200 flex items-center gap-1 cursor-pointer"
                                  >
                                    <Edit2 className="w-3 h-3" />
                                    {labelLanguage.toUpperCase()} ✓
                                  </button>
                                  <button
                                    onClick={() => toggleVerified(langLabel)}
                                    className={`text-xs px-2 py-1 rounded cursor-pointer ${
                                      langLabel.verified
                                        ? "bg-green-100 text-green-700 hover:bg-green-200"
                                        : "bg-gray-200 text-gray-600 hover:bg-gray-300"
                                    }`}
                                  >
                                    {langLabel.verified ? "ověřeno" : "neověřeno"}
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    onClick={() => openLabelModal(item.label?.productName || item.productName, null, item.productUrl, labelLanguage)}
                                    className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded hover:bg-red-200 flex items-center gap-1 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                    Přidat {labelLanguage.toUpperCase()}
                                  </button>
                                  <button
                                    onClick={() => markAsLabeled(item.label?.productName || item.productName)}
                                    className="text-xs bg-blue-50 text-blue-600 px-2 py-0.5 rounded hover:bg-blue-100 cursor-pointer"
                                  >
                                    Má štítek
                                  </button>
                                </>
                              );
                            }
                          })()}
                        </div>
                      ))}
                      {!selectedOrders.includes(order.id) && (
                        <span className="text-sm text-gray-500">
                         {order.items.length} {order.items.length === 1 ? "produkt" : order.items.length < 5 ? "produkty" : "produktů"}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm whitespace-nowrap">{order.totalPrice || "-"}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{order.deliveryMethod || "-"}</td>
                </tr>
              ))}
              {orders.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                    Žádné Allegro objednávky. Klikněte na „Synchronizovat“ pro načtení z Allegra.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>

          {renderPagination("bottom")}
        </div>
      </div>

      {/* Label Modal */}
      {labelModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-xl font-bold mb-4 flex items-center gap-2">
              <FileText className="w-5 h-5" />
              {labelModal.isEdit ? "Upravit štítek" : "Vytvořit štítek"}
            </h2>
            <p className="text-sm text-gray-600 mb-2">
              Produkt: <strong>{labelModal.productName}</strong>
            </p>
            
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Jazyk štítku</label>
              <div className="flex gap-2">
                {(["cs", "pl", "sk", "hu"] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => switchModalLanguage(lang)}
                    className={`px-3 py-1.5 rounded text-sm cursor-pointer ${
                      labelModal.language === lang
                        ? "bg-blue-600 text-white"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    }`}
                  >
                    {lang === "cs" ? "🇨🇿 CZ" : lang === "pl" ? "🇵🇱 PL" : lang === "sk" ? "🇸🇰 SK" : "🇭🇺 HU"}
                  </button>
                ))}
              </div>
            </div>
            
            {labelModal.productUrl && !labelModal.isEdit && (
              <button
                onClick={fetchProductInfo}
                disabled={fetchingProductInfo}
                className="mb-4 bg-purple-600 text-white px-3 py-1.5 rounded text-sm hover:bg-purple-700 disabled:opacity-50"
              >
                {fetchingProductInfo ? "Načítám..." : "📥 Načíst data z webu"}
              </button>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Název
                </label>
                <input
                  type="text"
                  value={labelForm.nazev}
                  onChange={(e) =>
                    setLabelForm({ ...labelForm, nazev: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                  placeholder="PISTÁCIOVÉ DONUTY (90g)"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Složení (alergeny tučně pomocí **text**)
                </label>
                <textarea
                  value={labelForm.slozeni}
                  onChange={(e) =>
                    setLabelForm({ ...labelForm, slozeni: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                  rows={4}
                  placeholder="bílá poleva 29 % (cukr, rostlinný tuk), sušené odstředěné **mléko**, emulgátor: **sójový** lecitin..."
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Nutriční hodnoty (na 100g)
                </label>
                <textarea
                  value={labelForm.nutricniHodnoty}
                  onChange={(e) =>
                    setLabelForm({
                      ...labelForm,
                      nutricniHodnoty: e.target.value,
                    })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                  rows={3}
                  placeholder="Energetická hodnota: 2259 kJ / 540 kcal. Tuky: 32 g..."
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Info (volitelné)
                </label>
                <input
                  type="text"
                  value={labelForm.skladovani}
                  onChange={(e) =>
                    setLabelForm({ ...labelForm, skladovani: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                  placeholder="Skladujte v suchu a chladu"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Výrobce
                </label>
                <input
                  type="text"
                  value={labelForm.vyrobce}
                  onChange={(e) =>
                    setLabelForm({ ...labelForm, vyrobce: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                  placeholder="Piaceri Mediterranei – Italy."
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => setLabelModal(null)}
                className="px-4 py-2 text-gray-600 hover:text-gray-800"
              >
                Zrušit
              </button>
              <button
                onClick={saveLabel}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700"
              >
                Uložit štítek
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

