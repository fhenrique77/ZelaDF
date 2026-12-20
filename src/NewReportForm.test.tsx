// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest"
import { NewReportForm } from "./NewReportForm"
import { reverseGeocode } from "./lib/geocoding"

vi.mock("./lib/geocoding", () => ({ reverseGeocode: vi.fn() }))
vi.mock("./lib/communitySafety", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/communitySafety")>()),
  acceptCommunityTerms: vi.fn().mockResolvedValue(undefined),
}))

const mockReverseGeocode = vi.mocked(reverseGeocode)

let root: Root
let container: HTMLDivElement
let onCancel: Mock<() => void>
let onSubmit: Mock<(data: unknown) => Promise<void>>

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  mockReverseGeocode.mockReset()
  mockReverseGeocode.mockResolvedValue({ ra: "", address: "" })
  onCancel = vi.fn()
  onSubmit = vi.fn()
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:photo-preview")
      static revokeObjectURL = vi.fn()
    },
  )
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  await act(async () =>
    root.render(
      <NewReportForm
        coords={{ lat: -15.8, lng: -47.9 }}
        onCancel={onCancel}
        onSubmit={onSubmit}
      />,
    ),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("photo selection", () => {
  it("opens separate system picker and camera inputs only after a click", async () => {
    const inputs = [
      ...container.querySelectorAll<HTMLInputElement>('input[type="file"]'),
    ]
    const gallery = inputs.find((input) => !input.hasAttribute("capture"))!
    const camera = inputs.find((input) => input.hasAttribute("capture"))!
    const galleryClick = vi.spyOn(gallery, "click").mockImplementation(() => {})
    const cameraClick = vi.spyOn(camera, "click").mockImplementation(() => {})
    expect(camera.accept).toBe("image/*")
    expect(camera.getAttribute("capture")).toBe("environment")
    expect(gallery.accept).toBe("image/jpeg,image/png,image/webp")
    expect(galleryClick).not.toHaveBeenCalled()
    expect(cameraClick).not.toHaveBeenCalled()
    const buttons = [...container.querySelectorAll("button")]
    await act(async () =>
      buttons.find((button) => button.textContent === "Tirar foto")!.click(),
    )
    expect(cameraClick).toHaveBeenCalledOnce()
    expect(galleryClick).not.toHaveBeenCalled()
    await act(async () =>
      buttons
        .find((button) =>
          button.textContent?.includes("Escolher foto do álbum"),
        )!
        .click(),
    )
    expect(galleryClick).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    "validates selected photos even when capture is %s",
    async (capture) => {
      const input = container.querySelector<HTMLInputElement>(
        capture ? "input[capture]" : 'input[type="file"]:not([capture])',
      )!
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [new File(["photo"], "photo.jpg", { type: "image/jpeg" })],
      })
      await act(async () =>
        input.dispatchEvent(new Event("change", { bubbles: true })),
      )
      expect(container.querySelector('img[alt="Prévia"]')).not.toBeNull()
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [new File(["invalid"], "image.svg", { type: "image/svg+xml" })],
      })
      await act(async () =>
        input.dispatchEvent(new Event("change", { bubbles: true })),
      )
      expect(container.querySelector('img[alt="Prévia"]')).toBeNull()
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-preview")
      expect(container.textContent).toContain("JPEG")
    },
  )
})

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

function inputByPlaceholder(placeholder: string) {
  return container.querySelector<HTMLInputElement>(
    `input[placeholder="${placeholder}"]`,
  )!
}

function buttonByText(text: string) {
  return [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === text,
  )!
}

async function fillTitleRaAndAddress(
  title: string,
  ra: string,
  address: string,
) {
  await act(async () =>
    setInputValue(
      inputByPlaceholder("Ex.: Buraco fundo na faixa da direita"),
      title,
    ),
  )
  await act(async () => setInputValue(inputByPlaceholder("Ex.: Asa Sul"), ra))
  await act(async () => setInputValue(inputByPlaceholder("Ex.: SQS 510"), address))
}

async function acceptConsent() {
  const consent = container.querySelector<HTMLInputElement>(
    'input[type="checkbox"]',
  )!
  await act(async () => consent.click())
}

describe("publish button and address suggestion", () => {
  it("marks the description placeholder as an example like the other fields", () => {
    const description = container.querySelector<HTMLTextAreaElement>("textarea")!
    expect(description.placeholder).toBe(
      "Ex.: Buraco fundo há duas semanas; carros desviam pela contramão.",
    )
  })

  it("preserves manual edits made while the suggestion is pending", async () => {
    let resolveSuggestion!: (result: { ra: string; address: string }) => void
    mockReverseGeocode.mockReturnValueOnce(
      new Promise((resolve) => { resolveSuggestion = resolve }),
    )
    const addressInput = inputByPlaceholder("Ex.: SQS 510")
    await act(async () => buttonByText("Sugerir endereço").click())
    await act(async () => setInputValue(addressInput, "SQS 509"))
    await act(async () => resolveSuggestion({ ra: "Asa Sul", address: "SHIGS 713" }))
    expect(inputByPlaceholder("Ex.: SQS 510").value).toBe("SQS 509")
    expect(inputByPlaceholder("Ex.: Asa Sul").value).toBe("")
  })

  it("shows which fields are still missing under the publish button", async () => {
    const publishButton = buttonByText("Publicar aviso")
    expect(publishButton.disabled).toBe(true)
    // Enquanto falta campo, o botão tem visual claramente desabilitado:
    // fundo neutro e texto apagado, sem o vermelho saturado do estado ativo.
    expect(publishButton.className).toContain("bg-concrete")
    expect(publishButton.className).toContain("text-ash")
    expect(publishButton.className).toContain("cursor-not-allowed")
    expect(publishButton.className).not.toContain("bg-terracota")
    // Ao abrir, o rodapé já lista todos os obrigatórios que faltam, na
    // ordem do formulário. A descrição não entra: é opcional (vazia vira
    // "Sem descrição adicional."), então não pode travar a publicação.
    const missingHint = () =>
      container.querySelector('p[role="status"]')?.textContent ?? ""
    expect(missingHint()).toBe(
      "Falta: tipo de problema, título, região administrativa, endereço, aceite das regras.",
    )
    await act(async () =>
      setInputValue(
        inputByPlaceholder("Ex.: Buraco fundo na faixa da direita"),
        "Buraco fundo na faixa",
      ),
    )
    expect(missingHint()).toBe(
      "Falta: tipo de problema, região administrativa, endereço, aceite das regras.",
    )
  })

  it("opens with no category selected and blocks submit until one is chosen", async () => {
    expect(container.textContent).toContain("Escolha o tipo de problema")
    expect(container.textContent).not.toContain("Contato sugerido")
    expect(container.textContent).toContain("tipo de problema")
    await fillTitleRaAndAddress("Buraco fundo", "Asa Sul", "SQS 510")
    await acceptConsent()
    expect(buttonByText("Publicar aviso").disabled).toBe(true)
    await act(async () => buttonByText("Publicar aviso").click())
    expect(onSubmit).not.toHaveBeenCalled()
    const buracoButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Buraco na via"),
    )!
    await act(async () => buracoButton.click())
    expect(container.textContent).not.toContain("tipo de problema")
    expect(container.textContent).toContain("Contato sugerido: Novacap")
    // Formulário completo: botão habilitado, no vermelho saturado, sem rodapé.
    const publishButton = buttonByText("Publicar aviso")
    expect(publishButton.disabled).toBe(false)
    expect(publishButton.className).toContain("bg-terracota")
    expect(publishButton.className).not.toContain("bg-concrete")
    expect(container.textContent).not.toContain("Falta:")
    await act(async () => publishButton.click())
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it("drops região administrativa and endereço from the missing list after the suggestion fills them", async () => {
    mockReverseGeocode.mockResolvedValue({
      ra: "Asa Sul",
      address: "SHIGS 713",
    })
    const missingHint = () =>
      container.querySelector('p[role="status"]')?.textContent ?? ""
    expect(missingHint()).toBe(
      "Falta: tipo de problema, título, região administrativa, endereço, aceite das regras.",
    )
    await act(async () => buttonByText("Sugerir endereço").click())
    await act(async () => {})
    expect(inputByPlaceholder("Ex.: Asa Sul").value).toBe("Asa Sul")
    expect(inputByPlaceholder("Ex.: SQS 510").value).toBe("SHIGS 713")
    // Depois da sugestão, restam exatamente os demais obrigatórios —
    // a lista completa já existia antes; só região/endereço saíram.
    expect(missingHint()).toBe(
      "Falta: tipo de problema, título, aceite das regras.",
    )
  })

  it("keeps publish disabled with a too-short title and explains it in the footer", async () => {
    await fillTitleRaAndAddress("Abc", "Asa Sul", "SQS 510")
    await acceptConsent()
    const buracoButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("Buraco na via"),
    )!
    await act(async () => buracoButton.click())
    const publishButton = buttonByText("Publicar aviso")
    expect(publishButton.disabled).toBe(true)
    expect(publishButton.className).toContain("bg-concrete")
    expect(container.textContent).toContain(
      "Falta: título (mínimo 5 caracteres).",
    )
    await act(async () => publishButton.click())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("asks before overwriting a typed address with a different suggestion", async () => {
    mockReverseGeocode.mockResolvedValue({
      ra: "Asa Sul",
      address: "SHIGS 713",
    })
    await fillTitleRaAndAddress("Buraco fundo", "Asa Sul", "SQS 510")
    await act(async () => buttonByText("Sugerir endereço").click())
    await act(async () => {})
    expect(container.textContent).toContain("Endereço atual: SQS 510")
    expect(container.textContent).toContain("Sugerido: SHIGS 713")
    expect(inputByPlaceholder("Ex.: SQS 510").value).toBe("SQS 510")
    await act(async () => buttonByText("Usar sugestão").click())
    expect(inputByPlaceholder("Ex.: SQS 510").value).toBe("SHIGS 713")
    expect(container.textContent).not.toContain("Sugestão diferente")
  })

  it("applies the suggestion directly when the fields are empty", async () => {
    mockReverseGeocode.mockResolvedValue({
      ra: "Asa Sul",
      address: "SHIGS 713",
    })
    await act(async () => buttonByText("Sugerir endereço").click())
    await act(async () => {})
    expect(inputByPlaceholder("Ex.: Asa Sul").value).toBe("Asa Sul")
    expect(inputByPlaceholder("Ex.: SQS 510").value).toBe("SHIGS 713")
    expect(container.textContent).not.toContain("Sugestão diferente")
  })

  it("keeps the typed address when the suggestion is declined", async () => {
    mockReverseGeocode.mockResolvedValue({
      ra: "Asa Sul",
      address: "SHIGS 713",
    })
    await fillTitleRaAndAddress("Buraco fundo", "Asa Sul", "SQS 510")
    await act(async () => buttonByText("Sugerir endereço").click())
    await act(async () => {})
    await act(async () => buttonByText("Manter o meu").click())
    expect(inputByPlaceholder("Ex.: SQS 510").value).toBe("SQS 510")
    expect(container.textContent).not.toContain("Sugestão diferente")
  })
})

describe("janela baixa", () => {
  it("limita a altura com rolagem interna e mantém o ✕ alcançável", () => {
    const form = container.querySelector("form")!
    expect(form.className).toContain("max-h-full")
    expect(form.className).toContain("overflow-y-auto")
    const header = container.querySelector(
      'button[aria-label="Cancelar"]',
    )!.parentElement!
    expect(header.className).toContain("sticky")
    expect(header.className).toContain("top-0")
  })

  it("Escape não descarta o aviso em edição", async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    })
    expect(onCancel).not.toHaveBeenCalled()
  })
})
