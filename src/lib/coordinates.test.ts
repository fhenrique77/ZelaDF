// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { parseCoordinates } from "./coordinates"

describe("parseCoordinates", () => {
  it("aceita coordenadas decimais com ponto", () => {
    expect(parseCoordinates("-15.7939", "-47.8828")).toEqual({
      coords: { lat: -15.7939, lng: -47.8828 },
      error: null,
    })
  })

  it("aceita vírgula como separador decimal", () => {
    expect(parseCoordinates("-15,7939", "-47,8828")).toEqual({
      coords: { lat: -15.7939, lng: -47.8828 },
      error: null,
    })
  })

  it("pede a latitude quando ela está vazia", () => {
    expect(parseCoordinates("", "-47.8828")).toEqual({
      coords: null,
      error: "Informe a latitude.",
    })
  })

  it("pede a longitude quando ela está vazia", () => {
    expect(parseCoordinates("-15.7939", "  ")).toEqual({
      coords: null,
      error: "Informe a longitude.",
    })
  })

  it("rejeita texto que não é número", () => {
    expect(parseCoordinates("quinze", "-47.8828")).toEqual({
      coords: null,
      error: "A latitude informada é inválida.",
    })
  })

  it("rejeita latitude fora de -90..90 e longitude fora de -180..180", () => {
    expect(parseCoordinates("200", "-47.8828")).toEqual({
      coords: null,
      error: "A latitude informada é inválida.",
    })
    expect(parseCoordinates("-15.7939", "181")).toEqual({
      coords: null,
      error: "A longitude informada é inválida.",
    })
  })

  it.each(["0x10", "0b10", "0o10", "1e1", "Infinity", "NaN", "1,2.3", "--15"])(
    "rejeita a sintaxe não decimal %s em ambas as coordenadas",
    (value) => {
      expect(parseCoordinates(value, "-47.8828").coords).toBeNull()
      expect(parseCoordinates("-15.7939", value).coords).toBeNull()
    },
  )

  it("aceita os limites inclusivos e o zero", () => {
    expect(parseCoordinates(" -90 ", "+180").coords).toEqual({ lat: -90, lng: 180 })
    expect(parseCoordinates("90", "-180").coords).toEqual({ lat: 90, lng: -180 })
    expect(parseCoordinates("0", "0").coords).toEqual({ lat: 0, lng: 0 })
    expect(parseCoordinates(".5", "-,5").coords).toEqual({ lat: 0.5, lng: -0.5 })
  })

})
