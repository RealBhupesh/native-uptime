import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { LoginPage } from "./components/LoginPage";
import { api } from "./lib/api";
import { DashboardPage } from "./pages/DashboardPage";
import { MonitorDetailPage } from "./pages/MonitorDetailPage";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 10_000 } },
});

function SessionRouter() {
  const client = useQueryClient();
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => api<{ authenticated: boolean }>("/api/auth/session"),
    retry: false,
  });

  if (session.isLoading) return <div className="page-loading">Opening control room...</div>;
  if (session.isError) {
    return (
      <LoginPage
        onLogin={async (password) => {
          await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password }) });
          await client.invalidateQueries({ queryKey: ["session"] });
        }}
      />
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<DashboardPage onLogout={async () => {
          await api("/api/auth/logout", { method: "POST" });
          client.clear();
          window.location.assign("/");
        }} />} />
        <Route path="/monitors/:id" element={<MonitorDetailPage />} />
      </Routes>
    </BrowserRouter>
  );
}

export function App() {
  return <QueryClientProvider client={queryClient}><SessionRouter /></QueryClientProvider>;
}

