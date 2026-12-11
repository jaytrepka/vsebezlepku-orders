"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Package, Calendar, TrendingUp, Skull, ListTodo, Tag, ShoppingBag, Warehouse, ShoppingCart, ClipboardCheck } from "lucide-react";

export default function TabNavigation() {
  const pathname = usePathname();
  const [alertCount, setAlertCount] = useState(0);
  const [todoCount, setTodoCount] = useState(0);
  const [stockCheckCount, setStockCheckCount] = useState(0);

  useEffect(() => {
    fetchAlerts();
    fetchTodoCount();
    fetchStockCheckCount();
    const interval = setInterval(() => {
      fetchAlerts();
      fetchTodoCount();
      fetchStockCheckCount();
    }, 60000);
    // Instant refresh after a check is saved (also creates a TODO task on mismatch)
    const onStockChecksUpdated = () => {
      fetchStockCheckCount();
      fetchTodoCount();
    };
    window.addEventListener("stock-checks-updated", onStockChecksUpdated);
    return () => {
      clearInterval(interval);
      window.removeEventListener("stock-checks-updated", onStockChecksUpdated);
    };
  }, []);

  async function fetchAlerts() {
    try {
      const res = await fetch("/api/stock/alerts");
      const data = await res.json();
      setAlertCount(data.count || 0);
    } catch {
      // ignore
    }
  }

  async function fetchTodoCount() {
    try {
      const res = await fetch("/api/tasks/count");
      const data = await res.json();
      setTodoCount(data.count || 0);
    } catch {
      // ignore
    }
  }

  async function fetchStockCheckCount() {
    try {
      const res = await fetch("/api/stock/checks/count");
      const data = await res.json();
      setStockCheckCount(data.count || 0);
    } catch {
      // ignore
    }
  }

  const tabs = [
    { href: "/", label: "Objednávky", icon: Package, badge: 0 },
    { href: "/allegro-orders", label: "Allegro objednávky", icon: ShoppingCart, badge: 0 },
    { href: "/labels", label: "Produktové štítky", icon: Tag, badge: 0 },
    { href: "/stock", label: "Minimální trvanlivosti", icon: Calendar, badge: alertCount },
    { href: "/bestsellers", label: "Nejprodávanější", icon: TrendingUp, badge: 0 },
    { href: "/fair", label: "Veletrh", icon: ShoppingBag, badge: 0 },
    { href: "/warehouse", label: "Sklad", icon: Warehouse, badge: 0 },
    { href: "/stock-check", label: "Kontrola skladu", icon: ClipboardCheck, badge: stockCheckCount },
    { href: "/todo", label: "TODO", icon: ListTodo, badge: todoCount },
    { href: "/blacklist", label: "Kurvy", icon: Skull, badge: 0 },
  ];

  return (
    <nav className="bg-white border-b">
      <div className="max-w-7xl mx-auto px-3 sm:px-4">
        <div className="flex gap-1 overflow-x-auto scrollbar-hide">
          {tabs.map((tab) => {
            const isActive = pathname === tab.href;
            const Icon = tab.icon;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  isActive
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="hidden sm:inline">{tab.label}</span>
                {tab.badge > 0 && (
                  <span className="bg-red-500 text-white text-xs font-bold px-1.5 py-0.5 rounded-full min-w-[20px] text-center">
                    {tab.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
