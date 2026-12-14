// @vitest-environment jsdom

import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Report } from "./data"
import { ReportList } from "./ReportList"

const reportA: Report = {
  id: "report-A",
  category: "buraco",
  title: "Buraco no local A",
  description: "Descrição do aviso A",
  ra: "Plano Piloto",
  address: "Endereço de teste A",
  lat: -15.79,
  lng: -47.88,
  photo: "",
  status: "aberto",
  confirmations: 0,
  createdAt: "2026-09-05T12:00:00Z",
  isOwner: true,
}

let container: HTMLDivElement
let root: Root

function renderList(props: Partial<Parameters<typeof ReportList>[0]> = {}) {
  return act(async () =>
    root.render(
      <ReportList
        reports={[]}
        selectedId={null}
        activeCats={new Set()}
        statusFilter="todos"
        truncated={false}
        onToggleCat={vi.fn()}
        onStatus={vi.fn()}
        onSelect={vi.fn()}
        {...props}
      />,
    ),
  )
}

function button(text: string): HTMLButtonElement {
  const result = [...container.querySelectorAll("button")].find((element) =>
    element.textContent?.trim() === text,
  )
  if (!result) throw new Error(`Botão não encontrado: ${text}`)
  return result
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("ReportList: erro de carregamento vs lista vazia", () => {
  it("mostra o erro e o botão de retry, sem o texto de lista vazia", async () => {
    const onRetry = vi.fn()
    await renderList({
      loadError: "Não foi possível carregar os avisos. Tente novamente.",
      onRetry,
    })

    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain(
      "Não foi possível carregar os avisos. Tente novamente.",
    )
    expect(container.textContent).not.toContain(
      "Seja o primeiro a reportar um problema nesta área.",
    )
    await act(async () => button("Tentar novamente").click())
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("não mostra o bloco de erro quando há avisos, mesmo com loadError", async () => {
    await renderList({
      reports: [reportA],
      loadError: "Os avisos foram carregados, mas suas confirmações estão indisponíveis.",
    })

    expect(container.textContent).not.toContain("suas confirmações estão indisponíveis")
    expect(container.textContent).toContain(reportA.title)
    expect(container.textContent).not.toContain(
      "Seja o primeiro a reportar um problema nesta área.",
    )
  })

  it("mostra o convite e o botão Novo aviso quando a lista está vazia sem erro", async () => {
    const onNewReport = vi.fn()
    await renderList({ onNewReport })

    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain(
      "Nenhum aviso nesta área ainda. Seja o primeiro a reportar um problema nesta área.",
    )
    expect(container.textContent).not.toContain("com esses filtros")
    await act(async () => button("Novo aviso").click())
    expect(onNewReport).toHaveBeenCalledTimes(1)
  })

  it("mostra a confirmação de carregamento quando a lista está vazia após um carregamento bem-sucedido", async () => {
    await renderList({ loadedAt: new Date(2026, 11, 5, 11, 44) })

    expect(container.textContent).toContain(
      "Carregado às 11:44 — nenhum aviso nesta área.",
    )
    expect(container.textContent).toContain(
      "Seja o primeiro a reportar um problema nesta área.",
    )
  })

  it("não mostra a confirmação de carregamento quando ainda não houve carregamento bem-sucedido", async () => {
    await renderList({})

    expect(container.textContent).not.toContain("Carregado às")
    expect(container.textContent).toContain(
      "Seja o primeiro a reportar um problema nesta área.",
    )
  })

  it("mostra o bloco de erro, e não a confirmação, quando há erro de carregamento", async () => {
    await renderList({
      loadError: "Não foi possível carregar os avisos. Tente novamente.",
      loadedAt: new Date(2026, 11, 5, 11, 44),
      onRetry: vi.fn(),
    })

    expect(container.textContent).toContain(
      "Não foi possível carregar os avisos. Tente novamente.",
    )
    expect(container.textContent).not.toContain("Carregado às")
    expect(container.textContent).not.toContain(
      "Seja o primeiro a reportar um problema nesta área.",
    )
  })
})

describe("ReportList: filtro Meus avisos com lista vazia", () => {
  it("mostra mensagem específica quando o filtro Meus avisos está ativo e não há avisos", async () => {
    await renderList({ showMyReports: true, onToggleMyReports: vi.fn() })

    expect(container.textContent).toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
    expect(container.textContent).not.toContain(
      "Nenhum aviso com esses filtros. Seja o primeiro a reportar um problema nesta área.",
    )
  })

  it("mantém o botão Novo aviso no vazio do filtro Meus avisos", async () => {
    const onNewReport = vi.fn()
    await renderList({ showMyReports: true, onNewReport })

    expect(container.textContent).toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
    await act(async () => button("Novo aviso").click())
    expect(onNewReport).toHaveBeenCalledTimes(1)
  })

  it("mostra a mensagem sem filtros quando Meus avisos e os demais filtros estão inativos", async () => {
    await renderList({ showMyReports: false, onToggleMyReports: vi.fn() })

    expect(container.textContent).toContain(
      "Nenhum aviso nesta área ainda. Seja o primeiro a reportar um problema nesta área.",
    )
    expect(container.textContent).not.toContain("com esses filtros")
    expect(container.textContent).not.toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
  })

  it("não mostra a mensagem de Meus avisos quando há avisos", async () => {
    await renderList({ reports: [reportA], showMyReports: true })

    expect(container.textContent).toContain(reportA.title)
    expect(container.textContent).not.toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
  })

  it("mostra o erro, e não a mensagem de Meus avisos, quando há erro de carregamento", async () => {
    await renderList({
      showMyReports: true,
      loadError: "Não foi possível carregar os avisos. Tente novamente.",
      onRetry: vi.fn(),
    })

    expect(container.textContent).toContain(
      "Não foi possível carregar os avisos. Tente novamente.",
    )
    expect(container.textContent).not.toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
  })
})

describe("ReportList: texto do vazio conforme filtros ativos", () => {
  it("mantém a menção a filtros quando há filtro de tipo ativo", async () => {
    await renderList({ activeCats: new Set(["buraco"]) })

    expect(container.textContent).toContain(
      "Nenhum aviso com esses filtros. Seja o primeiro a reportar um problema nesta área.",
    )
    expect(container.textContent).not.toContain("Nenhum aviso nesta área ainda.")
  })

  it("mantém a menção a filtros quando há filtro de status ativo", async () => {
    await renderList({ statusFilter: "aberto" })

    expect(container.textContent).toContain(
      "Nenhum aviso com esses filtros. Seja o primeiro a reportar um problema nesta área.",
    )
    expect(container.textContent).not.toContain("Nenhum aviso nesta área ainda.")
  })

  it("prioriza a mensagem de Meus avisos mesmo com outro filtro ativo", async () => {
    await renderList({
      showMyReports: true,
      activeCats: new Set(["buraco"]),
      statusFilter: "aberto",
    })

    expect(container.textContent).toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
    expect(container.textContent).not.toContain("com esses filtros")
    expect(container.textContent).not.toContain("Nenhum aviso nesta área ainda.")
  })
})

describe("ReportList: rodapé", () => {
  it("exibe os telefones de emergência com espaço após os dois-pontos", async () => {
    await renderList()

    expect(container.textContent).toContain("Emergências: 193 / 199.")
    expect(container.textContent).not.toContain("Emergências:193")
  })
})

describe("ReportList: filtros de status em uma linha", () => {
  it("mantém todos os rótulos sem quebra, com largura proporcional ao texto", async () => {
    await renderList()

    const expected: Array<[string, string]> = [
      ["todos", "flex-[0.8]"],
      ["Aberto", "flex-[0.9]"],
      ["Em andamento", "flex-[1.35]"],
      ["Resolvido", "flex-[1.05]"],
    ]
    for (const [label, flexClass] of expected) {
      const classes = button(label).className.split(/\s+/)
      // nowrap + min-w-0: nenhum rótulo quebra em duas linhas nem
      // estoura a linha em larguras estreitas.
      expect(classes).toContain("whitespace-nowrap")
      expect(classes).toContain("min-w-0")
      expect(classes).toContain(flexClass)
      // Padding/tracking menores na base evitam overflow no mobile;
      // o espaçamento original volta a partir de sm.
      expect(classes).toContain("px-1")
      expect(classes).toContain("tracking-normal")
      expect(classes).toContain("sm:px-2")
      expect(classes).toContain("sm:tracking-wider")
    }
    // "Em andamento" é o rótulo mais longo e recebe a maior fatia.
    expect(button("Em andamento").className).toContain("flex-[1.35]")
  })
})
