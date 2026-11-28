import type { OsintEvidence, OsintModule } from "../types";
import { fetchJsonWithTimeout } from "../utils";

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.es",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "zoho.com",
  "yandex.com",
]);

interface RdapResponse {
  ldhName?: string;
  status?: string[];
  events?: Array<{
    eventAction?: string;
    eventDate?: string;
  }>;
  entities?: Array<{
    roles?: string[];
    vcardArray?: [string, Array<[string, Record<string, unknown>, string, string]>];
  }>;
}

export const rdapModule: OsintModule = {
  id: "rdap-domain",
  name: "RDAP / WHOIS del Dominio",
  category: "domain_infra",
  description:
    "Para correos con dominio propio o corporativo, consulta el registro RDAP público para obtener fecha de creación y registrador.",
  sourceUrl: "https://about.rdap.org/",
  async run(ctx) {
    if (FREE_EMAIL_DOMAINS.has(ctx.domain)) {
      return {
        status: "not_found",
        confidence: "high",
        summary: `${ctx.domain} es un proveedor gratuito público; no aplica auditoría RDAP corporativa.`,
        evidence: [{ label: "Dominio", value: ctx.domain }],
      };
    }

    const url = `https://rdap.org/domain/${encodeURIComponent(ctx.domain)}`;
    const res = await fetchJsonWithTimeout<RdapResponse>(url, {}, 7000);

    if (res.status === 404) {
      return {
        status: "not_found",
        confidence: "medium",
        summary: `No se encontró registro RDAP público para ${ctx.domain}.`,
        evidence: [],
      };
    }

    if (!res.ok || !res.data) {
      return {
        status: "unknown",
        confidence: "low",
        summary: "No se pudo consultar el servidor RDAP del dominio.",
        evidence: [],
        error: res.error,
      };
    }

    const evidence: OsintEvidence[] = [
      { label: "Dominio", value: res.data.ldhName || ctx.domain },
    ];

    const regEvent = res.data.events?.find(
      (e) => e.eventAction === "registration"
    );
    const expEvent = res.data.events?.find(
      (e) => e.eventAction === "expiration"
    );

    if (regEvent?.eventDate) {
      evidence.push({
        label: "Fecha de registro",
        value: regEvent.eventDate.slice(0, 10),
      });
    }
    if (expEvent?.eventDate) {
      evidence.push({
        label: "Expiración",
        value: expEvent.eventDate.slice(0, 10),
      });
    }

    const registrarEntity = res.data.entities?.find((e) =>
      e.roles?.includes("registrar")
    );
    const fnEntry = registrarEntity?.vcardArray?.[1]?.find(
      (item) => item[0] === "fn"
    );
    if (fnEntry?.[3]) {
      evidence.push({ label: "Registrador", value: fnEntry[3] });
    }

    if (res.data.status?.length) {
      evidence.push({
        label: "Estado",
        value: res.data.status.slice(0, 2).join(", "),
      });
    }

    return {
      status: "found",
      confidence: "high",
      summary: `Información RDAP obtenida para el dominio propio ${ctx.domain}.`,
      profileUrl: `https://lookup.icann.org/en/lookup?name=${encodeURIComponent(
        ctx.domain
      )}`,
      evidence,
    };
  },
};
