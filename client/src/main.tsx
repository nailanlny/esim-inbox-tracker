import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { App } from "./App";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./components/Toast";
import { ConfirmProvider } from "./components/ConfirmDialog";
import "./index.css";

// Pages load on demand (App.tsx). After a deploy, a tab opened before it asks for page files that
// no longer exist - reload once to pick up the new version instead of showing a broken page.
window.addEventListener("vite:preloadError", (event) => {
  try {
    if (sessionStorage.getItem("esim-tracker-reloaded-for-deploy")) return;
    sessionStorage.setItem("esim-tracker-reloaded-for-deploy", "1");
  } catch {
    // storage blocked: still reload once
  }
  event.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => {
  // A page that loaded fine clears the guard, so the next deploy can reload again.
  setTimeout(() => {
    try {
      sessionStorage.removeItem("esim-tracker-reloaded-for-deploy");
    } catch {
      // ignore
    }
  }, 10_000);
});

// A deploy restarts the API, which is unreachable for a few seconds: nginx answers 502, or the
// request fails without a response. Reads retry through that window (1 + 2 + 4 + 8 s back-off)
// instead of showing an error; any other failure is retried once, as before. Mutations never retry.
function isApiRestarting(error: unknown) {
  if (!isAxiosError(error)) return false;
  const status = error.response?.status;
  return status === undefined || status === 502 || status === 503 || status === 504;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => failureCount < (isApiRestarting(error) ? 4 : 1),
    },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ToastProvider>
            <ConfirmProvider>
              <App />
            </ConfirmProvider>
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
);
