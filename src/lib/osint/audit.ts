import type { ModuleResult, ScanSummary } from "./types";

export interface ConsolidatedIdentity {
  avatarUrl?: string;
  names: string[];
  usernames: string[];
  locations: string[];
  profiles: Array<{ label: string; url: string }>;
}

export function extractConsolidatedIdentity(
  results: ModuleResult[]
): ConsolidatedIdentity {
  const names = new Set<string>();
  const usernames = new Set<string>();
  const locations = new Set<string>();
  const profiles = new Map<string, { label: string; url: string }>();
  let avatarUrl: string | undefined;

  for (const res of results) {
    if (res.status !== "found") continue;
    if (!avatarUrl && res.avatarUrl) {
      avatarUrl = res.avatarUrl;
    }
    if (res.profileUrl && !profiles.has(res.profileUrl)) {
      profiles.set(res.profileUrl, { label: res.name, url: res.profileUrl });
    }
    for (const ev of res.evidence) {
      const lbl = ev.label.toLowerCase();
      if (lbl.includes("nombre") && ev.value) {
        names.add(ev.value);
      } else if (lbl.includes("usuario") && ev.value) {
        usernames.add(ev.value.replace(/^@/, ""));
      } else if (lbl.includes("ubicación") && ev.value) {
        locations.add(ev.value);
      }
      if (ev.url && !profiles.has(ev.url)) {
        profiles.set(ev.url, { label: ev.label, url: ev.url });
      }
    }
  }

  return {
    avatarUrl,
    names: [...names],
    usernames: [...usernames],
    locations: [...locations],
    profiles: [...profiles.values()].slice(0, 8),
  };
}

export function computeExposureSummary(
  email: string,
  domain: string,
  results: ModuleResult[],
  totalModules: number
): ScanSummary {
  let foundCount = 0;
  let notFoundCount = 0;
  let unknownCount = 0;
  let score = 0;

  for (const res of results) {
    if (res.status === "found") {
      foundCount++;
      if (res.id === "hibp" || res.id === "xposedornot") {
        score += 30;
      } else if (res.confidence === "high") {
        score += 16;
      } else if (res.confidence === "medium") {
        score += 10;
      } else {
        score += 5;
      }
    } else if (res.status === "not_found") {
      notFoundCount++;
    } else {
      unknownCount++;
    }
  }

  const exposureScore = Math.min(100, score);
  const exposureLevel =
    exposureScore >= 55 ? "high" : exposureScore >= 25 ? "moderate" : "low";

  return {
    email,
    domain,
    totalModules,
    completedModules: results.length,
    foundCount,
    notFoundCount,
    unknownCount,
    exposureScore,
    exposureLevel,
  };
}

export function buildDeletionRequestTemplate(
  email: string,
  serviceName: string,
  profileUrl?: string
): string {
  const targetLine = profileUrl ? `\nPerfil / identificador localizado: ${profileUrl}` : "";
  return `Asunto: Solicitud de supresión de datos personales (Derecho al olvido / Art. 17 RGPD)

Estimado equipo de privacidad de ${serviceName},

Por la presente solicito la eliminación completa de mi cuenta y de todos los datos personales asociados a la dirección de correo electrónico: ${email}.${targetLine}

Esta solicitud se realiza al amparo de la normativa aplicable de protección de datos (Art. 17 del Reglamento General de Protección de Datos - RGPD / CCPA / legislación local equivalente).

Les ruego confirmen por escrito cuando la supresión se haya hecho efectiva dentro del plazo legal establecido.

Atentamente,
Titular de la cuenta (${email})`;
}

export function exportAuditMarkdown(
  summary: ScanSummary,
  results: ModuleResult[]
): string {
  const lines: string[] = [
    `# Auditoría OSINT de Cuenta`,
    ``,
    `- **Correo analizado:** \`${summary.email}\``,
    `- **Dominio:** \`${summary.domain}\``,
    `- **Nivel de exposición:** **${summary.exposureLevel.toUpperCase()}** (${summary.exposureScore}/100)`,
    `- **Hallazgos confirmados:** ${summary.foundCount} de ${summary.totalModules} módulos`,
    ``,
    `## Resultados por módulo`,
    ``,
  ];

  for (const r of results) {
    lines.push(`### ${r.name} — \`${r.status.toUpperCase()}\` (${r.confidence})`);
    lines.push(`${r.summary}`);
    if (r.profileUrl) {
      lines.push(`- Perfil: ${r.profileUrl}`);
    }
    if (r.deletionUrl) {
      lines.push(`- Enlace de eliminación / privacidad: ${r.deletionUrl}`);
    }
    for (const ev of r.evidence) {
      lines.push(`- **${ev.label}:** ${ev.value}${ev.url ? ` (${ev.url})` : ""}`);
    }
    lines.push(``);
  }

  return lines.join("\n");
}
