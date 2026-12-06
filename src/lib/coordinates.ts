import type { LatLng } from "./gps"

/**
 * Interpreta coordenadas decimais digitadas pelo usuário (aceita vírgula
 * ou ponto como separador decimal, como é comum em pt-BR) e valida os
 * intervalos usados por validateReport. Não restringe ao DF: validateReport
 * também não restringe, e o mapa permite marcar qualquer ponto.
 */
export type ParsedCoordinates = { coords: LatLng; error: null } | {
  coords: null
  error: string
}

export function parseCoordinates(
  latText: string,
  lngText: string,
): ParsedCoordinates {
  const parse = (text: string): number | null => {
    const normalized = text.trim().replace(",", ".")
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null
    const value = Number(normalized)
    return Number.isFinite(value) ? value : null
  }

  const lat = parse(latText)
  if (lat === null) {
    return {
      coords: null,
      error:
        latText.trim() === ""
          ? "Informe a latitude."
          : "A latitude informada é inválida.",
    }
  }
  if (lat < -90 || lat > 90) {
    return { coords: null, error: "A latitude informada é inválida." }
  }

  const lng = parse(lngText)
  if (lng === null) {
    return {
      coords: null,
      error:
        lngText.trim() === ""
          ? "Informe a longitude."
          : "A longitude informada é inválida.",
    }
  }
  if (lng < -180 || lng > 180) {
    return { coords: null, error: "A longitude informada é inválida." }
  }

  return { coords: { lat, lng }, error: null }
}
