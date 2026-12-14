import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../api/client";

// Only a 401 means wrong credentials. With no response at all the API isn't running or can't be
// reached (locally: `npm run dev` / `npm run dev:server` isn't up) - saying "invalid password" then
// sends people hunting for the wrong problem.
function loginErrorMessage(err: unknown) {
  const error = err as { response?: { status: number; data?: { error?: unknown } } };
  // The API address only in the console - it means nothing to an operator on production.
  if (!error.response) {
    console.warn(`Login: no response from ${api.defaults.baseURL}`);
    return "Can't reach the server. Check your connection and try again in a moment.";
  }
  if (error.response.status === 401) return "Invalid email or password";
  const message = error.response.data?.error;
  if (typeof message === "string" && message) return message;
  return `The server couldn't sign you in right now (HTTP ${error.response.status}). Try again in a moment.`;
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      navigate("/overview", { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-base-200 px-4">
      <div className="card w-full max-w-sm bg-base-100 shadow-xl">
        <form onSubmit={handleSubmit} className="card-body">
          <p className="text-2xl font-bold tracking-tight text-primary">eSIM Inbox Tracker</p>
          <p className="mb-4 text-sm text-base-content/50">eSIM &amp; SIM inventory from your inbox</p>

          <label className="label" htmlFor="email">
            <span className="label-text">Email</span>
          </label>
          <input
            id="email"
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input input-bordered w-full"
            placeholder="you@example.com"
          />

          <label className="label" htmlFor="password">
            <span className="label-text">Password</span>
          </label>
          <input
            id="password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input input-bordered w-full"
            placeholder="••••••••"
          />

          {error && (
            <div role="alert" className="alert alert-error mt-3 py-2 text-sm">
              <span>{error}</span>
            </div>
          )}

          <button type="submit" disabled={loading} className="btn btn-primary mt-6 w-full">
            {loading && <span className="loading loading-spinner loading-sm" />}
            {loading ? "Signing in..." : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
