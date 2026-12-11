"use client";

import { useEffect, useState } from "react";
import { ClipboardCheck, Check, X, MapPin } from "lucide-react";

type State = "unchecked" | "ok" | "recheck_increase" | "recheck_expired" | "mismatch";

interface LowStockItem {
  id: string;
  productName: string;
  code: string | null;
  totalCount: number;
  state: State;
  check: {
    status: string;
    confirmedCount: number;
    actualCount: number;
    checkedAt: string;
    taskId: string | null;
  } | null;
  locations: { shelfName: string; floor: number; column: number; row: number; pieces: number }[];
}

const STATE_INFO: Record<State, { text: string; className: string }> = {
  unchecked: { text: "Nezkontrolováno", className: "bg-red-100 text-red-700" },
  recheck_increase: { text: "Počet se zvýšil – zkontrolovat znovu", className: "bg-red-100 text-red-700" },
  recheck_expired: { text: "Kontrola starší 30 dní", className: "bg-red-100 text-red-700" },
  mismatch: { text: "Nesedí – opravit v Shoptetu", className: "bg-orange-100 text-orange-800" },
  ok: { text: "Sedí ✓", className: "bg-green-100 text-green-700" },
};

function formatDate(d: string) {
  return new Date(d).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function StockCheckPage() {
  const [items, setItems] = useState<LowStockItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [showOk, setShowOk] = useState(false);
  const [mismatchFor, setMismatchFor] = useState<string | null>(null);
  const [actualCount, setActualCount] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  async function load() {
    try {
      const res = await fetch("/api/stock/checks");
      const data = await res.json();
      if (Array.isArray(data.items)) setItems(data.items);
    } catch {
      setMessage({ type: "error", text: "Nepodařilo se načíst produkty" });
    }
    setLoaded(true);
  }

  useEffect(() => {
    load();
  }, []);

  async function save(item: LowStockItem, result: "ok" | "mismatch") {
    if (result === "mismatch" && actualCount.trim() === "") {
      setMessage({ type: "error", text: "Zadejte skutečný počet kusů na skladě" });
      return;
    }
    setSaving(item.id);
    try {
      const res = await fetch("/api/stock/checks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stockProductId: item.id,
          result,
          actualCount: result === "mismatch" ? Number(actualCount) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: data.error || "Chyba při ukládání" });
      } else if (data.check.status === "mismatch") {
        setMessage({ type: "success", text: `Uloženo. Vytvořen úkol v TODO: opravit sklad v Shoptetu (${item.productName}).` });
      } else {
        setMessage({ type: "success", text: `${item.productName}: potvrzeno, sedí.` });
      }
      setMismatchFor(null);
      setActualCount("");
      await load();
      window.dispatchEvent(new Event("stock-checks-updated"));
    } catch {
      setMessage({ type: "error", text: "Chyba při ukládání" });
    }
    setSaving(null);
  }

  const toCheck = items.filter((i) => i.state !== "ok");
  const okItems = items.filter((i) => i.state === "ok");
  const visible = showOk ? [...toCheck, ...okItems] : toCheck;

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white shadow-sm border-b">
        <div className="max-w-4xl mx-auto px-3 sm:px-4 py-4">
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900 flex items-center gap-2">
            <ClipboardCheck className="w-7 h-7 text-blue-600" />
            Kontrola skladu
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Produkty s 1–5 ks. Fyzicky zkontrolujte počet ve skladu a potvrďte. Prodeje kontrolu neruší; znovu
            zkontrolovat je potřeba při navýšení počtu nebo po 30 dnech.
          </p>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-3 sm:px-4 py-4 space-y-3">
        {message && (
          <div
            className={`p-3 rounded-lg text-sm flex items-start justify-between gap-2 ${
              message.type === "success" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"
            }`}
          >
            <span>{message.text}</span>
            <button onClick={() => setMessage(null)} className="cursor-pointer opacity-60 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="bg-white rounded-lg shadow p-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex gap-4">
            <span>
              Ke kontrole: <strong className="text-red-600">{toCheck.length}</strong>
            </span>
            <span>
              Zkontrolováno: <strong className="text-green-700">{okItems.length}</strong>
            </span>
          </div>
          <label className="flex items-center gap-2 cursor-pointer text-gray-600">
            <input type="checkbox" checked={showOk} onChange={(e) => setShowOk(e.target.checked)} className="w-4 h-4" />
            Zobrazit i zkontrolované
          </label>
        </div>

        {loaded && visible.length === 0 && (
          <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
            {toCheck.length === 0 ? "🎉 Vše zkontrolováno – žádný produkt s nízkým stavem nečeká na kontrolu." : "Nic k zobrazení."}
          </div>
        )}

        {visible.map((item) => {
          const info = STATE_INFO[item.state];
          return (
            <div
              key={item.id}
              className={`bg-white rounded-lg shadow p-4 border-l-4 ${
                item.state === "ok" ? "border-green-500" : item.state === "mismatch" ? "border-orange-500" : "border-red-500"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-gray-900 break-words">{item.productName}</div>
                  <div className="text-xs text-gray-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                    {item.code && <span className="font-mono">{item.code}</span>}
                    {item.check && <span>Poslední kontrola: {formatDate(item.check.checkedAt)}</span>}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-3xl font-bold text-gray-900 leading-none">{item.totalCount}</div>
                  <div className="text-xs text-gray-500">ks v systému</div>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className={`text-xs px-2 py-0.5 rounded ${info.className}`}>{info.text}</span>
                {item.state === "mismatch" && item.check && (
                  <span className="text-xs text-orange-800">
                    Na skladě nalezeno {item.check.actualCount} ks (systém tehdy {item.check.confirmedCount} ks) – úkol v TODO
                  </span>
                )}
                {item.state === "recheck_increase" && item.check && (
                  <span className="text-xs text-gray-600">Potvrzeno bylo {item.check.confirmedCount} ks</span>
                )}
              </div>

              {item.locations.length > 0 && (
                <div className="mt-2 text-xs text-gray-600 space-y-0.5">
                  {item.locations.map((l, i) => (
                    <div key={i} className="flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-gray-400" />
                      {l.shelfName}: patro {l.floor}, sloupec {l.column}, řada {l.row} ({l.pieces} ks)
                    </div>
                  ))}
                </div>
              )}

              {mismatchFor === item.id ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="text-sm text-gray-700">Skutečně na skladě:</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    autoFocus
                    value={actualCount}
                    onChange={(e) => setActualCount(e.target.value)}
                    className="w-20 border rounded px-2 py-2 text-lg"
                  />
                  <span className="text-sm text-gray-500">ks</span>
                  <button
                    onClick={() => save(item, "mismatch")}
                    disabled={saving === item.id}
                    className="bg-orange-600 text-white px-4 py-2 rounded-lg hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
                  >
                    Uložit
                  </button>
                  <button
                    onClick={() => {
                      setMismatchFor(null);
                      setActualCount("");
                    }}
                    className="px-3 py-2 text-gray-600 hover:text-gray-900 cursor-pointer"
                  >
                    Zrušit
                  </button>
                </div>
              ) : (
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => save(item, "ok")}
                    disabled={saving === item.id}
                    className="flex-1 sm:flex-none bg-green-600 text-white px-5 py-2.5 rounded-lg hover:bg-green-700 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Check className="w-5 h-5" />
                    Sedí ({item.totalCount} ks)
                  </button>
                  <button
                    onClick={() => {
                      setMismatchFor(item.id);
                      setActualCount("");
                    }}
                    disabled={saving === item.id}
                    className="flex-1 sm:flex-none bg-white border border-red-300 text-red-700 px-5 py-2.5 rounded-lg hover:bg-red-50 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                    Nesedí
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
