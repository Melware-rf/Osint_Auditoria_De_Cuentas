import type { OsintModule } from "../types";
import { fetchJsonWithTimeout } from "../utils";

interface ChessAvailabilityResponse {
  isEmailAvailable?: boolean;
  reason?: string;
}

export const chessModule: OsintModule = {
  id: "chess",
  name: "Chess.com",
  category: "identity",
  description:
    "Consulta el endpoint público de disponibilidad de correo de Chess.com.",
  sourceUrl: "https://www.chess.com",
  async run(ctx) {
    const url = `https://www.chess.com/callback/email/available?email=${encodeURIComponent(
      ctx.email
    )}`;

    const res = await fetchJsonWithTimeout<ChessAvailabilityResponse>(url);

    if (res.rateLimited) {
      return {
        status: "rate_limited",
        confidence: "low",
        summary: "Chess.com limitó temporalmente las consultas.",
        evidence: [],
      };
    }

    let parsed: ChessAvailabilityResponse | undefined = res.data;
    if (!parsed && res.text) {
      try {
        parsed = JSON.parse(res.text) as ChessAvailabilityResponse;
      } catch {
        // ignore
      }
    }

    if (res.status === 226 || parsed?.isEmailAvailable === false) {
      return {
        status: "found",
        confidence: "high",
        summary: "Cuenta registrada en Chess.com.",
        profileUrl: "https://www.chess.com/home",
        deletionUrl: "https://www.chess.com/settings/account",
        evidence: [
          {
            label: "Detalle",
            value: parsed?.reason || "Correo en uso",
          },
        ],
      };
    }

    if (res.ok && parsed?.isEmailAvailable === true) {
      return {
        status: "not_found",
        confidence: "high",
        summary: "No existe una cuenta en Chess.com con este correo.",
        evidence: [],
      };
    }

    return {
      status: "unknown",
      confidence: "low",
      summary: "No se pudo verificar el estado en Chess.com.",
      evidence: [],
      error: res.error,
    };
  },
};
