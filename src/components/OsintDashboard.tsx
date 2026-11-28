"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  History,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Search,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  X,
  XCircle,
} from "lucide-react";
import {
  buildDeletionRequestTemplate,
  exportAuditMarkdown,
  extractConsolidatedIdentity,
} from "@/lib/osint/audit";
import type {
  CheckStatus,
  ModuleResult,
  ScanEvent,
  ScanSummary,
} from "@/lib/osint/types";

type FilterTab = "all" | "found" | "not_found" | "other";

const STATUS_META: Record<
  CheckStatus,
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  found: {
    label: "Encontrado",
    badgeClass:
      "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30",
    icon: <CheckCircle2 className="h-4 w-4 text-emerald-400" />,
  },
  not_found: {
    label: "No encontrado",
    badgeClass: "bg-zinc-800/80 text-zinc-400 border border-zinc-700/70",
    icon: <XCircle className="h-4 w-4 text-zinc-500" />,
  },
  unknown: {
    label: "Indeterminado",
    badgeClass: "bg-amber-500/15 text-amber-300 border border-amber-500/30",
    icon: <AlertTriangle className="h-4 w-4 text-amber-400" />,
  },
  rate_limited: {
    label: "Rate Limit",
    badgeClass: "bg-orange-500/15 text-orange-300 border border-orange-500/30",
    icon: <Clock className="h-4 w-4 text-orange-400" />,
  },
  error: {
    label: "Error",
    badgeClass: "bg-rose-500/15 text-rose-300 border border-rose-500/30",
    icon: <ShieldAlert className="h-4 w-4 text-rose-400" />,
  },
};

const CONFIDENCE_LABEL: Record<ModuleResult["confidence"], string> = {
  high: "Confianza alta",
  medium: "Confianza media",
  low: "Confianza baja",
};

const DOMAIN_TYPOS: Record<string, string> = {
  "gmal.com": "gmail.com",
  "gmial.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmail.con": "gmail.com",
  "hotmal.com": "hotmail.com",
  "hotmial.com": "hotmail.com",
  "outlok.com": "outlook.com",
  "outloo.com": "outlook.com",
  "yaho.com": "yahoo.com",
  "yhoo.com": "yahoo.com",
};

function getSuggestedEmail(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0) return null;
  const domain = trimmed.slice(at + 1);
  const fix = DOMAIN_TYPOS[domain];
  return fix ? `${trimmed.slice(0, at)}@${fix}` : null;
}

export function OsintDashboard() {
  const [searchMode, setSearchMode] = useState<"email" | "phone">("email");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [concurrency, setConcurrency] = useState(6);
  const [hibpApiKey, setHibpApiKey] = useState("");
  const [numverifyApiKey, setNumverifyApiKey] = useState("");
  const [abstractApiKey, setAbstractApiKey] = useState("");
  const [serperApiKey, setSerperApiKey] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [history, setHistory] = useState<
    Array<{
      target: string;
      mode: "email" | "phone";
      exposureScore: number;
      foundCount: number;
      checkedAt: string;
    }>
  >([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("osint_audit_history");
      if (saved) setHistory(JSON.parse(saved));
    } catch {
      // ignore storage errors
    }
  }, []);

  const [scanning, setScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [results, setResults] = useState<ModuleResult[]>([]);
  const [totalModules, setTotalModules] = useState(0);
  const [completedModules, setCompletedModules] = useState(0);
  const [summary, setSummary] = useState<ScanSummary | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterTab>("all");

  const [gdprModal, setGdprModal] = useState<{
    serviceName: string;
    text: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const suggestedEmail = useMemo(
    () => (searchMode === "email" ? getSuggestedEmail(email) : null),
    [email, searchMode]
  );

  const activeInput = searchMode === "email" ? email : phone;

  const consolidatedIdentity = useMemo(
    () => extractConsolidatedIdentity(results),
    [results]
  );

  const hasIdentityData =
    Boolean(consolidatedIdentity.avatarUrl) ||
    consolidatedIdentity.names.length > 0 ||
    consolidatedIdentity.usernames.length > 0 ||
    consolidatedIdentity.locations.length > 0;

  const filteredResults = useMemo(() => {
    const sorted = [...results].sort((a, b) => {
      const order: Record<CheckStatus, number> = {
        found: 0,
        rate_limited: 1,
        unknown: 2,
        error: 3,
        not_found: 4,
      };
      return order[a.status] - order[b.status];
    });

    if (activeFilter === "all") return sorted;
    if (activeFilter === "found")
      return sorted.filter((r) => r.status === "found");
    if (activeFilter === "not_found")
      return sorted.filter((r) => r.status === "not_found");
    return sorted.filter(
      (r) =>
        r.status === "unknown" ||
        r.status === "rate_limited" ||
        r.status === "error"
    );
  }, [results, activeFilter]);

  const counts = useMemo(() => {
    let found = 0;
    let notFound = 0;
    let other = 0;
    for (const r of results) {
      if (r.status === "found") found++;
      else if (r.status === "not_found") notFound++;
      else other++;
    }
    return { found, notFound, other };
  }, [results]);

  async function handleScan(e: React.FormEvent) {
    e.preventDefault();
    if (!activeInput.trim() || scanning) return;

    setScanning(true);
    setErrorMsg(null);
    setResults([]);
    setSummary(null);
    setTotalModules(0);
    setCompletedModules(0);
    setActiveFilter("all");

    try {
      const endpoint =
        searchMode === "email" ? "/api/scan" : "/api/scan/phone";
      const requestBody =
        searchMode === "email"
          ? {
              email: email.trim(),
              concurrency,
              hibpApiKey: hibpApiKey.trim() || undefined,
            }
          : {
              phone: phone.trim(),
              concurrency,
              numverifyApiKey: numverifyApiKey.trim() || undefined,
              abstractApiKey: abstractApiKey.trim() || undefined,
              serperApiKey: serperApiKey.trim() || undefined,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setErrorMsg(payload.error || `Error HTTP ${res.status}`);
        setScanning(false);
        return;
      }

      if (!res.body) {
        setErrorMsg("El servidor no devolvió un stream válido.");
        setScanning(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          const line = chunk
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          const event = JSON.parse(line.slice(6)) as ScanEvent;
          if (event.type === "init") {
            setTotalModules(event.totalModules);
          } else if (event.type === "result") {
            setResults((prev) => [...prev, event.result]);
            setCompletedModules(event.completedModules);
            setTotalModules(event.totalModules);
          } else if (event.type === "complete") {
            setSummary(event.summary);
            const entry = {
              target: event.summary.email,
              mode: searchMode,
              exposureScore: event.summary.exposureScore,
              foundCount: event.summary.foundCount,
              checkedAt: new Date().toISOString(),
            };
            setHistory((prev) => {
              const next = [
                entry,
                ...prev.filter((h) => h.target !== entry.target),
              ].slice(0, 8);
              try {
                localStorage.setItem(
                  "osint_audit_history",
                  JSON.stringify(next)
                );
              } catch {
                // ignore
              }
              return next;
            });
          } else if (event.type === "error") {
            setErrorMsg(event.message);
          }
        }
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error de conexión con el servidor."
      );
    } finally {
      setScanning(false);
    }
  }

  function downloadFile(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleExportJson() {
    if (!summary) return;
    downloadFile(
      JSON.stringify({ summary, results }, null, 2),
      `auditoria-${summary.email}.json`,
      "application/json"
    );
  }

  function handleExportMarkdown() {
    if (!summary) return;
    downloadFile(
      exportAuditMarkdown(summary, results),
      `auditoria-${summary.email}.md`,
      "text/markdown"
    );
  }

  async function copyGdprText(text: string) {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const progressPct =
    totalModules > 0 ? Math.round((completedModules / totalModules) * 100) : 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <Shield className="h-3.5 w-3.5" />
            OSINT & Auditoría de Privacidad
          </div>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Auditoría de Cuentas por Correo
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-zinc-400">
            Descubre tu huella pública sin dar acceso a tu bandeja de entrada.
            Consulta DNS/MX, perfiles públicos verificables y genera
            solicitudes de eliminación RGPD al estilo Mine.
          </p>
        </div>
      </header>

      {/* Search Form */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 shadow-xl backdrop-blur">
        <div className="mb-4 inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1">
          <button
            type="button"
            onClick={() => {
              setSearchMode("email");
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              searchMode === "email"
                ? "bg-emerald-500 text-zinc-950"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Mail className="h-3.5 w-3.5" />
            Correo electrónico
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchMode("phone");
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              searchMode === "phone"
                ? "bg-emerald-500 text-zinc-950"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Phone className="h-3.5 w-3.5" />
            Número telefónico
          </button>
        </div>

        <form onSubmit={handleScan} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            {searchMode === "email" ? (
              <>
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ejemplo@gmail.com"
                  aria-label="Dirección de correo electrónico"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 py-3 pr-4 pl-11 text-sm text-white placeholder-zinc-500 transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
                />
              </>
            ) : (
              <>
                <Phone className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+591 71234567 (incluye código de país)"
                  aria-label="Número de teléfono internacional"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 py-3 pr-4 pl-11 text-sm text-white placeholder-zinc-500 transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
                />
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm font-medium text-zinc-300 transition hover:bg-zinc-800"
          >
            <Settings2 className="h-4 w-4" />
            Opciones
          </button>

          <button
            type="submit"
            disabled={scanning || !activeInput.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {scanning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Escaneando...
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                {searchMode === "email" ? "Auditar correo" : "Auditar número"}
              </>
            )}
          </button>
        </form>

        {showAdvanced && (
          <div className="mt-4 grid gap-4 border-t border-zinc-800 pt-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-zinc-400">
                <span>Concurrencia máxima (peticiones en paralelo)</span>
                <span className="font-mono text-emerald-400">{concurrency}</span>
              </label>
              <input
                type="range"
                min={1}
                max={12}
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </div>

            {searchMode === "email" ? (
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                  <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                  API Key de Have I Been Pwned (opcional)
                </label>
                <input
                  type="password"
                  value={hibpApiKey}
                  onChange={(e) => setHibpApiKey(e.target.value)}
                  placeholder="Solo se usa en memoria para esta consulta"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            ) : (
              <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                    <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                    Numverify (operadora)
                  </label>
                  <input
                    type="password"
                    value={numverifyApiKey}
                    onChange={(e) => setNumverifyApiKey(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                    <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                    AbstractAPI (teléfono)
                  </label>
                  <input
                    type="password"
                    value={abstractApiKey}
                    onChange={(e) => setAbstractApiKey(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                    <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                    Serper.dev (Google web)
                  </label>
                  <input
                    type="password"
                    value={serperApiKey}
                    onChange={(e) => setSerperApiKey(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {suggestedEmail && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <span>
              Posible error de escritura en el dominio. ¿Quisiste decir{" "}
              <strong className="font-mono text-white">{suggestedEmail}</strong>?
            </span>
            <button
              type="button"
              onClick={() => setEmail(suggestedEmail)}
              className="rounded-lg bg-amber-400 px-3 py-1 font-semibold text-zinc-950 transition hover:bg-amber-300"
            >
              Corregir correo
            </button>
          </div>
        )}

        {/* Live Progress */}
        {(scanning || totalModules > 0) && (
          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between text-xs text-zinc-400">
              <span>
                {scanning
                  ? `Analizando módulos en tiempo real (${completedModules}/${totalModules})...`
                  : `Escaneo completado (${completedModules}/${totalModules} módulos)`}
              </span>
              <span className="font-mono text-zinc-300">{progressPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Consolidated Identity Card */}
      {hasIdentityData && (
        <section className="mt-6 rounded-2xl border border-emerald-500/30 bg-emerald-950/15 p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            {consolidatedIdentity.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={consolidatedIdentity.avatarUrl}
                alt="Avatar consolidado"
                className="h-16 w-16 rounded-2xl border border-emerald-500/40 object-cover"
              />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10">
                <User className="h-7 w-7 text-emerald-400" />
              </div>
            )}
            <div className="flex-1">
              <p className="text-xs font-medium tracking-wider text-emerald-400 uppercase">
                Identidad Consolidada (Pivoteo OSINT)
              </p>
              <h2 className="mt-0.5 text-lg font-bold text-white">
                {consolidatedIdentity.names[0] ||
                  consolidatedIdentity.usernames[0] ||
                  activeInput}
              </h2>
              <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-zinc-300">
                {consolidatedIdentity.usernames.length > 0 && (
                  <span>
                    Alias:{" "}
                    <strong className="font-mono text-emerald-300">
                      @{consolidatedIdentity.usernames.join(", @")}
                    </strong>
                  </span>
                )}
                {consolidatedIdentity.locations.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-zinc-400" />
                    {consolidatedIdentity.locations.join(" · ")}
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Summary Cards */}
      {summary && (
        <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
            <p className="text-xs font-medium text-zinc-400">
              Índice de Exposición
            </p>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-bold text-white">
                {summary.exposureScore}
              </span>
              <span className="text-xs text-zinc-500">/ 100</span>
              <span
                className={`ml-auto rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  summary.exposureLevel === "high"
                    ? "bg-rose-500/15 text-rose-300"
                    : summary.exposureLevel === "moderate"
                      ? "bg-amber-500/15 text-amber-300"
                      : "bg-emerald-500/15 text-emerald-300"
                }`}
              >
                {summary.exposureLevel === "high"
                  ? "Alto"
                  : summary.exposureLevel === "moderate"
                    ? "Moderado"
                    : "Bajo"}
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">
              {summary.exposureLevel === "high"
                ? "Exposición alta: múltiples cuentas públicas o brechas activas. Cambia contraseñas, activa 2FA y solicita borrado RGPD."
                : summary.exposureLevel === "moderate"
                  ? "Exposición moderada: presencia pública o filtración detectada. Revisa si reutilizas contraseñas y cierra cuentas inactivas."
                  : "Exposición baja: huella pública mínima. Aun así, revisa cualquier filtración listada."}
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
            <p className="text-xs font-medium text-zinc-400">
              Hallazgos Confirmados
            </p>
            <p className="mt-2 text-3xl font-bold text-emerald-400">
              {summary.foundCount}
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
            <p className="text-xs font-medium text-zinc-400">No Registrados</p>
            <p className="mt-2 text-3xl font-bold text-zinc-300">
              {summary.notFoundCount}
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
            <p className="text-xs font-medium text-zinc-400">Exportar Reporte</p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
              >
                <Download className="h-3.5 w-3.5" />
                JSON
              </button>
              <button
                type="button"
                onClick={handleExportMarkdown}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
              >
                <FileText className="h-3.5 w-3.5" />
                Markdown
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Filter Tabs */}
      {results.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {(
            [
              { id: "all", label: `Todos (${results.length})` },
              { id: "found", label: `Encontrados (${counts.found})` },
              { id: "not_found", label: `No encontrados (${counts.notFound})` },
              { id: "other", label: `Indeterminados (${counts.other})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                activeFilter === tab.id
                  ? "bg-emerald-500 text-zinc-950"
                  : "border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Results Grid */}
      {filteredResults.length > 0 && (
        <section className="mt-4 grid gap-4 md:grid-cols-2">
          {filteredResults.map((res) => {
            const meta = STATUS_META[res.status];
            return (
              <article
                key={res.id}
                className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 transition hover:border-zinc-700"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {res.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={res.avatarUrl}
                          alt={res.name}
                          className="h-10 w-10 rounded-full border border-zinc-700 object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-800 bg-zinc-950">
                          {meta.icon}
                        </div>
                      )}
                      <div>
                        <h3 className="font-semibold text-white">{res.name}</h3>
                        <p className="text-xs text-zinc-500">
                          {CONFIDENCE_LABEL[res.confidence]} · {res.durationMs} ms
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <p className="mt-3 text-sm text-zinc-300">{res.summary}</p>

                  {res.evidence.length > 0 && (
                    <dl className="mt-3 space-y-1.5 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3 text-xs">
                      {res.evidence.map((ev, idx) => (
                        <div
                          key={`${res.id}-ev-${idx}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <dt className="text-zinc-500">{ev.label}</dt>
                          <dd className="truncate font-mono text-zinc-200">
                            {ev.url ? (
                              <a
                                href={ev.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                              >
                                {ev.value}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              ev.value
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>

                {(res.profileUrl || res.deletionUrl || res.status === "found") && (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-800/80 pt-3">
                    {res.profileUrl && (
                      <a
                        href={res.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Ver perfil
                      </a>
                    )}

                    {res.deletionUrl && (
                      <a
                        href={res.deletionUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Eliminar cuenta
                      </a>
                    )}

                    {res.status === "found" && (
                      <button
                        type="button"
                        onClick={() =>
                          setGdprModal({
                            serviceName: res.name,
                            text: buildDeletionRequestTemplate(
                              summary?.email || activeInput.trim(),
                              res.name,
                              res.profileUrl
                            ),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Solicitud RGPD
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}

      {/* Empty State */}
      {!scanning && results.length === 0 && (
        <section className="mt-8 rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/20 p-8 text-center">
          <Shield className="mx-auto h-10 w-10 text-zinc-600" />
          <h2 className="mt-3 text-base font-medium text-zinc-300">
            Listo para auditar tu huella digital
          </h2>
          <p className="mx-auto mt-1 max-w-lg text-xs text-zinc-500">
            Consulta metadatos DNS/RDAP, plataformas públicas (Spotify,
            WordPress, Chess.com, Gravatar, GitHub, Keybase, OpenPGP), brechas en
            XposedOrNot y análisis telefónico internacional.
          </p>
        </section>
      )}

      {/* Local Audit History */}
      {history.length > 0 && (
        <section className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
              <History className="h-4 w-4 text-emerald-400" />
              Historial local de auditorías
            </div>
            <button
              type="button"
              onClick={() => {
                setHistory([]);
                try {
                  localStorage.removeItem("osint_audit_history");
                } catch {
                  // ignore
                }
              }}
              className="text-xs text-zinc-500 hover:text-rose-400"
            >
              Limpiar historial
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {history.map((item) => (
              <button
                key={`${item.mode}-${item.target}`}
                type="button"
                onClick={() => {
                  setSearchMode(item.mode);
                  if (item.mode === "email") setEmail(item.target);
                  else setPhone(item.target);
                }}
                className="flex flex-col items-start rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-left transition hover:border-zinc-700"
              >
                <span className="w-full truncate font-mono text-xs text-zinc-200">
                  {item.target}
                </span>
                <span className="mt-1 text-[11px] text-zinc-500">
                  {item.foundCount} hallazgos · Riesgo {item.exposureScore}/100
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* GDPR Deletion Request Modal */}
      {gdprModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">
                Plantilla RGPD — {gdprModal.serviceName}
              </h3>
              <button
                type="button"
                onClick={() => setGdprModal(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Copia esta solicitud formal de supresión de datos para enviarla al
              equipo de privacidad del servicio.
            </p>
            <textarea
              readOnly
              rows={11}
              value={gdprModal.text}
              className="mt-4 w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 font-mono text-xs text-zinc-200 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setGdprModal(null)}
                className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={() => copyGdprText(gdprModal.text)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                <Copy className="h-3.5 w-3.5" />
                {copied ? "¡Copiado!" : "Copiar plantilla"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
