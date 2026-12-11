import { useState, useEffect, useCallback } from "preact/hooks";
import type { View } from "../types";

export interface RouteState {
  view: View;
  id: string | null;
}

const VIEW_ROUTES: Record<string, View> = {
  "": "dashboard",
  "painel": "dashboard",
  "dashboard": "dashboard",
  "calendar": "calendar",
  "appointments": "appointments",
  "clients": "clients",
  "staff": "staff",
  "services": "services",
  "products": "products",
  "messages": "messages",
  "settings": "settings",
  "plano": "plano",
  "login": "login",
};

function parseRoute(path: string): RouteState {
  const clean = path.replace(/^\/+|\/+$/g, "");
  const segments = clean.split("/");
  const viewKey = segments[0] || "";
  const view = VIEW_ROUTES[viewKey] || "dashboard";
  const id = segments[1] || null;
  return { view, id };
}

export function useRouter() {
  const [route, setRoute] = useState<RouteState>(() => parseRoute(window.location.pathname));

  const navigate = useCallback((to: string) => {
    // Mantém ?tenant= nas navegações do painel (staging multi-tenant).
    let target = to;
    try {
      const current = new URLSearchParams(window.location.search).get("tenant");
      if (current && !to.includes("?")) {
        target = `${to}?tenant=${encodeURIComponent(current)}`;
      } else if (current && to.includes("?") && !new URL(to, window.location.origin).searchParams.has("tenant")) {
        target = `${to}&tenant=${encodeURIComponent(current)}`;
      }
    } catch { /* URL inválida — segue sem mexer */ }
    window.history.pushState(null, "", target);
    setRoute(parseRoute(target.split("?")[0]));
  }, []);

  useEffect(() => {
    const handler = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);

  return { ...route, navigate };
}
