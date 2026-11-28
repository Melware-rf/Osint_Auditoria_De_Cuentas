import type { OsintModule } from "../types";

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "guerrillamailblock.com",
  "temp-mail.org",
  "tempmail.com",
  "10minutemail.com",
  "yopmail.com",
  "throwawaymail.com",
  "getnada.com",
  "trashmail.com",
  "sharklasers.com",
  "dispostable.com",
  "maildrop.cc",
  "fakeinbox.com",
  "mohmal.com",
  "emailondeck.com",
  "mintemail.com",
  "burnermail.io",
]);

export const disposableModule: OsintModule = {
  id: "disposable-check",
  name: "Detector de Correo Temporal",
  category: "security",
  description:
    "Verifica si el dominio pertenece a servicios conocidos de correo desechable o temporal.",
  sourceUrl: "https://github.com/disposable-email-domains/disposable-email-domains",
  async run(ctx) {
    const isDisposable = DISPOSABLE_DOMAINS.has(ctx.domain);

    if (isDisposable) {
      return {
        status: "found",
        confidence: "high",
        summary: `El dominio ${ctx.domain} corresponde a un proveedor de correo temporal/desechable.`,
        evidence: [
          { label: "Dominio", value: ctx.domain },
          { label: "Clasificación", value: "Desechable / Temporal" },
        ],
      };
    }

    return {
      status: "not_found",
      confidence: "medium",
      summary: `${ctx.domain} no figura en la lista de dominios temporales conocidos.`,
      evidence: [{ label: "Dominio", value: ctx.domain }],
    };
  },
};
